#!/usr/bin/env bash
# portable-test.sh — the foreign-repo acceptance harness (#41 / #74). cckit must operate on the
# project it is INVOKED in, never its own install dir. The core invariant: run from a FOREIGN repo,
# no verb may ever resolve cckit's OWN repo (that was the bug where `cckit sync` elsewhere read
# cckit's config and reported an empty board). This harness enforces that BY CONSTRUCTION: it
# iterates `cckit commands`, exercises every read-only verb against a foreign fixture with a stubbed
# forge, and fails if any new verb is left unclassified — so coverage can't silently rot.
# Hermetic: the forge shim stands in for GitHub (no network, no auth). Run: bash lib/core/portable-test.sh
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# Sealed from the caller's KIT_*/CCKIT_*/EFFORT_* (#369): this suite builds its own fixture.
# shellcheck source=/dev/null
. "$ROOT/lib/core/test-env.sh" && test_env_seal
CCKIT="$ROOT/bin/cckit"
fail=0
t()   { if [ "$2" = "$3" ]; then echo "ok: $1"; else echo "FAIL: $1 -> got '[$2]' want '[$3]'"; fail=1; fi; }
no()  { case "$2" in *"$3"*) echo "FAIL: $1 -> LEAKED '$3'"; fail=1 ;; *) echo "ok: $1" ;; esac; }
yes() { case "$2" in *"$3"*) echo "ok: $1" ;; *) echo "FAIL: $1 -> missing '$3' in [$2]"; fail=1 ;; esac; }

command -v jq >/dev/null 2>&1 || { echo "portable-test: jq required" >&2; exit 1; }

OWN_REPO="$(jq -r '.github.repo' "$ROOT/cckit.config.json")"     # cckit's own repo — must NEVER leak
FIX_REPO="octo/fixture-repo"

# The forge shim (E537): its `curl` logs EVERY REST request to $GH_LOG as `METHOD path body` (a
# file, so it survives a verb that redirects stderr) and answers like the API; its `gh` fails on
# any subcommand. The repository a verb addressed is read back from the request paths
# (`repos/<owner>/<name>/…`) and from a GraphQL body's owner/name variables.
stub="$(mktemp -d)"
# shellcheck source=/dev/null
. "$ROOT/lib/forge/test-forge-shim.sh"
forge_shim_install "$stub"
export GH_TOKEN=test-token CCKIT_FORGE=github
repos_asked() {  # the owner/name of every request in $GH_LOG, one per line
  sed -nE 's#^[A-Z]+ repos/([^/]+/[^/? ]+).*#\1#p' "$GH_LOG"
  sed -nE 's#.*"owner":"([^"]+)","name":"([^"]+)".*#\1/\2#p' "$GH_LOG"
}

# A foreign project whose config points at a DISTINCT repo, a non-default base branch, and an
# org-owned board — so we verify repo + base branch + owner type all resolve to the INVOKING project.
fix="$(mktemp -d)"
cat > "$fix/cckit.config.json" <<JSON
{ "kitVersion": "9.9.9", "project": {"name":"fixture","slug":"fixture"},
  "github": {"repo":"$FIX_REPO","owner":"octo","baseBranch":"develop",
             "projectsV2":true,"projectNumber":5,"projectOwnerType":"organization"} }
JSON
( cd "$fix" && git init -q ) 2>/dev/null

# ── config resolution: the invoking project's repo / base branch / owner type / owner ────────────
eval "$(cd "$fix" && KIT_CONFIG='' bash -c 'source "'"$ROOT"'/lib/core/kit-config.sh"; load_kit_config >/dev/null 2>&1;
           printf "R=%s\nB=%s\nO=%s\nT=%s\n" "$KIT_REPO" "$KIT_BASE_BRANCH" "$KIT_OWNER" "$KIT_PROJECT_OWNER_TYPE"')"
t "config resolves the invoking repo"        "$R" "$FIX_REPO"
t "config resolves the invoking base branch" "$B" "develop"
t "config resolves the invoking owner"       "$O" "octo"
t "config resolves the org owner type"       "$T" "organization"

# ── legacy targeted checks (kept) ────────────────────────────────────────────────────────────────
export GH_LOG="$fix/forge.log"; : > "$GH_LOG"
( cd "$fix" && PATH="$stub:$PATH" "$CCKIT" status --board --llm >/dev/null 2>&1 )
got_repo="$(repos_asked | sort -u | tr '\n' ' ')"
t "sync targets the invoking project's repo" "$got_repo" "$FIX_REPO "
t "sync ran no gh subcommand" "$(grep -c '^GH-SUBCOMMAND' "$GH_LOG")" "0"
got_root="$(cd "$fix" && "$CCKIT" scan --llm 2>/dev/null | jq -r .root)"
t "scan root is the invoking dir" "$got_root" "$(cd "$fix" && pwd -P)"
own_repo="$(jq -r '.github.repo' "$ROOT/cckit.config.json")"
: > "$GH_LOG"
# The board snapshot goes to the temp dir: by default it lands in the real checkout's .cckit/ and
# leaves the shim's fixture issue (#99 · demo effort) in the developer's board.md (#607).
own_snap="$fix/own-board.md"
( cd "$ROOT" && CCKIT_BOARD_SNAPSHOT="$own_snap" PATH="$stub:$PATH" "$CCKIT" status --board --llm >/dev/null 2>&1 )
got_own="$(repos_asked | sort -u | tr '\n' ' ')"
t "self-host sync targets cckit's repo" "$got_own" "$own_repo "
yes "self-host sync writes its snapshot to the temp dir" "$(cat "$own_snap" 2>/dev/null)" "# Board snapshot — $own_repo"
got_ver="$(cd "$fix" && "$CCKIT" version | awk '{print $2}')"
t "version is the install version, not the project's" "$got_ver" "$(jq -r '.kitVersion' "$ROOT/cckit.config.json")"

# ── BY CONSTRUCTION: exercise every read-only verb; none may resolve cckit's OWN repo ─────────────
# Read-only board/config verbs that MUST act on the invoking project. Run each from the fixture and
# assert the gh call log never mentions cckit's own repo (the leak this whole effort guards against).
# `lib` belongs here rather than in SKIP: it is read-only and calls no gh, so the assertion below
# is the guard that keeps it that way — and running it from the fixture also proves the host-project
# degradation (a project with no scripts/lib of its own falls back to the cckit install, no crash).
# `add` is here for its no-argument form, the only one this loop can drive: it lists the
# integrations and modules and writes nothing. `add <name>` mutates the project config and is
# covered by lib/verbs/kit-add-test.sh.
EXERCISE="sync status next plan plan-next wave gc cleanup scan doctor lib add claims"
for v in $EXERCISE; do
  : > "$GH_LOG"
  ( cd "$fix" && PATH="$stub:$PATH" "$CCKIT" "$v" --llm >/dev/null 2>&1 )
  no "verb '$v' never resolves cckit's own repo from a foreign checkout" "$(repos_asked)" "$OWN_REPO"
  no "verb '$v' runs no gh subcommand" "$(cat "$GH_LOG")" "GH-SUBCOMMAND"
done
# The board verbs that DO address a repository must have hit the FIXTURE repo (proves real resolution).
: > "$GH_LOG"; ( cd "$fix" && PATH="$stub:$PATH" "$CCKIT" gc --llm >/dev/null 2>&1 )
yes "gc resolves the invoking repo" "$(repos_asked)" "$FIX_REPO"

# `brief` takes an issue argument, so the generic --llm loop above cannot drive it — but it reads an
# issue over the forge, which is exactly the call that must never resolve cckit's own repo from
# someone else's checkout. Drive it explicitly with an issue number.
: > "$GH_LOG"
( cd "$fix" && PATH="$stub:$PATH" "$CCKIT" brief 1 >/dev/null 2>&1 )
no  "brief never resolves cckit's own repo from a foreign checkout" "$(repos_asked)" "$OWN_REPO"
yes "brief resolves the invoking repo"                              "$(repos_asked)" "$FIX_REPO"

# `receipt` makes no gh call, so the --repo log cannot judge it — but it WRITES, and writing into
# cckit's own .cckit/ from someone else's checkout is the same leak in a different resource. The
# state dir is derived from --git-common-dir, so a foreign repo must get its own.
if command -v jq >/dev/null 2>&1; then
  ( cd "$fix" && PATH="$stub:$PATH" "$CCKIT" agent receipt 1 --stage build >/dev/null 2>&1 <<'EOF'
outcome: pr-open
url: https://example/1
gate: pass
blocker: none
next stage: review
EOF
  )
  yes "receipt writes into the INVOKING repo's state dir" \
    "$([ -f "$fix/.cckit/receipts/1-build-1.json" ] && echo yes || echo no)" "yes"
  no  "receipt leaves nothing in cckit's own state dir" \
    "$(ls "$ROOT/.cckit/receipts" 2>/dev/null | grep -c '^1-build-1\.json$' || true)" "1"
fi

# `qa` launches a process, so the generic loop cannot drive it. From a project that never declared
# a `qa` block it must refuse (rc 2) before launching, and leave no lane state behind.
( cd "$fix" && PATH="$stub:$PATH" "$CCKIT" qa up --lane 1 >/dev/null 2>&1 ); qa_rc=$?
t  "qa up refuses a project with no declared stack command" "$qa_rc" "2"
t  "a refused qa up leaves no lane state in the invoking repo" "$([ -e "$fix/.cckit/qa/1" ] && echo yes || echo no)" "no"

# ── BY CONSTRUCTION: every verb in `cckit commands` is classified (exercised or explicitly skipped) ─
# A new verb that is neither exercised nor listed here fails the harness — forcing a coverage
# decision. SKIP holds verbs that mutate, need args, read stdin, are interactive, or act on the
# install itself (not the invoking project's board) — deliberately not driven here.
SKIP="adopt agent autopilot bench brief close commands completions contribute copilot debug digest effort encode-context handoff help hotfix init install merge migrate msg new orchestrate page pr qa receipt release render resume start task ui update version watch"
classified() { case " $EXERCISE $SKIP " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }
for v in $("$CCKIT" commands); do
  classified "$v" || { echo "FAIL: verb '$v' is unclassified — add it to EXERCISE (read-only, assert no own-repo leak) or SKIP in portable-test.sh"; fail=1; }
done

rm -rf "$stub" "$fix"
[ "$fail" -eq 0 ] && echo "ALL OK (portable)" || echo "portable: FAILURES"
exit "$fail"

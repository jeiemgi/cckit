#!/usr/bin/env bash
# forge-target-test.sh — forge-writing verbs refuse a missing folder or another repository (#703).
# Regression: `cckit new` from a deleted folder refuses; from a checkout of another repository
# refuses and names both; from the right checkout it files the issue. The same three cases run
# for every forge-writing verb kit_forge_write_verbs lists, each of which is a row of verbs.tsv.
# Hermetic: the forge shim, throwaway repos. Run: bash lib/core/forge-target-test.sh
# errors: strict — a test runner: rc 1 on any failed assertion
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=/dev/null
. "$ROOT/lib/core/test-env.sh" && test_env_seal
fail=0
t()   { if [ "$2" = "$3" ]; then echo "ok: $1"; else echo "FAIL: $1 -> got '[$2]' want '[$3]'"; fail=1; fi; }
has() { case "$2" in *"$3"*) echo "ok: $1" ;; *) echo "FAIL: $1 -> missing '$3' in [$2]"; fail=1 ;; esac; }
no()  { case "$2" in *"$3"*) echo "FAIL: $1 -> unexpected '$3'"; fail=1 ;; *) echo "ok: $1" ;; esac; }
command -v jq >/dev/null 2>&1 || { echo "forge-target-test: jq required" >&2; exit 1; }

# shellcheck source=/dev/null
. "$ROOT/lib/core/verbs.sh"
# shellcheck source=/dev/null
. "$ROOT/lib/core/forge-target.sh"

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
export GH_LOG="$tmp/gh.log" GH_N="$tmp/n"
: > "$GH_LOG"; echo 49 > "$GH_N"
# shellcheck source=/dev/null
. "$ROOT/lib/forge/test-forge-shim.sh"; forge_shim_install "$tmp/bin"
export PATH="$tmp/bin:$PATH" GH_TOKEN=test-token CCKIT_FORGE=github
export GH_REPO_LABELS='[{"name":"kind:task"},{"name":"priority:p2"},{"name":"kind:fix"}]'
unset KIT_CONFIG KIT_CONFIG_FALLBACK CLAUDE_CODE_REMOTE CCKIT_GH_TRANSPORT
CCKIT="$ROOT/bin/cckit"

PROJ_REPO="acme/app"
OTHER_REPO="other/repo"

# Right checkout: config and origin name the same repository.
mkdir -p "$tmp/proj"
git -C "$tmp/proj" init -q
git -C "$tmp/proj" config user.email t@t
git -C "$tmp/proj" config user.name t
git -C "$tmp/proj" remote add origin "https://github.com/${PROJ_REPO}.git"
cat > "$tmp/proj/cckit.config.json" <<JSON
{"kitVersion":"0.0.0","project":{"name":"app","slug":"app","owner":"acme","language":"en"},
 "github":{"repo":"$PROJ_REPO","owner":"acme","baseBranch":"develop","projectsV2":false}}
JSON
git -C "$tmp/proj" commit -q --allow-empty -m init

# Another repository's checkout: origin names other/repo, no kit config.
mkdir -p "$tmp/other"
git -C "$tmp/other" init -q
git -C "$tmp/other" remote add origin "https://github.com/${OTHER_REPO}.git"

writes() { grep -cE '^(POST|PATCH|PUT|DELETE) ' "$GH_LOG" | tr -d ' '; }
fresh() { : > "$GH_LOG"; echo 49 > "$GH_N"; }

# Args that make each write verb a write. The check runs before the verb, so a later failure is fine
# on the refuse cases; the right-checkout case only asserts the repo check did not fire.
write_argv() {
  case "$1" in
    new)    printf '%s\n' "Repo guard title" ;;
    pr)     printf '%s\n' 1 "probe summary" ;;
    merge)  ;;
    close)  printf '%s\n' 1 "probe" ;;
    hotfix) printf '%s\n' 1 ;;
    start)  printf '%s\n' 1 ;;
    task)   printf '%s\n' share ;;
    agent)  printf '%s\n' receipt 1 --stage build --no-remote ;;
    watch)  printf '%s\n' --merge ;;
    plan)   printf '%s\n' sprint open ;;
    page)   printf '%s\n' answer --kind plan --title probe --issue 1 ;;
  esac
}

# ── helper: every listed verb is a forge row of verbs.tsv ─────────────────────────────────────────
missing=""
while IFS= read -r v; do
  [ -n "$v" ] || continue
  verbs_get "$v" 5 >/dev/null 2>&1 || missing="$missing $v"
  [ "$(verbs_get "$v" 5 2>/dev/null || true)" = forge ] || missing="$missing $v"
done <<EOF
$(kit_forge_write_verbs)
EOF
t "every forge-writing verb is a forge row of verbs.tsv" "$missing" ""

# ── cckit new: the three regression cases ────────────────────────────────────────────────────────
fresh
gone="$tmp/gone"
mkdir -p "$gone"
(
  cd "$gone" || exit 1
  rm -rf "$gone"
  "$CCKIT" new "Deleted folder issue" </dev/null
) >"$tmp/out" 2>"$tmp/err"; rc=$?
t  "new from a deleted folder: rc non-zero" "$([ "$rc" -ne 0 ] && echo nonzero)" "nonzero"
has "new from a deleted folder: names the missing folder" "$(cat "$tmp/err")" "working folder is missing"
t  "new from a deleted folder: writes nothing" "$(writes)" "0"

fresh
( cd "$tmp/other" && KIT_CONFIG="$tmp/proj/cckit.config.json" "$CCKIT" new "Other checkout issue" </dev/null ) >"$tmp/out" 2>"$tmp/err"; rc=$?
t  "new from another repository: rc non-zero" "$([ "$rc" -ne 0 ] && echo nonzero)" "nonzero"
has "new from another repository: names the folder repo" "$(cat "$tmp/err")" "$OTHER_REPO"
has "new from another repository: names the config repo" "$(cat "$tmp/err")" "$PROJ_REPO"
t  "new from another repository: writes nothing" "$(writes)" "0"

fresh
( cd "$tmp/other" && "$CCKIT" new "Fallback other checkout" </dev/null ) >"$tmp/out" 2>"$tmp/err"; rc=$?
t  "new from another repository with no config: rc non-zero" "$([ "$rc" -ne 0 ] && echo nonzero)" "nonzero"
has "new from another repository with no config: names the folder repo" "$(cat "$tmp/err")" "$OTHER_REPO"
t  "new from another repository with no config: writes nothing" "$(writes)" "0"

fresh
( cd "$tmp/proj" && "$CCKIT" new "Right checkout issue" </dev/null ) >"$tmp/out" 2>"$tmp/err"; rc=$?
t  "new from the right checkout: rc 0" "$rc" "0"
has "new from the right checkout: files the issue" "$(cat "$GH_LOG")" "POST repos/${PROJ_REPO}/issues"
no  "new from the right checkout: does not write to another repository" "$(cat "$GH_LOG")" "repos/${OTHER_REPO}/"
no  "new from the right checkout: does not write to cckit's own repository" "$(cat "$GH_LOG")" "repos/jeiemgi/cckit/"

# Fork clone: origin is the contributor, upstream is the project the config names.
FORK_REPO="contrib/app"
mkdir -p "$tmp/fork"
git -C "$tmp/fork" init -q
git -C "$tmp/fork" config user.email t@t
git -C "$tmp/fork" config user.name t
git -C "$tmp/fork" remote add origin "https://github.com/${FORK_REPO}.git"
git -C "$tmp/fork" remote add upstream "https://github.com/${PROJ_REPO}.git"
cp "$tmp/proj/cckit.config.json" "$tmp/fork/cckit.config.json"
git -C "$tmp/fork" commit -q --allow-empty -m init

fresh
( cd "$tmp/fork" && "$CCKIT" new "Fork checkout issue" </dev/null ) >"$tmp/out" 2>"$tmp/err"; rc=$?
t  "new from a fork checkout: rc 0" "$rc" "0"
has "new from a fork checkout: files the issue on the project repo" "$(cat "$GH_LOG")" "POST repos/${PROJ_REPO}/issues"
no  "new from a fork checkout: does not refuse another repository" "$(cat "$tmp/err")" "working folder belongs to"
no  "new from a fork checkout: does not write to the fork" "$(cat "$GH_LOG")" "repos/${FORK_REPO}/"

# Only remotes that name other repositories: refused and named.
ELSE_REPO="else/repo"
mkdir -p "$tmp/foreign"
git -C "$tmp/foreign" init -q
git -C "$tmp/foreign" config user.email t@t
git -C "$tmp/foreign" config user.name t
git -C "$tmp/foreign" remote add origin "https://github.com/${OTHER_REPO}.git"
git -C "$tmp/foreign" remote add backup "https://github.com/${ELSE_REPO}.git"
cp "$tmp/proj/cckit.config.json" "$tmp/foreign/cckit.config.json"
git -C "$tmp/foreign" commit -q --allow-empty -m init

fresh
( cd "$tmp/foreign" && "$CCKIT" new "Foreign remotes issue" </dev/null ) >"$tmp/out" 2>"$tmp/err"; rc=$?
t  "new from a clone whose remotes are other repositories: rc non-zero" "$([ "$rc" -ne 0 ] && echo nonzero)" "nonzero"
has "new from a clone whose remotes are other repositories: names the folder repo" "$(cat "$tmp/err")" "$OTHER_REPO"
has "new from a clone whose remotes are other repositories: names the config repo" "$(cat "$tmp/err")" "$PROJ_REPO"
t  "new from a clone whose remotes are other repositories: writes nothing" "$(writes)" "0"

# Case-only difference: GitHub owner and repo names are case-insensitive.
mkdir -p "$tmp/cased"
git -C "$tmp/cased" init -q
git -C "$tmp/cased" config user.email t@t
git -C "$tmp/cased" config user.name t
git -C "$tmp/cased" remote add origin "https://github.com/Acme/App.git"
cp "$tmp/proj/cckit.config.json" "$tmp/cased/cckit.config.json"
git -C "$tmp/cased" commit -q --allow-empty -m init

fresh
( cd "$tmp/cased" && "$CCKIT" new "Case-only checkout issue" </dev/null ) >"$tmp/out" 2>"$tmp/err"; rc=$?
t  "new from a case-only repository name: rc 0" "$rc" "0"
has "new from a case-only repository name: files the issue" "$(cat "$GH_LOG")" "POST repos/${PROJ_REPO}/issues"
no  "new from a case-only repository name: does not refuse another repository" "$(cat "$tmp/err")" "working folder belongs to"

# ── table: the same three cases for every forge-writing verb ─────────────────────────────────────
while IFS= read -r verb; do
  [ -n "$verb" ] || continue
  argv=()
  while IFS= read -r a; do
    [ -n "$a" ] && argv+=("$a")
  done <<EOF
$(write_argv "$verb")
EOF

  fresh
  gone="$tmp/gone-$verb"
  mkdir -p "$gone"
  (
    cd "$gone" || exit 1
    rm -rf "$gone"
    "$CCKIT" "$verb" "${argv[@]+"${argv[@]}"}" </dev/null
  ) >"$tmp/out" 2>"$tmp/err"; rc=$?
  t  "$verb from a deleted folder: rc non-zero" "$([ "$rc" -ne 0 ] && echo nonzero)" "nonzero"
  has "$verb from a deleted folder: names the missing folder" "$(cat "$tmp/err")" "working folder is missing"
  t  "$verb from a deleted folder: writes nothing" "$(writes)" "0"

  fresh
  ( cd "$tmp/other" && KIT_CONFIG="$tmp/proj/cckit.config.json" "$CCKIT" "$verb" "${argv[@]+"${argv[@]}"}" </dev/null ) >"$tmp/out" 2>"$tmp/err"; rc=$?
  t  "$verb from another repository: rc non-zero" "$([ "$rc" -ne 0 ] && echo nonzero)" "nonzero"
  has "$verb from another repository: names the folder repo" "$(cat "$tmp/err")" "$OTHER_REPO"
  has "$verb from another repository: names the config repo" "$(cat "$tmp/err")" "$PROJ_REPO"
  t  "$verb from another repository: writes nothing" "$(writes)" "0"

  fresh
  ( cd "$tmp/proj" && "$CCKIT" "$verb" "${argv[@]+"${argv[@]}"}" </dev/null ) >"$tmp/out" 2>"$tmp/err" || true
  no "$verb from the right checkout: does not refuse the folder" "$(cat "$tmp/err")" "working folder is missing"
  no "$verb from the right checkout: does not refuse another repository" "$(cat "$tmp/err")" "working folder belongs to"
done <<EOF
$(kit_forge_write_verbs)
EOF

# ── #812: start --detach is not a forge write; start <issue> is ────────────────────────────────
t "start --detach <ref> is not a write" \
  "$(kit_forge_writes start --detach HEAD && echo write || echo read)" "read"
t "start --force --detach <ref> is not a write" \
  "$(kit_forge_writes start --force --detach HEAD && echo write || echo read)" "read"
t "start 12 is a write" \
  "$(kit_forge_writes start 12 && echo write || echo read)" "write"
t "start --force 12 is a write" \
  "$(kit_forge_writes start --force 12 && echo write || echo read)" "write"

# A git folder with a commit and no kit config: start --detach may open a worktree here.
mkdir -p "$tmp/inspect"
git -C "$tmp/inspect" init -q
git -C "$tmp/inspect" config user.email t@t
git -C "$tmp/inspect" config user.name t
git -C "$tmp/inspect" remote add origin "https://github.com/${OTHER_REPO}.git"
echo inspect > "$tmp/inspect/file.txt"
git -C "$tmp/inspect" add file.txt
git -C "$tmp/inspect" commit -q -m init

fresh
( cd "$tmp/inspect" && KIT_WT_INSTALL=0 "$CCKIT" start --detach HEAD </dev/null ) >"$tmp/out" 2>"$tmp/err"; rc=$?
t  "start --detach from a folder with no project config: rc 0" "$rc" "0"
no "start --detach from a folder with no project config: does not refuse a write" "$(cat "$tmp/err")" "refusing to write"
no "start --detach from a folder with no project config: does not refuse another repository" "$(cat "$tmp/err")" "working folder belongs to"
t  "start --detach from a folder with no project config: writes nothing" "$(writes)" "0"
has "start --detach from a folder with no project config: prints the machine line" "$(tail -1 "$tmp/out")" "|-|HEAD"

fresh
( cd "$tmp/inspect" && KIT_CONFIG="$tmp/proj/cckit.config.json" KIT_WT_INSTALL=0 "$CCKIT" start --detach HEAD </dev/null ) >"$tmp/out" 2>"$tmp/err"; rc=$?
t  "start --detach from another repository: rc 0" "$rc" "0"
no "start --detach from another repository: does not refuse another repository" "$(cat "$tmp/err")" "working folder belongs to"
t  "start --detach from another repository: writes nothing" "$(writes)" "0"

fresh
( cd "$tmp/inspect" && KIT_CONFIG="$tmp/proj/cckit.config.json" "$CCKIT" start 12 </dev/null ) >"$tmp/out" 2>"$tmp/err"; rc=$?
t  "start 12 from another repository: rc non-zero" "$([ "$rc" -ne 0 ] && echo nonzero)" "nonzero"
has "start 12 from another repository: names the folder repo" "$(cat "$tmp/err")" "$OTHER_REPO"
has "start 12 from another repository: names the config repo" "$(cat "$tmp/err")" "$PROJ_REPO"
t  "start 12 from another repository: writes nothing" "$(writes)" "0"

[ "$fail" -eq 0 ] && echo "ALL OK (forge-target)" || echo "forge-target: FAILURES"
exit "$fail"

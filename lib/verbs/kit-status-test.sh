#!/bin/sh
# kit-status-test.sh — self-test for kit-status.sh, the three-bucket "where are we?" report (#229).
# Network-free: the PR classifier is pure, so every verdict runs against fixture JSON, and the local
# bucket runs against a throwaway repo with fabricated remote refs. That matters more here than
# elsewhere — these verdicts tell a human what to do next, and a wrong one sends them to the wrong
# place. Every assertion runs under bash AND zsh.
# Run:  bash lib/verbs/kit-status-test.sh
# errors: strict — a test runner: rc 1 on any failed assertion

dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)

if [ -n "${KS_TEST_INNER:-}" ]; then
  fail=0
  eq()  { if [ "$2" = "$3" ]; then :; else echo "FAIL($KS_TEST_INNER): $1 -> got '[$2]' want '[$3]'"; fail=1; fi; }
  has() { case "$2" in *"$3"*) : ;; *) echo "FAIL($KS_TEST_INNER): $1 -> '$2' lacks '$3'"; fail=1 ;; esac; }
  no()  { case "$2" in *"$3"*) echo "FAIL($KS_TEST_INNER): $1 -> '$2' should not contain '$3'"; fail=1 ;; *) : ;; esac; }

  # shellcheck source=/dev/null
  . "$dir/kit-status.sh"

  command -v jq >/dev/null 2>&1 || { echo "  (jq absent — skipping the PR classifier)"; }

  if command -v jq >/dev/null 2>&1; then
    # ── status_prs_classify: one verdict per PR, most-blocking first ───────────────────────────
    verdict() { printf '%s' "$2" | status_prs_classify "${3:-0}" | awk -F'\t' -v n="$1" '$2==n{print $1}'; }

    fix='[
      {"number":1,"title":"conflicting","draft":false,"mergeable":"CONFLICTING","checks":"PASS","approvals":2,"ai_review":true,"unresolved":0},
      {"number":2,"title":"red checks","draft":false,"mergeable":"MERGEABLE","checks":"FAIL","approvals":2,"ai_review":true,"unresolved":0},
      {"number":3,"title":"a draft","draft":true,"mergeable":"MERGEABLE","checks":"PASS","approvals":0,"ai_review":false,"unresolved":0},
      {"number":4,"title":"still running","draft":false,"mergeable":"MERGEABLE","checks":"PENDING","approvals":0,"ai_review":true,"unresolved":0},
      {"number":5,"title":"open threads","draft":false,"mergeable":"MERGEABLE","checks":"PASS","approvals":1,"ai_review":true,"unresolved":3},
      {"number":6,"title":"no ai pass","draft":false,"mergeable":"MERGEABLE","checks":"PASS","approvals":1,"ai_review":false,"unresolved":0},
      {"number":7,"title":"needs a human","draft":false,"mergeable":"MERGEABLE","checks":"PASS","approvals":0,"ai_review":true,"unresolved":0},
      {"number":8,"title":"good to go","draft":false,"mergeable":"MERGEABLE","checks":"PASS","approvals":1,"ai_review":true,"unresolved":0}
    ]'
    eq "a conflicting PR reads conflict"        "$(verdict 1 "$fix" 1)" "conflict"
    eq "a red check reads checks"               "$(verdict 2 "$fix" 1)" "checks"
    eq "a draft reads draft"                    "$(verdict 3 "$fix" 1)" "draft"
    eq "running checks read wait"               "$(verdict 4 "$fix" 1)" "wait"
    eq "unresolved threads read threads"        "$(verdict 5 "$fix" 1)" "threads"
    eq "a missing AI pass reads ai-review"      "$(verdict 6 "$fix" 1)" "ai-review"
    eq "no approval reads review"               "$(verdict 7 "$fix" 1)" "review"
    eq "green and approved reads ready"         "$(verdict 8 "$fix" 1)" "ready"

    # Precedence is the whole point: a conflicting PR with red checks AND open threads must report
    # the conflict, because the other two cannot be acted on until it is rebased.
    prec='[{"number":9,"title":"all at once","draft":true,"mergeable":"CONFLICTING","checks":"FAIL","approvals":0,"ai_review":false,"unresolved":5}]'
    eq "conflict outranks every other signal"   "$(verdict 9 "$prec" 1)" "conflict"
    prec2='[{"number":10,"title":"red + threads","draft":false,"mergeable":"MERGEABLE","checks":"FAIL","approvals":0,"ai_review":false,"unresolved":5}]'
    eq "red checks outrank open threads"        "$(verdict 10 "$prec2" 1)" "checks"
    prec3='[{"number":11,"title":"threads + no approval","draft":false,"mergeable":"MERGEABLE","checks":"PASS","approvals":0,"ai_review":true,"unresolved":2}]'
    eq "open threads outrank a missing approval" "$(verdict 11 "$prec3" 1)" "threads"

    # With no AI reviewer in the repo, a missing AI pass must NOT be reported — otherwise every PR
    # in a repo that has none reads as needing something it will never get. Same PR, both settings:
    # #6 has an approval already, so it falls through to `ready`; #12 has none, so it needs a human.
    eq "no AI reviewer: an approved PR is ready"   "$(verdict 6 "$fix" 0)" "ready"
    unapproved='[{"number":12,"title":"nobody looked","draft":false,"mergeable":"MERGEABLE","checks":"PASS","approvals":0,"ai_review":false,"unresolved":0}]'
    eq "AI expected: an unreviewed PR asks for the AI pass first" \
       "$(verdict 12 "$unapproved" 1)" "ai-review"
    eq "no AI reviewer: the same PR asks for a human" \
       "$(verdict 12 "$unapproved" 0)" "review"

    # ── #240 review: mergeability UNKNOWN and pipes in titles ─────────────────────────────────
    # GitHub returns UNKNOWN while it is still computing mergeability. Reading that as "not
    # conflicting" would report a PR as ready that may yet conflict, so it must read as wait.
    unk='[{"number":13,"title":"still computing","draft":false,"mergeable":"UNKNOWN","checks":"PASS","approvals":1,"ai_review":true,"unresolved":0}]'
    eq "UNKNOWN mergeability never reads ready" "$(verdict 13 "$unk" 1)" "wait"
    has "the wait reason names mergeability" \
        "$(printf '%s' "$unk" | status_prs_classify 1)" "computing mergeability"
    # …and a later CONFLICTING on the same PR still classifies as a conflict.
    conf='[{"number":13,"title":"resolved to conflict","draft":false,"mergeable":"CONFLICTING","checks":"PASS","approvals":1,"ai_review":true,"unresolved":0}]'
    eq "a resolved CONFLICTING reads conflict" "$(verdict 13 "$conf" 1)" "conflict"

    # A `|` in a PR title would split the markdown table cell it is rendered into.
    pipe='[{"number":14,"title":"fix: a | in the title","draft":false,"mergeable":"MERGEABLE","checks":"PASS","approvals":1,"ai_review":true,"unresolved":0}]'
    has "a pipe in the title is escaped" "$(printf '%s' "$pipe" | status_prs_classify 1)" '\\|'

    # The row carries the number, a trimmed title and a human reason for the verdict.
    row="$(printf '%s' "$fix" | status_prs_classify 1 | awk -F'\t' '$2==5')"
    has "row carries the unresolved count" "$row" "3 unresolved review thread(s)"
    has "row carries the title"            "$row" "open threads"
    eq  "an empty PR set yields no rows"    "$(printf '[]' | status_prs_classify 1)" ""

    # ── #763 fork Vercel authorization is waiting, not a failed check ─────────────────────────
    # Git Fork Protection posts StatusContext Vercel FAILURE "Authorization required to deploy."
    # until a team member authorizes the deploy. On a fork PR that is waiting; every other
    # failure, and the same text on an internal PR, stays FAIL.
    gql_pr() {
      # $1 number  $2 isCrossRepository  $3 extra context JSON objects (comma-prefixed or empty)
      printf '{"data":{"repository":{"pullRequests":{"nodes":[{
        "number":%s,"title":"fixture","isDraft":false,"mergeable":"MERGEABLE",
        "isCrossRepository":%s,
        "reviews":{"nodes":[]},"reviewThreads":{"nodes":[]},
        "commits":{"nodes":[{"commit":{"statusCheckRollup":{"contexts":{"nodes":[
          {"__typename":"StatusContext","context":"Vercel","state":"FAILURE",
           "createdAt":"2026-12-22T00:00:00Z",
           "description":"Authorization required to deploy."}%s
        ]}}}}]}
      }]}}}}' "$1" "$2" "$3"
    }
    checks_of() { printf '%s' "$1" | status_prs_shape | jq -r '.[0].checks'; }

    fork_auth="$(gql_pr 685 true "")"
    eq "a fork PR whose only red context is Vercel authorization collapses to AUTH" \
       "$(checks_of "$fork_auth")" "AUTH"
    eq "that AUTH collapse classifies as wait" \
       "$(printf '%s' "$fork_auth" | status_prs_shape | status_prs_classify 1 | awk -F'\t' '{print $1}')" "wait"
    has "the wait reason is waiting for authorization" \
        "$(printf '%s' "$fork_auth" | status_prs_shape | status_prs_classify 1)" "waiting for authorization"

    fork_auth_plus_fail="$(gql_pr 686 true ',
          {"__typename":"CheckRun","name":"test","conclusion":"FAILURE",
           "startedAt":"2026-12-22T00:01:00Z"}')"
    eq "a fork PR with Vercel authorization plus another failure stays FAIL" \
       "$(checks_of "$fork_auth_plus_fail")" "FAIL"
    eq "that mixed failure still classifies as checks" \
       "$(printf '%s' "$fork_auth_plus_fail" | status_prs_shape | status_prs_classify 1 | awk -F'\t' '{print $1}')" "checks"

    internal_auth="$(gql_pr 804 false "")"
    eq "an internal PR with the same Vercel text stays FAIL" \
       "$(checks_of "$internal_auth")" "FAIL"
    eq "that internal PR still classifies as checks" \
       "$(printf '%s' "$internal_auth" | status_prs_shape | status_prs_classify 1 | awk -F'\t' '{print $1}')" "checks"

    auth_row='[{"number":15,"title":"fork auth","draft":false,"mergeable":"MERGEABLE","checks":"AUTH","approvals":1,"ai_review":true,"unresolved":0}]'
    eq "AUTH reads wait" "$(verdict 15 "$auth_row" 1)" "wait"
    has "AUTH detail is waiting for authorization" \
        "$(printf '%s' "$auth_row" | status_prs_classify 1)" "waiting for authorization"

    # ── status_ai_expected ────────────────────────────────────────────────────────────────────
    tmp="$(mktemp -d)"
    mkdir -p "$tmp/none"
    eq "no config and no AI review: not expected" "$(status_ai_expected "$tmp/none" '[]')" "0"
    mkdir -p "$tmp/cfg"; : > "$tmp/cfg/.coderabbit.yaml"
    eq "a reviewer config means expected"         "$(status_ai_expected "$tmp/cfg" '[]')" "1"
    eq "an AI review already present means expected" \
       "$(status_ai_expected "$tmp/none" '[{"ai_review":true}]')" "1"
    eq "PRs with no AI review keep it unexpected" \
       "$(status_ai_expected "$tmp/none" '[{"ai_review":false}]')" "0"
  else
    tmp="$(mktemp -d)"
  fi

  # ── status_local_rows + status_worktree_rows, against a throwaway repo ───────────────────────
  if command -v git >/dev/null 2>&1; then
    repo="$tmp/r"; mkdir -p "$repo"
    ( cd "$repo" && git init -q . && git config user.email t@t && git config user.name t \
      && echo base > f.txt && git add -A && git commit -q -m init \
      && git branch -M trunk \
      && git update-ref refs/remotes/origin/trunk "$(git rev-parse HEAD)" ) >/dev/null 2>&1

    # A branch whose commit is reachable from a remote ref is NOT undone work, even with no upstream
    # configured — this is the effort-sub case that a naive `@{u}` comparison gets wrong.
    ( cd "$repo" && git branch -q pushed/1-thing \
      && git update-ref refs/remotes/origin/pushed/1-thing "$(git rev-parse HEAD)" ) >/dev/null 2>&1
    rows="$(cd "$repo" && status_local_rows trunk)"
    no "a branch already on a remote is not unpushed" "$rows" "pushed/1-thing"

    # A branch with a commit on no remote at all IS undone work.
    ( cd "$repo" && git checkout -q -b local/2-only && echo more >> f.txt \
      && git commit -qam second && git checkout -q trunk ) >/dev/null 2>&1
    rows="$(cd "$repo" && status_local_rows trunk)"
    has "a commit on no remote is unpushed"     "$rows" "local/2-only"
    has "the row says it is on no remote"       "$rows" "on no remote"
    has "the row counts the commits"            "$rows" "1 commit(s)"

    # The base branch itself is never listed as undone work.
    no  "the base branch is not a row"          "$rows" "$(printf 'unpushed\ttrunk')"

    # A dirty worktree is a row, and its file count is real.
    ( cd "$repo" && echo scratch > untracked.txt ) >/dev/null 2>&1
    rows="$(cd "$repo" && status_local_rows trunk)"
    has "a dirty worktree is a row"             "$rows" "dirty"
    has "the dirty row counts the files"        "$rows" "1 uncommitted file(s)"

    # A clean repo with everything pushed produces no rows at all — the bucket must be able to be
    # empty, or "nothing to do" is indistinguishable from "the check is broken".
    clean="$tmp/c"; mkdir -p "$clean"
    ( cd "$clean" && git init -q . && git config user.email t@t && git config user.name t \
      && echo a > a.txt && git add -A && git commit -q -m init && git branch -M trunk \
      && git update-ref refs/remotes/origin/trunk "$(git rev-parse HEAD)" ) >/dev/null 2>&1
    eq "a clean, fully pushed repo yields no rows" "$(cd "$clean" && status_local_rows trunk)" ""

    # An effort sub not merged into its effort branch is called out.
    eff="$tmp/e"; mkdir -p "$eff"
    ( cd "$eff" && git init -q . && git config user.email t@t && git config user.name t \
      && echo a > a.txt && git add -A && git commit -q -m init && git branch -M trunk \
      && git update-ref refs/remotes/origin/trunk "$(git rev-parse HEAD)" \
      && git checkout -q -b effort/50-thing \
      && git checkout -q -b sub/51-part && echo b > b.txt && git add -A && git commit -q -m sub \
      && git checkout -q trunk ) >/dev/null 2>&1
    rows="$(cd "$eff" && status_local_rows trunk)"
    has "an unmerged sub is reported"    "$rows" "unmerged"
    has "the unmerged row says it is in no effort branch" "$rows" "in no effort branch"
    # …and once merged, it stops being reported.
    ( cd "$eff" && git checkout -q effort/50-thing && git merge -q --no-ff -m merge sub/51-part \
      && git checkout -q trunk ) >/dev/null 2>&1
    rows="$(cd "$eff" && status_local_rows trunk)"
    no  "a merged sub is no longer reported" "$rows" "unmerged"

    # A sub contained in ONE of several effort branches is not unmerged — `head -1` picked an
    # arbitrary effort and reported a false positive (#240 review).
    ( cd "$eff" && git checkout -q -b effort/60-other && git checkout -q trunk ) >/dev/null 2>&1
    rows="$(cd "$eff" && status_local_rows trunk)"
    no "a sub merged into one of several efforts is not unmerged" "$rows" "unmerged"

    # status_worktree_rows lists the checkout itself, with the branch it is on.
    wt="$(cd "$repo" && status_worktree_rows)"
    has "the worktree inventory names the branch" "$wt" "trunk"
    eq  "one row per checked-out worktree" "$(printf '%s\n' "$wt" | grep -c . | tr -d ' ')" "1"

    # A worktree path containing a SPACE must survive: `awk $2` truncates it at the space and the
    # row then names a directory that does not exist (#240 review).
    spacey="$tmp/has space"; mkdir -p "$spacey"
    ( cd "$repo" && git worktree add -q "$spacey/wt" -b feat/9-spacey ) >/dev/null 2>&1
    wts="$(cd "$repo" && status_worktree_rows)"
    has "a worktree path with a space is intact" "$wts" "has space/wt"
    ( cd "$repo" && echo dirty > "$spacey/wt/x.txt" ) >/dev/null 2>&1
    rows="$(cd "$repo" && status_local_rows trunk)"
    has "a dirty worktree with a space in its path is intact" "$rows" "has space/wt"

    # A DETACHED worktree emits `HEAD` but no `branch`: printing on `branch` alone dropped it from
    # the inventory entirely, hiding in-progress work from both output paths (#240 review).
    ( cd "$repo" && git worktree add -q --detach "$tmp/det" HEAD ) >/dev/null 2>&1
    wts="$(cd "$repo" && status_worktree_rows)"
    has "a detached worktree is still listed"     "$wts" "$tmp/det"
    has "a detached worktree is labelled by HEAD" "$wts" "detached@"
    has "attached worktrees keep their branch"    "$wts" "feat/9-spacey"
    eq  "one row per worktree, detached included" \
        "$(printf '%s\n' "$wts" | grep -c . | tr -d ' ')" "3"

    # #390: a detached worktree gc rates LANDED (clean, HEAD on the base branch) is not work in
    # progress, so the "In progress" list leaves it out; the inventory above still carries it. One
    # with a commit on no branch stays listed. gh is stubbed out: the report must not reach GitHub.
    ( cd "$repo" && git worktree add -q --detach "$tmp/detwork" HEAD \
      && cd "$tmp/detwork" && echo w > w.txt && git add w.txt && git commit -q -m "detached work" ) >/dev/null 2>&1
    nogh="$tmp/noghbin"; mkdir -p "$nogh"; printf '#!/bin/sh\nexit 1\n' > "$nogh/gh"; chmod +x "$nogh/gh"
    # `inprog gc` loads the classifier in its own subshell, so the assertions after this block still
    # run without it, as they did before.
    inprog() { ( if [ "${1:-}" = gc ]; then . "$dir/kit-gc.sh"; fi
                 cd "$repo" && PATH="$nogh:$PATH" KIT_BASE_BRANCH=trunk KIT_REPO="" status_buckets_md "$repo" 2>/dev/null ) \
                 | awk '/^\*\*In progress\*\*/{s=1} /^## 2/{s=0} s'; }
    # Without the gc classifier loaded there is no verdict, so nothing is dropped.
    has "no classifier: the detached worktree stays listed" "$(inprog)" '`det`'
    md="$(inprog gc)"
    no  "a LANDED detached worktree is not in progress"   "$md" '`det`'
    has "a detached worktree with its own commit still is" "$md" '`detwork`'
    has "attached worktrees are still in progress"        "$md" '`wt`'
    has "the list counts what it shows"                   "$md" '3 worktree(s) checked out'
    has "the report says what it left out"                "$md" '1 detached worktree(s)'
    wts="$(cd "$repo" && status_worktree_rows)"
    has "the inventory still carries the LANDED detached worktree" "$wts" "$tmp/det	"

    # status_cleanup_counts must return five integers even with no classifier loaded.
    counts="$(cd "$clean" && status_cleanup_counts)"
    eq "cleanup counts are five fields" \
       "$(printf '%s' "$counts" | awk -F'\t' '{print NF}')" "5"
    case "$counts" in
      *[!0-9$(printf '\t')]*) echo "FAIL($KS_TEST_INNER): cleanup counts must be integers -> '$counts'"; fail=1 ;;
      *) : ;;
    esac
  else
    echo "  (git absent — skipping the local bucket)"
  fi

  # ── the JSON shape an agent reads ───────────────────────────────────────────────────────────
  if command -v jq >/dev/null 2>&1 && command -v git >/dev/null 2>&1; then
    js="$(cd "$clean" && KIT_BASE_BRANCH=trunk KIT_REPO="" status_buckets_json "$clean")"
    eq "JSON is an object"                "$(printf '%s' "$js" | jq -r 'type')" "object"
    eq "JSON carries local_undone"        "$(printf '%s' "$js" | jq -r '.local_undone | type')" "array"
    eq "JSON carries worktrees"           "$(printf '%s' "$js" | jq -r '.worktrees | type')" "array"
    eq "JSON carries prs"                 "$(printf '%s' "$js" | jq -r '.prs | type')" "array"
    eq "JSON carries the cleanup counts"  "$(printf '%s' "$js" | jq -r '.cleanup | keys | join(",")')" \
       "orphan,protected,remote_stale,safe,unknown"
    eq "an empty bucket is [] not null"   "$(printf '%s' "$js" | jq -r '.local_undone | length')" "0"
    eq "ai_review_expected is a boolean"  "$(printf '%s' "$js" | jq -r '.ai_review_expected | type')" "boolean"
    # A PR bucket that could NOT be read must be distinguishable from an empty one, in the JSON and
    # in the exit status — otherwise an agent treats "could not look" as "nothing to do".
    eq "JSON reports whether the PRs were read" "$(printf '%s' "$js" | jq -r '.prs_read | type')" "boolean"
    eq "JSON carries the dependency state"      "$(printf '%s' "$js" | jq -r '.deps | keys | join(",")')" "gh,git,jq"
    # next_efforts (E241.4): with effort-plan.sh not loaded the key is null — unknown, never [].
    eq "JSON carries next_efforts"              "$(printf '%s' "$js" | jq -r 'has("next_efforts")')" "true"
    eq "next_efforts is null when its lib is not loaded" "$(printf '%s' "$js" | jq -c '.next_efforts')" "null"
    has "markdown says the efforts could not be read" "$(status_next_efforts_md o/r)" "Could not read the open efforts"
    # With the lib loaded, the rows come through the same pick the effort plan view reads from.
    # shellcheck source=/dev/null
    . "$dir/effort-plan.sh"
    effort_next_rows() { printf 'core\t10\tM\tfirst thing\t1\ndocs\t-\t-\t-\t2\n'; }
    jn="$(cd "$clean" && KIT_BASE_BRANCH=trunk KIT_REPO="" status_buckets_json "$clean")"
    eq "next_efforts: a startable row" "$(printf '%s' "$jn" | jq -c '.next_efforts[0]')" \
       '{"flow":"core","number":10,"ctx":"M","title":"first thing","waiting":1}'
    eq "next_efforts: a fully blocked flow has a null number" "$(printf '%s' "$jn" | jq -c '.next_efforts[1]')" \
       '{"flow":"docs","number":null,"ctx":null,"title":null,"waiting":2}'
    mdn="$(status_next_efforts_md o/r)"
    has "markdown: the startable row"      "$mdn" "| core | **E10** — first thing | M | 1 |"
    has "markdown: the blocked flow"       "$mdn" "| docs | _none can start"
    has "markdown: the cadence line"       "$mdn" "Weekly cadence"
    effort_next_rows() { return 0; }
    has "markdown: no efforts states its emptiness" "$(status_next_efforts_md o/r)" "No open issue carries"
    eq  "no efforts is [] in JSON" \
        "$(cd "$clean" && KIT_BASE_BRANCH=trunk KIT_REPO="" status_buckets_json "$clean" | jq -c '.next_efforts')" "[]"
    effort_next_rows() { return 1; }
    eq "no instruction files: instruction_budget is null" \
       "$(printf '%s' "$js" | jq -r '.instruction_budget')" "null"
    stub="$tmp/nogh"; mkdir -p "$stub"
    for c in git jq; do p_="$(command -v $c)"; [ -n "$p_" ] && ln -sf "$p_" "$stub/$c"; done
    # After the forge port, hiding `gh` is not enough: GH_TOKEN / GITHUB_TOKEN still select GitHub.
    js2="$(cd "$clean" && PATH="$stub" GH_TOKEN= GITHUB_TOKEN= KIT_BASE_BRANCH=trunk KIT_REPO="o/r" status_buckets_json "$clean" 2>/dev/null)"; jrc=$?
    eq "no gh: prs_read is false"  "$(printf '%s' "$js2" | jq -r '.prs_read')" "false"
    eq "no gh: deps.gh is false"   "$(printf '%s' "$js2" | jq -r '.deps.gh')" "false"
    eq "no gh: the rc is non-zero" "$([ "$jrc" -ne 0 ] && echo yes || echo no)" "yes"

    # #330: with the gc classifier loaded and gh FAILING, the branches gc cannot classify are
    # counted as `unknown` — the JSON stays valid and never reads as "0 orphan, nothing to clean".
    fstub="$tmp/failgh"; mkdir -p "$fstub"
    printf '#!/bin/sh\necho "GraphQL: API rate limit exceeded" >&2\nexit 1\n' > "$fstub/gh"; chmod +x "$fstub/gh"
    js3="$(cd "$clean" && git branch -q task/41-fresh && . "$dir/kit-gc.sh" \
           && PATH="$fstub:$PATH" CCKIT_GH_TRANSPORT=graphql KIT_BASE_BRANCH=trunk KIT_REPO="o/r" KIT_GC_REPO="o/r" \
              status_buckets_json "$clean" 2>/dev/null)"
    eq "gh failing: the JSON is still an object"   "$(printf '%s' "$js3" | jq -r 'type' 2>/dev/null)" "object"
    eq "gh failing: unclassified branches are counted" \
       "$([ "$(printf '%s' "$js3" | jq -r '.cleanup.unknown' 2>/dev/null)" -ge 1 ] 2>/dev/null && echo yes || echo no)" "yes"
    eq "gh failing: none of them is reported orphan" "$(printf '%s' "$js3" | jq -r '.cleanup.orphan' 2>/dev/null)" "0"
    md3="$(cd "$clean" && . "$dir/kit-gc.sh" \
           && PATH="$fstub:$PATH" CCKIT_GH_TRANSPORT=graphql KIT_BASE_BRANCH=trunk KIT_REPO="o/r" KIT_GC_REPO="o/r" \
              status_buckets_md "$clean" 2>/dev/null)"
    has "gh failing: the markdown says so" "$md3" "could not be classified"
  fi

  # ── the resident instruction-file line (#357) ───────────────────────────────────────────────
  # One rule with no `paths:` is resident; one with `paths:` is not. The line must count the first
  # and leave the second out, in the markdown and in the JSON, or it reports a cost nobody pays.
  if command -v git >/dev/null 2>&1; then
    ib="$tmp/ib"; mkdir -p "$ib/.claude/rules"
    ( cd "$ib" && git init -q . ) >/dev/null 2>&1
    printf '%s\n' "12345" > "$ib/CLAUDE.md"                                   # 6 bytes
    printf '%s\n' "123456789" > "$ib/.claude/rules/always.md"                 # 10 bytes
    printf '%s\n' "---" "paths:" '  - "src/**"' "---" "scoped body" > "$ib/.claude/rules/scoped.md"
    lint="$dir/../core/instruction-budget-lint.sh"
    line="$(cd "$ib" && KIT_INSTRUCTION_LINT="$lint" status_instruction_budget "$ib")"
    has "the line carries the resident total against the limit" "$line" \
        "instruction files: 16 of 150000 bytes resident"
    has "the line names the largest files" "$line" "largest: .claude/rules/always.md (10), CLAUDE.md (6)"
    no  "a path-scoped rule is not in the line" "$line" "scoped.md"
    eq  "no lint available: the line is empty, not an error" \
        "$(cd "$ib" && KIT_INSTRUCTION_LINT="$tmp/absent.sh" status_instruction_budget "$ib")" ""
    md="$(cd "$ib" && KIT_INSTRUCTION_LINT="$lint" KIT_BASE_BRANCH=trunk KIT_REPO="" status_buckets_md "$ib" 2>/dev/null)"
    has "the markdown report carries the resident line" "$md" \
        "- instruction files: 16 of 150000 bytes resident"
    if command -v jq >/dev/null 2>&1; then
      jsb="$(cd "$ib" && KIT_INSTRUCTION_LINT="$lint" KIT_BASE_BRANCH=trunk KIT_REPO="" status_buckets_json "$ib" 2>/dev/null)"
      eq "JSON carries the resident bytes" "$(printf '%s' "$jsb" | jq -r '.instruction_budget.resident_bytes')" "16"
      eq "JSON carries the limit"          "$(printf '%s' "$jsb" | jq -r '.instruction_budget.limit_bytes')" "150000"
    fi
  fi

  # ── light tasks (#487): counts and the rows somebody has to act on, from the source's rows ─────
  T="$(printf '\t')"
  lrows="t1${T}review${T}p2${T}post${T}2026-11-13${T}light/t1-a${T}Piece one
t2${T}doing${T}p1${T}post${T}2026-11-13${T}light/t2-b${T}Piece two
t3${T}todo${T}p2${T}post${T}2026-11-13${T}-${T}Piece three
t4${T}draft${T}p2${T}post${T}2026-11-13${T}-${T}Piece four
t5${T}shared${T}p2${T}post${T}2026-11-13${T}light/share-1${T}Piece five
t6${T}done${T}p2${T}post${T}2026-11-13${T}-${T}Piece six"
  eq "light counts: draft todo shared doing review done dropped" \
     "$(printf '%s\n' "$lrows" | status_light_task_counts | tr '\t' ' ')" "1 1 1 1 1 1 0"
  latt="$(printf '%s\n' "$lrows" | status_light_task_attention)"
  eq "light attention: review, doing, draft, shared — in that order" \
     "$(printf '%s\n' "$latt" | cut -f1,2 | tr '\t\n' ':,')" "t1:review,t2:doing,t4:draft,t5:shared,"
  no  "light attention: todo is not listed" "$latt" "Piece three"
  no  "light attention: done is not listed" "$latt" "Piece six"
  has "light attention: a doing row names the finish command" "$latt" 'cckit task finish t2 "<summary>" --all'
  eq "light counts: no rows is all zeros" "$(printf '' | status_light_task_counts | tr '\t' ' ')" "0 0 0 0 0 0 0"
  eq "light section: nothing outside a git repository" "$(cd "$tmp" && mkdir -p nogit && cd nogit && GIT_CEILING_DIRECTORIES="$tmp" status_light_tasks_md)" ""

  rm -rf "$tmp"
  if [ "$fail" -eq 0 ]; then echo "PASS($KS_TEST_INNER): kit-status buckets + PR verdicts"; fi
  exit "$fail"
fi

rc=0
for sh in bash zsh; do
  command -v "$sh" >/dev/null 2>&1 || continue
  KS_TEST_INNER="$sh" "$sh" "$0" || rc=1
done
exit "$rc"

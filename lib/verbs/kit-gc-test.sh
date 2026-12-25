#!/usr/bin/env bash
# shellcheck shell=bash
# kit-gc-test.sh — covers the recover-before-prune contract (#111). A ZOMBIE worktree (working dir
# gone, admin metadata lingers) can hold staged-but-uncommitted work in its admin index — the sole
# blob->path map. `git worktree prune` deletes that index, orphaning the blobs (real data loss). gc
# must (a) detect zombies + staged deltas as their own analysis bucket, (b) recover any staged delta
# to its branch as a commit BEFORE pruning, and (c) never prune in a dry-run.
# Hermetic: a throwaway git repo and the forge shim (test-forge-shim.sh) in place of GitHub, no network.
# Run:  bash lib/verbs/kit-gc-test.sh
# errors: strict — a test runner: rc 1 on any failed assertion
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
LIB="$ROOT/lib"
fail=0
t()  { if [ "$2" = "$3" ]; then echo "ok: $1"; else echo "FAIL: $1 -> got '[$2]' want '[$3]'"; fail=1; fi; }
has(){ case "$2" in *"$3"*) echo "ok: $1" ;; *) echo "FAIL: $1 -> '$2' lacks '$3'"; fail=1 ;; esac; }
command -v git >/dev/null 2>&1 || { echo "kit-gc-test: git required" >&2; exit 1; }

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
export KIT_GC_REPO="o/r"

# ── fabricate a zombie worktree with a staged delta ─────────────────────────────────────────────
cd "$tmp"
git init -q main
cd main
git config user.email t@t; git config user.name t
echo "base" > base.txt; git add base.txt; git commit -q -m "init"
init_branch="$(git rev-parse --abbrev-ref HEAD)"   # master or main, per the host git config
git worktree add -q ../wt -b feat/5-recover >/dev/null 2>&1
# Stage a NEW file inside the worktree (writes the worktree's admin index; the blob lands in the
# shared object store and so survives the worktree dir's death).
echo "precious staged work" > ../wt/keep.txt
git -C ../wt add keep.txt
TIP_BEFORE="$(git rev-parse --verify refs/heads/feat/5-recover)"
# Kill the worktree dir — the crash/ephemeral-mount death that leaves a zombie.
rm -rf ../wt

# shellcheck source=/dev/null
source "$LIB/verbs/kit-gc.sh"

# ── (a) detection: the zombie + its staged delta show up as their own bucket ─────────────────────
z="$(_kit_gc_zombies)"
has "zombie detected with its branch" "$z" "feat/5-recover"
case "$z" in *"	yes"*) echo "ok: zombie flagged as STAGED" ;; *) echo "FAIL: zombie not flagged staged: $z"; fail=1 ;; esac
analysis="$(kit_gc_analyze 2>/dev/null)"
has "analyze lists a zombies bucket" "$analysis" "# zombies"
has "analyze flags STAGED work in the zombie" "$analysis" "ZOMBIE with STAGED work"

# ── (c) dry-run recovers NOTHING (no new commit, admin dir intact) ──────────────────────────────
kit_gc_recover_zombies 0 >/dev/null 2>&1
t "dry-run leaves the branch tip unchanged" "$(git rev-parse --verify refs/heads/feat/5-recover)" "$TIP_BEFORE"
[ -d "$(git rev-parse --git-common-dir)/worktrees/wt" ] && echo "ok: dry-run leaves the admin dir intact" || { echo "FAIL: dry-run removed the admin dir"; fail=1; }

# ── (b) recover-before-prune: the staged delta lands as a commit on the branch ──────────────────
kit_gc_recover_zombies 1 >/dev/null 2>&1
TIP_AFTER="$(git rev-parse --verify refs/heads/feat/5-recover)"
[ "$TIP_AFTER" != "$TIP_BEFORE" ] && echo "ok: recovery advanced the branch to a new commit" || { echo "FAIL: branch tip did not advance"; fail=1; }
t "the recovered commit's parent is the old tip" "$(git rev-parse --verify "${TIP_AFTER}^")" "$TIP_BEFORE"
# The staged file is present in the recovered commit's tree with its exact content.
has "recovered commit carries the staged file" "$(git ls-tree -r --name-only "$TIP_AFTER")" "keep.txt"
t "recovered file content is intact" "$(git show "$TIP_AFTER:keep.txt")" "precious staged work"

# ── prune gating: `git worktree prune` only removes the admin dir after recovery ─────────────────
git worktree prune 2>/dev/null || true
[ -d "$(git rev-parse --git-common-dir)/worktrees/wt" ] && { echo "FAIL: admin dir survived prune"; fail=1; } || echo "ok: admin dir pruned after the work was recovered"

# ── #124: single-call PR index + local lookup ───────────────────────────────────────────────────
IDX="$(printf 'feat/1-a\tPR#11 MERGED\nfeat/2-b\tPR#22 OPEN')"
t "pr index lookup finds a branch"        "$(_kit_gc_pr_for "$IDX" feat/1-a)" "PR#11 MERGED"
t "pr index lookup finds another branch"  "$(_kit_gc_pr_for "$IDX" feat/2-b)" "PR#22 OPEN"
t "pr index lookup misses an absent branch" "$(_kit_gc_pr_for "$IDX" feat/9-z)" ""

# kit_gc_analyze must issue exactly ONE PR list read regardless of branch count (no per-branch N+1).
git branch feat/30-x >/dev/null 2>&1; git branch feat/31-y >/dev/null 2>&1; git branch feat/32-z >/dev/null 2>&1
# The forge shim stands in for GitHub. Every section below writes ONE fixture (GH_FIXTURE), a bash
# snippet the shim's curl sources with $method, $ep (the path without its query string) and may set
# `out` (the JSON body) and `code`. gcfix writes it from case arms; the defaults after the arms are:
# an issue's timeline carries no closing PR (the shim's own default would land every issue), the
# parent lookup is a 404, issue 41 is open and every other issue closed.
stub="$tmp/ghbin"
# shellcheck source=/dev/null
. "$LIB/forge/test-forge-shim.sh"; forge_shim_install "$stub"
export GH_TOKEN=test-token CCKIT_FORGE=github GH_FIXTURE="$tmp/gc-fixture"
export GH_CALLS="$tmp/ghcalls" GH_LOG="$tmp/ghcalls"; : > "$GH_CALLS"
gcfix() {
  cat > "$GH_FIXTURE" <<FIX
case "\$method \$ep" in
$1
  "GET repos/o/r/issues/"*"/timeline") out='[]' ;;
  "GET repos/o/r/issues/"*"/parent")   code=404; out='{"message":"Not Found"}' ;;
  "GET repos/o/r/issues/"*) n="\${ep##*/}"; case "\$n" in 41) st=open ;; *) st=closed ;; esac
                            out="{\"number\":\$n,\"state\":\"\$st\"}" ;;
esac
FIX
}
# pulls_json "<branch>\tPR#<n> <STATE>" … → the REST PR list those rows describe
pulls_json() {
  local row b pr st j="" sep=""
  for row in "$@"; do
    b="${row%%	*}"; pr="${row#*	}"; st="${pr#* }"; pr="${pr%% *}"; pr="${pr#PR#}"
    case "$st" in
      MERGED) j="$j$sep{\"number\":$pr,\"head\":{\"ref\":\"$b\"},\"state\":\"closed\",\"merged_at\":\"2026-01-01T00:00:00Z\"}" ;;
      *)      j="$j$sep{\"number\":$pr,\"head\":{\"ref\":\"$b\"},\"state\":\"$(printf '%s' "$st" | tr '[:upper:]' '[:lower:]')\",\"merged_at\":null}" ;;
    esac
    sep=","
  done
  printf '[%s]' "$j"
}
PR_LIST='^GET repos/o/r/pulls?state=all&per_page=100 '
gcfix "  \"GET repos/o/r/pulls\") out='$(pulls_json "feat/30-x	PR#30 MERGED")' ;;"
: > "$GH_CALLS"
PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_analyze >/dev/null 2>&1
t "kit_gc_analyze makes exactly ONE PR list read" "$(grep -c "$PR_LIST" "$GH_CALLS")" "1"
t "kit_gc_analyze runs no gh subcommand"          "$(grep -c '^GH-SUBCOMMAND' "$GH_CALLS")" "0"

# ── the protection helper is MANDATORY (#219) ───────────────────────────────────────────────────
# With worktree-issue.sh absent, `wt_protected_reason` is undefined and every issue-open check would
# return empty — i.e. the whole repo classifies as SAFE to delete. Both entry points must FATAL out
# instead of emitting a deletion plan. Copy kit-gc.sh ALONE into a dir so the sibling cannot load.
lone="$tmp/lone"; mkdir -p "$lone"; cp "$LIB/verbs/kit-gc.sh" "$lone/kit-gc.sh"
out="$(bash -c "unset -f wt_protected_reason 2>/dev/null; . '$lone/kit-gc.sh'; kit_gc_analyze" 2>&1)"; rc=$?
t   "kit_gc_analyze refuses without worktree-issue.sh (rc)" "$rc" "1"
has "kit_gc_analyze says why it refused"                    "$out" "FATAL"
# and it must stop BEFORE the table. `kit_gc_analyze` prints `# <section>` headers and indented
# `  <name> -> <VERDICT>` rows, so match THOSE — an assertion aimed at the wrong shape passes
# vacuously no matter what the refusal prints.
t   "refusal emits no section header"                       "$(printf '%s\n' "$out" | grep -cE '^# ')"    "0"
t   "refusal emits no classification row"                   "$(printf '%s\n' "$out" | grep -cE ' -> ')"   "0"
out="$(bash -c ". '$lone/kit-gc.sh'; kit_gc_prune" 2>&1)"; rc=$?
t   "kit_gc_prune refuses without worktree-issue.sh (rc)"    "$rc" "1"

# ── kit_gc_cleanup: plan first, and the three irreversible buckets survive --yes (#226) ─────────
# A merged branch is SAFE; a branch whose issue is still OPEN is PROTECTED; a branch with local
# commits and no PR is ORPHAN. Only the first may ever be deleted, and never without --yes.
git branch task/40-merged  >/dev/null 2>&1
git branch task/41-open    >/dev/null 2>&1
# The orphan carries ONE commit base never received — a branch level with base would be LANDED (#388).
git checkout -q -b task/42-orphan
echo "only here" > orphan.txt; git add orphan.txt; git commit -qm "orphan work"
git checkout -q "$init_branch"
gcfix "  \"GET repos/o/r/pulls\") out='$(pulls_json "task/40-merged	PR#40 MERGED")' ;;"

plan="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_cleanup 2>&1)"
has "cleanup prints a plan"                    "$plan" "# cleanup plan"
has "cleanup says it deleted nothing"          "$plan" "PLAN ONLY"
has "cleanup counts the merged branch as SAFE" "$plan" "task/40-merged"
# Findings from review: the plan must NAME the kept buckets, not just count them — a user cannot
# veto what they cannot see.
has "plan names the protected branch"          "$plan" "task/41-open"
has "plan names the orphan branch"             "$plan" "task/42-orphan"
has "plan has a SAFE worktrees bucket"         "$plan" "SAFE worktrees"
# The ZOMBIE bucket (#227 review): --yes recovers a zombie's staged delta to its branch and then
# prunes its metadata, so the plan MUST name those rows too — otherwise --yes acts on a row the
# user never saw. Needs its OWN zombie: the one fabricated at the top of this file was already
# pruned by the "prune gating" step above.
git worktree add -q ../wt2 -b feat/6-zombie2 >/dev/null 2>&1
echo "staged in the second zombie" > ../wt2/keep2.txt
git -C ../wt2 add keep2.txt
Z2_TIP_BEFORE="$(git rev-parse --verify refs/heads/feat/6-zombie2)"
rm -rf ../wt2
zplan="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_cleanup 2>&1)"
has "plan has a ZOMBIE worktrees bucket"       "$zplan" "ZOMBIE worktrees"
has "plan names the zombie worktree"           "$zplan" "wt2 [feat/6-zombie2]"
has "plan says the staged work is recovered first" "$zplan" "STAGED work — recovered to a commit"
t   "zombie counted in the plan" \
    "$(printf '%s\n' "$zplan" | awk '/^  ZOMBIE worktrees/{print $3}')" "1"
# Still plan-only: neither the metadata nor the branch tip may move.
if [ -d "$(git rev-parse --git-common-dir)/worktrees/wt2" ]; then
  echo "ok: plan-only left the zombie metadata intact"
else
  echo "FAIL: plan-only pruned the zombie metadata"; fail=1
fi
t "plan-only left the zombie branch tip alone" \
  "$(git rev-parse --verify refs/heads/feat/6-zombie2)" "$Z2_TIP_BEFORE"

applied="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_cleanup --yes 2>&1)"
t   "--yes deleted the merged branch"   "$(git branch --list task/40-merged | wc -l | tr -d ' ')" "0"
t   "--yes KEPT the open-issue branch"  "$(git branch --list task/41-open   | wc -l | tr -d ' ')" "1"
t   "--yes KEPT the orphan branch"      "$(git branch --list task/42-orphan | wc -l | tr -d ' ')" "1"
has "cleanup reports what it left"      "$applied" "left untouched"
# --yes is where the zombie metadata is allowed to go — but only AFTER its staged work is a commit.
if [ -d "$(git rev-parse --git-common-dir)/worktrees/wt2" ]; then
  echo "FAIL: --yes left the zombie metadata behind"; fail=1
else
  echo "ok: --yes pruned the zombie metadata it listed"
fi
Z2_TIP_AFTER="$(git rev-parse --verify refs/heads/feat/6-zombie2)"
if [ "$Z2_TIP_AFTER" != "$Z2_TIP_BEFORE" ]; then
  echo "ok: --yes recovered the zombie's staged work before pruning"
else
  echo "FAIL: zombie metadata pruned without recovering its staged work"; fail=1
fi
has "the recovered commit carries the staged file" "$(git ls-tree -r --name-only "$Z2_TIP_AFTER")" "keep2.txt"
has "cleanup counts the zombies it pruned" "$applied" "zombie pruned"
# The failed-remote-delete count must be a real number the plan prints, not just an exit status —
# the skill promises it and `--llm` serializes it as `remote_failed`.
t   "cleanup prints a remote-failure count" \
    "$(printf '%s\n' "$applied" | awk '/^  remote deletes failed/{print $4}')" "0"

# ── ref-comparison guards: a merged PR alone must NEVER authorize a force delete (#226 review) ──
# `git branch -D` destroys unpushed commits, and one-directional containment does not prove equality.
git checkout -q -b task/43-ahead 2>/dev/null
echo ahead > ahead.txt; git add ahead.txt; git commit -qm "unpushed work"
# Fabricate a remote-tracking ref that does NOT contain this commit, so the branch is "ahead".
git update-ref "refs/remotes/origin/task/43-ahead" "$(git rev-parse HEAD~1)"
git checkout -q "$init_branch"

t "_kit_gc_has_unpushed sees the ahead branch"    "$(_kit_gc_has_unpushed task/43-ahead && echo yes || echo no)" "yes"
t "_kit_gc_has_unpushed clears a level branch"    "$(_kit_gc_has_unpushed task/42-orphan && echo yes || echo no)" "no"
# Remote-ahead is the OTHER direction: local ⊆ remote passes the level check but the remote holds
# history the local does not, so deleting the remote would lose it.
git update-ref "refs/remotes/origin/task/44-behind" "$(git rev-parse task/43-ahead)"
git branch task/44-behind "$(git rev-parse task/43-ahead~1)" 2>/dev/null
t "_kit_gc_remote_ahead sees remote-only history" "$(_kit_gc_remote_ahead task/44-behind && echo yes || echo no)" "yes"
t "_kit_gc_has_unpushed clears it (local ⊆ remote)" "$(_kit_gc_has_unpushed task/44-behind && echo yes || echo no)" "no"

# End to end: a MERGED PR on a branch with unpushed commits must survive --yes.
gcfix "  \"GET repos/o/r/pulls\") out='$(pulls_json "task/43-ahead	PR#43 MERGED")' ;;"
out="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_prune --yes 2>&1)"
t   "merged-but-ahead branch survives prune --yes" "$(git branch --list task/43-ahead | wc -l | tr -d ' ')" "1"
has "prune says why it skipped it"                 "$out" "unpushed commits"

# ── #388: LANDED — no PR of its own, work already on base ──────────────────────────────────────
# A squash merge rewrites the patch ids, so neither `git cherry` nor `--is-ancestor` can see that
# a sub branch's work reached base. gc must classify these rows LANDED (not ORPHAN), the plan must
# list them as their own block, and --yes must delete them — worktree included — while a true
# orphan (one commit whose content base never received) stays untouched.
export KIT_BASE_BRANCH="$init_branch"
# Earlier fixtures that are level with base read as LANDED now (ancestor of base); drop them so the
# counts below are this section's alone (task/41-open stays PROTECTED, the others ORPHAN).
git branch -D task/44-behind feat/30-x feat/31-y feat/32-z >/dev/null 2>&1
git update-ref -d refs/remotes/origin/task/44-behind 2>/dev/null
# (1) an effort sub, squash-landed: sub/50a commits sub.txt; "the effort PR" lands the same content
#     on base as ONE new commit — check (a), content.
git checkout -q -b sub/50a-part
echo "sub work" > sub.txt; git add sub.txt; git commit -qm "sub: part"
git checkout -q "$init_branch"
git checkout -q sub/50a-part -- sub.txt; git commit -qm "feat(effort): squash of effort 50"
# (2) a Claude Code Agent-tool isolation worktree (`worktree-agent-<hash>`), squash-landed too.
git worktree add -q ../agentwt -b worktree-agent-abc123 >/dev/null 2>&1
echo "agent work" > ../agentwt/agent.txt; git -C ../agentwt add agent.txt; git -C ../agentwt commit -qm "agent: part"
git checkout -q worktree-agent-abc123 -- agent.txt; git commit -qm "feat: squash of the agent's work"
# (3) a second sub whose file base has since CHANGED — content check fails, so only lineage (check
#     b: issue #50 closed + effort/50 PR merged) can land it.
git checkout -q -b sub/50b-other
echo "v1" > other.txt; git add other.txt; git commit -qm "sub: other"
git checkout -q "$init_branch"
git checkout -q sub/50b-other -- other.txt; git commit -qm "feat(effort): squash of sub 50b"
echo "v2" > other.txt; git add other.txt; git commit -qm "later change on base"
# (4) a true orphan: issue #51 is closed but nothing with its content ever reached base.
git checkout -q -b task/51-orphan
echo "never landed" > lost.txt; git add lost.txt; git commit -qm "orphan"
git checkout -q "$init_branch"
# (5) an agent worktree whose work landed but whose tree is DIRTY — recover-before-prune keeps it.
git worktree add -q ../agentwt2 -b worktree-agent-def456 >/dev/null 2>&1
echo "agent two" > ../agentwt2/agent2.txt; git -C ../agentwt2 add agent2.txt; git -C ../agentwt2 commit -qm "agent: two"
git checkout -q worktree-agent-def456 -- agent2.txt; git commit -qm "feat: squash of agent two"
echo "uncommitted" > ../agentwt2/scratch.txt

gcfix "  \"GET repos/o/r/pulls\") out='$(pulls_json "effort/50-thing	PR#55 MERGED")' ;;"

analysis="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_analyze 2>/dev/null)"
row() { printf '%s\n' "$analysis" | awk -v b="$1" '$1==b && $2=="->" && !hit {sub(/^  [^ ]+ -> /, ""); print; hit=1}'; }
has "squash-landed sub is LANDED by content"       "$(row sub/50a-part)"           "LANDED (content on $init_branch)"
has "agent worktree branch is LANDED and named"    "$(row worktree-agent-abc123)"  "LANDED (agent worktree; content on $init_branch)"
has "sub with later base change is LANDED by lineage" "$(row sub/50b-other)"      "LANDED (issue #50 closed, its PR merged)"
has "true orphan stays ORPHAN"                     "$(row task/51-orphan)"         "ORPHAN"
has "dirty agent worktree's branch is still LANDED" "$(row worktree-agent-def456)" "LANDED"
t   "has_prunable sees a LANDED row"               "$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_has_prunable && echo yes || echo no)" "yes"

plan="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_cleanup 2>&1)"
has "plan has a LANDED block"                      "$plan" "LANDED branches"
t   "plan counts the four LANDED rows" \
    "$(printf '%s\n' "$plan" | awk '/^  LANDED branches/{print $3}')" "4"
has "plan names the sub with its reason"           "$plan" "sub/50a-part (content on $init_branch)"
has "plan names the agent worktree as a worktree"  "$plan" "agentwt [worktree-agent-abc123]"
has "plan flags the dirty agent worktree"          "$plan" "agentwt2 [worktree-agent-def456] (DIRTY"
has "plan keeps the orphan"                        "$plan" "task/51-orphan"
# The LANDED block prints BEFORE the ORPHAN block.
t   "LANDED block precedes ORPHAN block" \
    "$(printf '%s\n' "$plan" | awk '/^  LANDED branches/{l=NR} /^  ORPHAN kept/{o=NR} END{print (l<o)?"yes":"no"}')" "yes"
t   "plan-only kept the sub branch"      "$(git branch --list sub/50a-part | wc -l | tr -d ' ')" "1"
[ -d ../agentwt ] && echo "ok: plan-only kept the agent worktree" || { echo "FAIL: plan-only removed the agent worktree"; fail=1; }

# kit_gc_prune --only: the scope effort_close uses to collect ONE effort's subs (#388) — the agent
# branch is also LANDED but outside the glob, so it must survive this pass.
out="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_prune --yes --only '^sub/50[a-z]-' 2>&1)"
t   "--only deleted the content-landed sub"   "$(git branch --list sub/50a-part  | wc -l | tr -d ' ')" "0"
t   "--only deleted the lineage-landed sub"   "$(git branch --list sub/50b-other | wc -l | tr -d ' ')" "0"
t   "--only left the agent branch alone"      "$(git branch --list worktree-agent-abc123 | wc -l | tr -d ' ')" "1"
has "prune says why the sub went"             "$out" "deleted local branch sub/50a-part (LANDED"

applied="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_cleanup --yes 2>&1)"
t   "--yes deleted the agent branch"          "$(git branch --list worktree-agent-abc123 | wc -l | tr -d ' ')" "0"
[ -d ../agentwt ] && { echo "FAIL: --yes left the agent worktree dir"; fail=1; } || echo "ok: --yes removed the agent worktree"
t   "--yes KEPT the true orphan"              "$(git branch --list task/51-orphan | wc -l | tr -d ' ')" "1"
t   "--yes KEPT the dirty agent worktree's branch" "$(git branch --list worktree-agent-def456 | wc -l | tr -d ' ')" "1"
[ -d ../agentwt2 ] && echo "ok: --yes skipped the dirty agent worktree" || { echo "FAIL: --yes destroyed a dirty worktree"; fail=1; }
has "cleanup said why it skipped the dirty one" "$applied" "SKIP dirty worktree"
has "cleanup counts what it landed"            "$applied" "landed deleted"

# ── lineage when the closing PR is OUTSIDE the 200-PR index window ─────────────────────────────
# Measured on a consuming repo: the effort PR that closed the issue sat at position 254 of `gh pr list --state all`, so the
# index never carried it and 21 `worktree-agent-*` branches with `[#2165]` subjects stayed ORPHAN
# while base had changed their files again (content check fails too). The issue itself knows which
# PR closed it (`closedByPullRequestsReferences`), exact and not window-bound. Cached per issue: the
# two branches below both name #60 and must cost ONE `issue view … closedBy` call.
git checkout -q -b sub/60a-old
echo "old sub" > old.txt; git add old.txt; git commit -qm "sub: old"
git checkout -q "$init_branch"
git checkout -q sub/60a-old -- old.txt; git commit -qm "feat(effort): squash of effort 60"
echo "changed again" > old.txt; git add old.txt; git commit -qm "later change on base"
git checkout -q -b worktree-agent-old777
echo "agent old" > agentold.txt; git add agentold.txt; git commit -qm "feat: agent part [#60]"
git checkout -q "$init_branch"
git checkout -q worktree-agent-old777 -- agentold.txt; git commit -qm "squash of the agent's part"
echo "changed again" > agentold.txt; git add agentold.txt; git commit -qm "later change on base"
# REST has no closedByPullRequestsReferences: the closing PR is the merged cross-reference in the
# issue's timeline whose body closes #60 (gh_rest_issue_closing_prs). The timeline also carries an
# OPEN PR 62 that says "Closes #60" — a PR that is not merged lands nothing, so PR#61 must be the one
# named (the MERGED confirmation the old `pr view 61` made, now read off the same timeline entry).
gcfix "  \"GET repos/o/r/pulls\") out='$(pulls_json "effort/50-thing	PR#55 MERGED")' ;;
  \"GET repos/o/r/issues/60/timeline\") out='[{\"event\":\"cross-referenced\",\"source\":{\"issue\":{\"number\":62,\"body\":\"Closes #60\",\"repository_url\":\"https://api.github.com/repos/o/r\",\"pull_request\":{\"merged_at\":null}}}},{\"event\":\"cross-referenced\",\"source\":{\"issue\":{\"number\":61,\"body\":\"Closes #60\",\"repository_url\":\"https://api.github.com/repos/o/r\",\"pull_request\":{\"merged_at\":\"2026-01-01T00:00:00Z\"}}}}]' ;;"
: > "$GH_CALLS"
analysis="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_analyze 2>/dev/null)"
has "sub landed via the issue's closing PR"        "$(row sub/60a-old)"            "LANDED (issue #60 closed by merged PR#61)"
has "agent branch with [#60] subject landed too"   "$(row worktree-agent-old777)"  "LANDED (agent worktree; issue #60 closed by merged PR#61)"
t   "the closedBy lookup ran ONCE for #60 across both branches" \
    "$(grep -c '^GET repos/o/r/issues/60/timeline' "$GH_CALLS")" "1"
t   "the merged state came from the timeline, not a PR read" "$(grep -c 'repos/o/r/pulls/6[12] ' "$GH_CALLS")" "0"
# A fresh run must not trust the previous run's cache (the issue could have been reopened).
: > "$GH_CALLS"
PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_prune >/dev/null 2>&1
t   "a new run looks the issue up again" "$(grep -c '^GET repos/o/r/issues/60/timeline' "$GH_CALLS")" "1"

# ── `(#N)` subjects + a sub-issue closed through its parent's PR ──────────────────────────────
# Measured on a consuming repo: agent branches whose subjects end in `(#N)` — GitHub's own trailing ref,
# not the kit's `[#N]` — where #2077 is a sub-issue: CLOSED, no closing PR (subs close through
# `effort close`), parent #2075 closed by merged PR 2130. One climb to the parent lands it.
# effort/1711: closed NOT_PLANNED, no PR, no parent — must stay ORPHAN.
git checkout -q -b worktree-agent-sub70
echo "ontology" > onto.txt; git add onto.txt; git commit -qm "Root vocabulary: classes and predicates (#70)"
git checkout -q "$init_branch"
git checkout -q worktree-agent-sub70 -- onto.txt; git commit -qm "squash of the ontology effort"
echo "changed again" > onto.txt; git add onto.txt; git commit -qm "later change on base"
git checkout -q -b effort/80-not-planned
echo "abandoned" > np.txt; git add np.txt; git commit -qm "[Effort 80] 1 · never landed"
git checkout -q "$init_branch"
gcfix "  \"GET repos/o/r/pulls\") out='$(pulls_json "effort/50-thing	PR#55 MERGED")' ;;
  \"GET repos/o/r/issues/75/timeline\") out='[{\"event\":\"cross-referenced\",\"source\":{\"issue\":{\"number\":76,\"body\":\"Closes #75\",\"repository_url\":\"https://api.github.com/repos/o/r\",\"pull_request\":{\"merged_at\":\"2026-01-01T00:00:00Z\"}}}}]' ;;
  \"GET repos/o/r/issues/70/parent\") out='{\"number\":75}' ;;"
: > "$GH_CALLS"
analysis="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_analyze 2>/dev/null)"
has "(#N) subject lands through the parent's merged PR" "$(row worktree-agent-sub70)" \
    "LANDED (agent worktree; issue #70 closed, parent #75 closed by merged PR#76)"
has "closed NOT_PLANNED with no PR and no parent stays ORPHAN" "$(row effort/80-not-planned)" "ORPHAN"
t   "the parent was climbed once for #70" "$(grep -c '^GET repos/o/r/issues/70/parent ' "$GH_CALLS")" "1"
t   "the parent lookup for #80 ran once and was cached as a miss" "$(grep -c '^GET repos/o/r/issues/80/parent ' "$GH_CALLS")" "1"
applied="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_prune --yes --only '^(worktree-agent-sub70|effort/80-)' 2>&1)"
t   "--yes deleted the parent-landed agent branch" "$(git branch --list worktree-agent-sub70 | wc -l | tr -d ' ')" "0"
t   "--yes KEPT the not-planned effort branch"     "$(git branch --list effort/80-not-planned | wc -l | tr -d ' ')" "1"
unset KIT_BASE_BRANCH

# ── #390: a detached worktree gets a verdict ───────────────────────────────────────────────────
# `git worktree list --porcelain` writes `detached` where an attached worktree has `branch …`, so a
# filter on `/^branch /` never sees one: gc printed no row and prune could not remove it. Three live
# shapes and two dead ones:
#   det-landed   clean, HEAD an ancestor of base        -> LANDED, removed by --yes
#   det-commit   clean, HEAD is a commit on no branch   -> ORPHAN, kept (the only copy of that work)
#   det-dirty    HEAD on base, an uncommitted file      -> ORPHAN, kept
#   det-zclean   dir gone, index == its HEAD's tree     -> ZOMBIE, no staged delta, pruned by --yes
#   det-zstaged  dir gone, index holds a staged file    -> ZOMBIE kept: no branch to recover onto
export KIT_BASE_BRANCH="$init_branch"
git checkout -q "$init_branch"
git worktree add -q --detach ../det-landed HEAD~1 >/dev/null 2>&1
git worktree add -q --detach ../det-commit HEAD >/dev/null 2>&1
echo "on no branch" > ../det-commit/only.txt; git -C ../det-commit add only.txt; git -C ../det-commit commit -qm "detached work"
DET_COMMIT="$(git -C ../det-commit rev-parse HEAD)"
git worktree add -q --detach ../det-dirty HEAD >/dev/null 2>&1
echo "scratch" > ../det-dirty/scratch.txt
git worktree add -q --detach ../det-zclean HEAD >/dev/null 2>&1
rm -rf ../det-zclean
git worktree add -q --detach ../det-zstaged HEAD >/dev/null 2>&1
echo "staged, detached" > ../det-zstaged/zs.txt; git -C ../det-zstaged add zs.txt
rm -rf ../det-zstaged
admin="$(git rev-parse --git-common-dir)/worktrees"

analysis="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_analyze 2>/dev/null)"
drow() { printf '%s\n' "$analysis" | grep -F "$1 [detached@" | sed -n 1p; }
has "clean detached worktree on base is LANDED"     "$(drow /det-landed)" "-> LANDED (detached; ancestor of $init_branch)"
has "detached worktree with its own commit is ORPHAN" "$(drow /det-commit)" "-> ORPHAN"
has "dirty detached worktree is ORPHAN"             "$(drow /det-dirty)"  "-> ORPHAN"
has "the dirty row says why"                        "$(drow /det-dirty)"  "uncommitted"
t   "a detached row is labelled by its HEAD"        "$(drow /det-commit | grep -c "detached@$(printf '%.12s' "$DET_COMMIT")")" "1"
t   "has_prunable sees a LANDED detached worktree"  "$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_has_prunable && echo yes || echo no)" "yes"
# The zombie verdict compares the admin index to the detached HEAD's tree, not to an empty branch tip.
z="$(_kit_gc_zombies)"
t   "clean detached zombie has no staged delta" "$(printf '%s\n' "$z" | awk -F'\t' '$1=="det-zclean"{print $3}')"  "no"
t   "staged detached zombie is flagged"         "$(printf '%s\n' "$z" | awk -F'\t' '$1=="det-zstaged"{print $3}')" "yes"
has "a detached zombie is labelled by its HEAD" "$(printf '%s\n' "$z" | awk -F'\t' '$1=="det-zclean"{print $2}')"  "detached@"
has "analyze: clean detached zombie is prunable" "$(printf '%s\n' "$analysis" | grep -F '  det-zclean [')"  "ZOMBIE (no staged delta) — prunable"
has "analyze: staged detached zombie is kept"    "$(printf '%s\n' "$analysis" | grep -F '  det-zstaged [')" "kept, never pruned"

# Without --yes: listed, nothing removed, nothing locked.
dry="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_prune 2>&1)"
has "dry-run lists the LANDED detached worktree" "$dry" "would remove worktree"
has "dry-run names it"                           "$dry" "det-landed [detached@"
[ -d ../det-landed ] && echo "ok: dry-run kept the LANDED detached worktree" || { echo "FAIL: dry-run removed a detached worktree"; fail=1; }
[ -e "$admin/det-zstaged/locked" ] && { echo "FAIL: dry-run wrote a lock"; fail=1; } || echo "ok: dry-run wrote no lock"
plan="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_cleanup 2>&1)"
has "plan lists the LANDED detached worktree as removable" \
    "$(printf '%s\n' "$plan" | awk '/^  SAFE worktrees/{s=1; next} /^  [A-Zs]/{s=0} s')" "det-landed [detached@"
has "plan keeps the detached orphans by name" \
    "$(printf '%s\n' "$plan" | awk '/^  ORPHAN kept/{s=1; next} /^  [A-Zs]/{s=0} s')" "det-commit [detached@"
has "plan says the staged detached zombie is kept" "$plan" "det-zstaged [detached@"
has "plan gives the kept zombie its reason"        "$plan" "kept, not pruned"
[ -d ../det-landed ] && echo "ok: plan-only kept the LANDED detached worktree" || { echo "FAIL: plan-only removed a detached worktree"; fail=1; }
[ -d "$admin/det-zclean" ] && echo "ok: plan-only kept the detached zombie metadata" || { echo "FAIL: plan-only pruned zombie metadata"; fail=1; }

# kit_gc_prune --yes: the LANDED one goes, both ORPHANs stay, the clean zombie is pruned, the
# staged one is not.
git worktree add -q --detach ../det-landed2 HEAD~1 >/dev/null 2>&1
out="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_prune --yes 2>&1)"
[ -d ../det-landed ] && { echo "FAIL: prune --yes left the LANDED detached worktree"; fail=1; } || echo "ok: prune --yes removed the LANDED detached worktree"
has "prune says why it removed it" "$out" "(LANDED (detached; ancestor of $init_branch))"
[ -d ../det-commit ] && echo "ok: prune --yes kept the detached worktree with a commit" || { echo "FAIL: prune --yes destroyed a detached commit"; fail=1; }
[ -d ../det-dirty ]  && echo "ok: prune --yes kept the dirty detached worktree"       || { echo "FAIL: prune --yes destroyed a dirty detached worktree"; fail=1; }
[ -d "$admin/det-zclean" ]  && { echo "FAIL: prune --yes left the clean detached zombie"; fail=1; } || echo "ok: prune --yes pruned the clean detached zombie"
[ -d "$admin/det-zstaged" ] && echo "ok: prune --yes did NOT prune the staged detached zombie" || { echo "FAIL: staged detached zombie pruned — its index is lost"; fail=1; }
has "prune says the staged zombie is kept" "$out" "det-zstaged"
t   "the staged tree is still readable from the kept index" \
    "$(GIT_INDEX_FILE="$admin/det-zstaged/index" git ls-files | grep -c '^zs.txt$')" "1"
# A second run must not prune it either (the keep is durable, not a one-off skip).
PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_prune --yes >/dev/null 2>&1
[ -d "$admin/det-zstaged" ] && echo "ok: a second prune --yes still keeps it" || { echo "FAIL: second prune dropped the staged detached zombie"; fail=1; }

# kit_gc_cleanup --yes takes the same path.
[ -d ../det-landed2 ] && { echo "FAIL: prune --yes left the second LANDED detached worktree"; fail=1; } || echo "ok: prune --yes removed every LANDED detached worktree"
git worktree add -q --detach ../det-landed3 HEAD~1 >/dev/null 2>&1
applied="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_cleanup --yes 2>&1)"
[ -d ../det-landed3 ] && { echo "FAIL: cleanup --yes left the LANDED detached worktree"; fail=1; } || echo "ok: cleanup --yes removed the LANDED detached worktree"
[ -d ../det-commit ] && echo "ok: cleanup --yes kept the detached commit" || { echo "FAIL: cleanup --yes destroyed a detached commit"; fail=1; }
[ -d ../det-dirty ]  && echo "ok: cleanup --yes kept the dirty detached worktree" || { echo "FAIL: cleanup --yes destroyed a dirty detached worktree"; fail=1; }
[ -d "$admin/det-zstaged" ] && echo "ok: cleanup --yes kept the staged detached zombie" || { echo "FAIL: cleanup --yes pruned the staged detached zombie"; fail=1; }
t   "the detached commit is still reachable from its worktree" "$(git -C ../det-commit rev-parse HEAD)" "$DET_COMMIT"
# --only is branch-scoped (effort close): it must not touch a detached worktree.
git worktree add -q --detach ../det-landed4 HEAD~1 >/dev/null 2>&1
PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_prune --yes --only '^sub/50[a-z]-' >/dev/null 2>&1
[ -d ../det-landed4 ] && echo "ok: --only leaves detached worktrees alone" || { echo "FAIL: --only removed a detached worktree"; fail=1; }

# ── #700: a clean `cckit start --detach` tree is LANDED even when HEAD is not on base ──────────
# The inspection folder lives at .claude/worktrees/detach+*; HEAD is the tip of a side branch, so
# the old "ancestor of base or main" rule would keep it as ORPHAN. gc removes it because the
# branch still names the commit.
git checkout -q -b feat/side
echo "side" > side.txt; git add side.txt; git commit -q -m side
git checkout -q "$init_branch"
mkdir -p .claude/worktrees
git worktree add -q --detach .claude/worktrees/detach+feat-side feat/side >/dev/null 2>&1
analysis="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_analyze 2>/dev/null)"
has "clean start --detach tree on a side branch is LANDED" \
    "$(printf '%s\n' "$analysis" | grep -F 'detach+feat-side [detached@')" "start --detach inspection tree"
PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_prune --yes >/dev/null 2>&1
[ -d .claude/worktrees/detach+feat-side ] && { echo "FAIL: prune --yes left the start --detach tree"; fail=1; } || echo "ok: prune --yes removed the start --detach tree"
# A commit made on the inspection tree is on no ref: ORPHAN, kept.
git worktree add -q --detach .claude/worktrees/detach+scratch HEAD >/dev/null 2>&1
echo "scratch-commit" > .claude/worktrees/detach+scratch/scratch.txt
git -C .claude/worktrees/detach+scratch add scratch.txt
git -C .claude/worktrees/detach+scratch commit -qm "detached scratch"
analysis="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_analyze 2>/dev/null)"
has "a start --detach tree with its own commit is ORPHAN" \
    "$(printf '%s\n' "$analysis" | grep -F 'detach+scratch [detached@')" "-> ORPHAN"
PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_prune --yes >/dev/null 2>&1
[ -d .claude/worktrees/detach+scratch ] && echo "ok: prune --yes kept the start --detach tree with a commit" || { echo "FAIL: prune --yes destroyed a start --detach commit"; fail=1; }
unset KIT_BASE_BRANCH

# ── #330: a FAILED gh read is "could not determine" — never "no PR", never deletable ────────────
# Two branches in a fresh repo. task/41-fresh has no commit beyond base, so the content check calls
# it LANDED without asking gh anything — the deletable verdict an OPEN issue #41 must block.
# task/42-work has a commit of its own and a PR the failing gh cannot list.
lacks(){ case "$2" in *"$3"*) echo "FAIL: $1 -> '$2' contains '$3'"; fail=1 ;; *) echo "ok: $1" ;; esac; }
mkdir "$tmp/outage"; cd "$tmp/outage" || exit 1
git init -q .; git config user.email t@t; git config user.name t
git symbolic-ref HEAD refs/heads/main   # `cckit gc` below resolves the base from config: main
echo base > base.txt; git add base.txt; git commit -q -m init
export KIT_BASE_BRANCH=main
git branch task/41-fresh
git checkout -q -b task/42-work; echo w > w.txt; git add w.txt; git commit -q -m "work"; git checkout -q "$KIT_BASE_BRANCH"
ghfail() {   # ghfail <case-arms> — a forge that answers the given arms and FAILS everything else (403)
  cat > "$GH_FIXTURE" <<FIX
case "\$method \$ep" in
$1
  *) code=403; out='{"message":"API rate limit exceeded"}' ;;
esac
FIX
}
# REST over the forge is the one transport (E537.3): the graphql/rest pair of #396 is one pass now.
transport=rest
  # (b) the PR list read fails; the issue-state read answers `closed`.
  ghfail '  "GET repos/o/r/issues/41"|"GET repos/o/r/issues/42") out='"'"'{"state":"closed"}'"'"' ;;'
  analysis="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_analyze 2>"$tmp/outage.err")"
  has   "$transport: PR list failed -> could not determine" "$(row task/42-work)" "UNKNOWN (could not determine"
  lacks "$transport: PR list failed -> never 'no PR'"       "$(row task/42-work)" "no PR"
  lacks "$transport: PR list failed -> not ORPHAN"          "$(row task/42-work)" "ORPHAN"
  has   "$transport: PR list failed -> an ancestor of base is not LANDED" "$(row task/41-fresh)" "UNKNOWN (could not determine"
  has   "$transport: PR list failure is said on stderr" "$(cat "$tmp/outage.err")" "could not read the PR list"

  # (c) every read fails: the open issue #41 cannot be seen, and its branch must still be kept.
  ghfail ''
  analysis="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_analyze 2>/dev/null)"
  has   "$transport: all reads failed -> 41 names the failed issue read" "$(row task/41-fresh)" "state read for issue #41 failed"
  lacks "$transport: all reads failed -> 41 is not LANDED"  "$(row task/41-fresh)" "LANDED"
  lacks "$transport: all reads failed -> 42 never 'no PR'"  "$(row task/42-work)"  "no PR"
  t     "$transport: all reads failed -> nothing is prunable" \
        "$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_has_prunable && echo yes || echo no)" "no"
  out="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_prune 2>&1)"
  lacks "$transport: all reads failed -> dry-run prune lists no delete" "$out" "would delete"
  PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_prune --yes >/dev/null 2>&1
  t     "$transport: all reads failed -> --yes KEPT task/41-fresh" "$(git branch --list task/41-fresh | wc -l | tr -d ' ')" "1"
  t     "$transport: all reads failed -> --yes KEPT task/42-work"  "$(git branch --list task/42-work | wc -l | tr -d ' ')" "1"
  plan="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_cleanup 2>/dev/null)"
  t     "$transport: cleanup plan counts both as UNKNOWN kept" "$(printf '%s\n' "$plan" | awk '/^  UNKNOWN kept/{print $3}')" "2"
  t     "$transport: cleanup plan counts no ORPHAN"            "$(printf '%s\n' "$plan" | awk '/^  ORPHAN kept/{print $3}')" "0"
  t     "$transport: cleanup plan counts no LANDED"            "$(printf '%s\n' "$plan" | awk '/^  LANDED branches/{print $3}')" "0"

  # (e) only the issue-state read fails; the PR list answers, and it is empty.
  ghfail '  "GET repos/o/r/pulls") out='"'"'[]'"'"' ;;'
  analysis="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_analyze 2>/dev/null)"
  has   "$transport: issue read failed, PR list ok -> 41 is UNKNOWN" "$(row task/41-fresh)" "state read for issue #41 failed"

  # (d) the verbs' JSON stays valid JSON with the failing forge, and carries the count.
  if command -v jq >/dev/null 2>&1; then
    ghfail ''
    js="$(PATH="$stub:$PATH" KIT_REPO="o/r" KIT_GC_REPO="o/r" "$ROOT/bin/cckit" gc --llm 2>/dev/null)"
    t "$transport: cckit gc --llm is valid JSON with the forge failing" "$(printf '%s' "$js" | jq -r 'type' 2>/dev/null)" "object"
    t "$transport: cckit gc --llm counts the unknown rows"       "$(printf '%s' "$js" | jq -r '.unknown' 2>/dev/null)" "2"
    t "$transport: cckit gc --llm reports no orphan"             "$(printf '%s' "$js" | jq -r '.orphan' 2>/dev/null)" "0"
    js="$(PATH="$stub:$PATH" KIT_REPO="o/r" KIT_GC_REPO="o/r" "$ROOT/bin/cckit" cleanup --llm 2>/dev/null)"
    t "$transport: cckit cleanup --llm counts the unknown rows"  "$(printf '%s' "$js" | jq -r '.unknown' 2>/dev/null)" "2"
  fi

  # (f) no forge at all: the PR list and the issue states are all "could not determine", nothing is
  #     prunable, and nothing is asked of the network.
  : > "$GH_CALLS"
  analysis="$(unset _FORGE_LOADED; PATH="$stub:$PATH" CCKIT_FORGE=none KIT_GC_REPO="o/r" kit_gc_analyze 2>/dev/null)"
  has   "no forge -> 41 is UNKNOWN" "$(row task/41-fresh)" "UNKNOWN (could not determine"
  has   "no forge -> 42 is UNKNOWN" "$(row task/42-work)"  "UNKNOWN (could not determine"
  t     "no forge -> nothing is prunable" \
        "$(unset _FORGE_LOADED; PATH="$stub:$PATH" CCKIT_FORGE=none KIT_GC_REPO="o/r" kit_gc_has_prunable && echo yes || echo no)" "no"
  t     "no forge -> no request was made" "$(wc -l < "$GH_CALLS" | tr -d ' ')" "0"
  t     "no forge -> the merged-PR lookup answers nothing" "$(unset _FORGE_LOADED; CCKIT_FORGE=none _kit_gc_issue_merged_pr 41 o/r)" ""
unset _FORGE_LOADED

# A definite answer still classifies as before: GitHub says "no such issue" for #41 (404) and
# returns an empty PR list — the branch is LANDED by content, not UNKNOWN.
cat > "$GH_FIXTURE" <<'FIX'
case "$method $ep" in
  "GET repos/o/r/pulls") out='[]' ;;
  "GET repos/o/r/issues/41") code=404; out='{"message":"Not Found"}' ;;
  *) code=403; out='{"message":"API rate limit exceeded"}' ;;
esac
FIX
analysis="$(PATH="$stub:$PATH" KIT_GC_REPO="o/r" kit_gc_analyze 2>/dev/null)"
has "an absent issue is not a failed read: 41 is LANDED" "$(row task/41-fresh)" "LANDED (ancestor of"
unset KIT_BASE_BRANCH

[ "$fail" -eq 0 ] && echo "ALL OK (kit-gc)" || echo "kit-gc: FAILURES"
exit "$fail"

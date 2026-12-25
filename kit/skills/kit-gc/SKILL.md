---
name: kit-gc
terms: Worktree
description: Garbage-collect the repo — prune worktrees whose PR merged or closed unmerged, delete those local + remote branches, surface orphan/unpushed commits and stale stashes, and flag issues whose PR merged but stayed open. Dry-run by default; destructive steps require explicit confirmation.
when_to_use: When the repo has accumulated stale branches, orphan worktrees, or stashes (the SessionStart hygiene hook flags this), or on demand to tidy before/after a chapter of work. Replaces the manual cleanup sweep.
---

# kit-gc — repo garbage collector

Plugin-direct skill — helpers resolve from `${CLAUDE_PLUGIN_ROOT}`.

Cleans what accumulates: merged-but-undeleted branches (local + remote), branches
whose PR closed without merge, orphan worktrees, stale stashes, orphan unpushed
commits, and stale-open issues.

> This skill is the **read-only classifier**. To act on its verdicts in one guided pass, use
> **`/kit-cleanup`** (`cckit cleanup`) — it consumes this same `kit_gc_analyze` output, so the two
> can never disagree about what is safe to delete.

**Safety contract:** read-only **analysis first** → present a plan → only delete
after the user confirms. Never touch: the base branch (`main`/`develop`), branches
with an **open PR**, worktrees of an open-PR branch, **a branch/worktree whose
associated issue is still OPEN**, or branches/commits whose work is **not on the base
branch's remote** (orphan work is surfaced, never auto-deleted).

> **Worktree↔issue association.** A branch `<kind>/<N>-<slug>` (or worktree dir
> `<kind>+<N>-<slug>`) belongs to issue **#N** — derived from the name, not registered.
> The legacy effort **sub** form counts too (efforts were retired in #678; old branches remain):
> `sub/<N><letter>-<slug>` / `sub+<N><letter>-<slug>` resolves to the parent issue **#N**, so a
> leftover sub of an open parent is protected. Exactly ONE trailing lowercase letter is a suffix — anything else
> (`16a04`, `1604a4`, `1604A`) is not an issue number and yields no association at all.
> The suffix is honored for **any** lowercase kind, not only `sub` (`feat/1604a-x` → #1604).
> That is deliberate: a spurious association can only ever *add* protection — an unrelated
> #N is either open (keep) or closed/absent (no claim asserted) — while narrowing it to `sub`
> would let gc delete a misnamed live branch.
> `gc` resolves #N and **refuses to remove anything whose issue is still open, even
> with no PR yet** — this protects in-progress worktrees that haven't opened a PR.
> Helper: `${CLAUDE_PLUGIN_ROOT}/lib/core/worktree-issue.sh` (`wt_issue_number`, `wt_protected_reason`).
>
> **The protection helper is mandatory.** `kit_gc_analyze` / `kit_gc_prune` load it via
> `_kit_gc_require_deps` and **abort with a FATAL (rc=1) if it cannot be sourced** — without it
> every issue-open check returns empty and the whole repo classifies as SAFE. A refusal is the
> correct outcome; never present a degraded analysis as a deletion plan. The dir resolution
> works under bash **and zsh** (`BASH_SOURCE` is bash-only, so zsh silently switched the
> protection off before #219).

## Execution

### 1. Refresh + analyze (read-only)

```bash
# Read-only analysis lives in the CANONICAL Family-1 home — the skill is a thin caller (#419):
#   lib/verbs/kit-gc.sh :: kit_gc_analyze   (also what `kit gc` + the kit-ui cockpit run)
source "${CLAUDE_PLUGIN_ROOT}/lib/core/kit-config.sh" && load_kit_config
KIT_GC_REPO="$KIT_REPO" source "${CLAUDE_PLUGIN_ROOT}/lib/verbs/kit-gc.sh"
kit_gc_analyze       # worktrees / branches / stashes, each tagged PROTECTED/SAFE/ACTIVE/CLOSED/LANDED/ORPHAN/UNKNOWN
```

Classify every branch/worktree (issue-open protection wins over everything except an explicit force):

| Bucket | Rule | Action |
| --- | --- | --- |
| **Protected (open issue)** | `wt_protected_reason` non-empty — associated issue **#N still OPEN** | **keep** — never prune, even with no PR / merged PR |
| **Protected (open light task)** | branch `light/<id>-<slug>` whose task is not `done`/`dropped` on the base branch — **light task <id> still OPEN** | **keep** — the task source answers, no issue is read |
| **Safe to delete** | PR `MERGED`, level with its remote (no unpushed commits), **and** issue closed/absent | prune |
| **Closed unmerged** | own PR `CLOSED` (not merged), issue closed/absent | prune the worktree, local branch and remote branch when the branch is level with its remote; **keep** when the branch holds unpushed commits |
| **Active** | open PR, or the base branch, or a worktree branch with an open PR | keep |
| **Landed** | **no PR of its own**, but its work is already on base — either check suffices: (a) *content*: every file it changed since its merge base has the same content on `origin/<base>`; (b) *lineage*: its name (`sub/<N>…`, `effort/<N>…`) or a `[#N]` / `(#N)` in a commit subject names an issue that is **closed with a merged PR** — found in the 200-PR index by head `<kind>/<N>-…`, or, when that PR has scrolled out of the window, through the issue's own `closedByPullRequestsReferences`; a sub-issue with no closing PR (subs close through `effort close`) is resolved once through its **parent**'s closing PR (sub-issues API). One lookup per issue per run, cached | prune, under the same dirty-worktree / unpushed guards as SAFE |
| **Detached worktree** | a worktree whose HEAD is detached has no branch, so no branch rule applies. It gets its own row in `# worktrees`, labelled `[detached@<sha12>]`: **LANDED** when the tree is clean **and** HEAD is an ancestor of the base branch or of `main`, or when it is a clean `cckit start --detach` tree (`.claude/worktrees/detach+*`) whose HEAD is still named by a ref; **ORPHAN** otherwise (uncommitted changes, or a HEAD on neither ref — a commit made on a detached HEAD is on no branch) | LANDED: prune (`git worktree remove`, no `--force`). ORPHAN: **surface, never auto-delete** |
| **Orphan** | fails both LANDED checks: commits whose content is **not on the base branch's remote** and no merged PR | **surface, never auto-delete** — offer to open a recovery PR |
| **Unknown** | a `gh` read **failed** (rate limit, outage, no `gh`): the PR list, or the branch's issue state. `UNKNOWN (could not determine …)` names which. Not the same as "no PR" or "issue closed" | **keep** — rerun when GitHub answers; never prune, never report it as an orphan |

For squash-merged branches, `--is-ancestor` and `git cherry` are unreliable (a squash rewrites the patch ids) — trust the **PR state** for a branch with its own PR, and the two LANDED checks for one without: an effort's `sub/<N><letter>` (merged into `effort/<N>`, then squashed), an `effort/<N>` whose remote ref is gone, and a Claude Code Agent-tool isolation worktree (`worktree-agent-<hash>`, which no verb creates). Then verify the branch is level with its remote (`git rev-list --count origin/<b>..<b>` = 0) before deleting. The LANDED row carries its reason (`content on origin/develop`, `issue #50 closed, its PR merged`; agent worktrees are named as such).

### 2. Present the plan

Print a table: worktrees to remove, branches to delete (local + remote), orphans to recover, stashes to drop, and stale-open issues (PR merged but issue still open). **Ask for confirmation** before any destructive step. Let the user veto per-bucket.

### 3. Execute (after confirmation)

Every deletion goes through the verb — the raw `git worktree remove` / `git branch -D` loop this
section used to document is what the base-branch guard exists to prevent, and it skipped the
recover-before-prune checks. `/kit-cleanup` prints the same plan, then acts on it:

```bash
cckit gc --yes           # same sweep as cleanup --yes: SAFE + CLOSED + LANDED rows (worktree, local branch, level remote ref)
cckit cleanup --yes      # deletes the SAFE + CLOSED + LANDED rows (worktree, local branch, level remote ref, LANDED detached worktree), prunes listed ZOMBIE metadata
# Stale-open issues (PR already merged)
cckit close <n> "Delivered via PR #<pr>."   # board Done + close; raw gh issue close is blocked (#364)
# Stashes — the one step that stays by hand, only after showing each diff and getting an explicit OK
git stash drop 'stash@{n}'   # or: git stash clear
```

A branch that `cleanup` leaves as ORPHAN is one whose work is **not** on base by either check: do not
reach for `git branch -D` — step 4.

### 4. Orphan handling

For each orphan branch with unique unpushed work: **do not delete**. Recover it
into a clean PR off the base branch (branch from `$BASE`, `git checkout <orphan> --
<paths>`, commit, push, open PR) so the user decides merge vs close.

## Rules

- **Dry-run + confirm by default.** Never delete without showing the plan first.
- **Never** delete the base branch (`main`/`develop`) or an open-PR branch/worktree.
- **Never** remove a worktree/branch whose **associated issue is still open** (`wt_protected_reason` non-empty) — close the issue first, or pass an explicit per-item override.
- **Never** drop a stash or delete an orphan branch without explicit per-item consent (stashes and unpushed commits are irreversible).
- **Delete through `cckit cleanup --yes`**, never a raw `git worktree remove` / `git branch -D` — the verb is the only path that applies the recover-before-prune guards to every row it touches.
- Verify a branch is **level with its remote** before deleting — an "ahead" branch may hold orphan work.
- Prefer enabling GitHub **"Automatically delete head branches"** so remote pruning stops being a manual step.

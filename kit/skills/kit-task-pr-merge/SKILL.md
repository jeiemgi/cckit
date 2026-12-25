---
name: kit-task-pr-merge
terms: Gate
description: Squash-merge the open PR for the current branch, switch to the base branch, and pull. Merges the base into the branch if conflicts are detected.
when_to_use: When work on an issue branch is ready to land. Always run after `/kit-task-pr`.
---

# kit-task-pr-merge

Plugin-direct skill — thin caller over the ONE canonical home
`${CLAUDE_PLUGIN_ROOT}/lib/verbs/kit-task-ops.sh` (`kto_task_pr_merge`). The verb logic lives
there, never inline here (kit-engine-boundary #1/#2). The op respects `KIT_BASE_BRANCH` (default
`develop`) and closes the PR's linked issues (native auto-close only fires on the default branch).

## Inputs

| Field     | Required | Notes                                          |
| --------- | -------- | ---------------------------------------------- |
| PR number | optional | Defaults to the open PR for the current branch |

## Execution

```bash
source "${CLAUDE_PLUGIN_ROOT}/lib/core/kit-config.sh" && load_kit_config
source "${CLAUDE_PLUGIN_ROOT}/lib/forge/gh-project.sh"
source "${CLAUDE_PLUGIN_ROOT}/lib/verbs/kit-task-ops.sh"

kto_task_pr_merge            # open PR for the current branch
# kto_task_pr_merge 845      # an explicit PR number
```

After it returns on the base branch, run the kit-sync drift check (advisory; never blocks). The
filter is `kit_sync_managed_filter` from `lib/core/kit-sync.sh` (#652). A file is kit-managed when the project's `kit.manifest.json` lists
it, so a project's own file under `.claude/skills/` is not flagged; with no manifest the path
pattern `KIT_SYNC_MANAGED_RE` decides (under `.claude/rules/` only the rule files the kit ships,
`kit/templates/rules/*.md`), and `kit_sync_warn` says so.

```bash
source "${CLAUDE_PLUGIN_ROOT}/lib/core/kit-sync.sh"   # kit_sync_managed_filter, kit_sync_warn
MAIN_WT=$(git worktree list --porcelain | awk '/^worktree /{print $2; exit}')
KIT_TOUCHED=$(git -C "$MAIN_WT" show --name-only --pretty=format: HEAD 2>/dev/null \
  | kit_sync_managed_filter "$MAIN_WT" | sort -u || true)
kit_sync_warn "$KIT_TOUCHED" "$(kit_sync_manifest_file "$MAIN_WT")"
```

## Rules

- Never merge a DRAFT PR — undraft first
- A head left over from a retired effort (`effort/*`, #678) merges like any other branch.
- Never force-push, anywhere: a pushed branch is updated with `git merge origin/<base>` and a plain push, never a rebase
- If the merge hits conflicts, the op aborts it cleanly and tells you to resolve with `git merge origin/<base>` from the branch's worktree
- If merge fails for a non-conflict reason (failing checks), the op reports verbatim and does not retry
- The op always ends on the base branch with a clean pull on success, and always cleans up the merged branch + worktree
- On success the last stdout line is `cd '<hub>'` (the primary checkout). Run it: `cckit merge` cannot move the caller's shell, and the worktree it ran in may already be gone
- Never delete a branch that still has an open PR or unpushed commits not on the base branch's remote

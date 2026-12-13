---
name: kit-task-pr
terms: Task
description: Commit current changes, push the branch, open a PR with the right template, labels, milestone, and link to the parent issue (+ board if enabled).
when_to_use: When work on an issue branch is ready for review. Replaces ad-hoc `gh pr create`.
---

# kit-task-pr

Plugin-direct skill — thin caller over the ONE canonical home
`${CLAUDE_PLUGIN_ROOT}/lib/verbs/kit-task-ops.sh` (`kto_task_pr`). The verb logic lives there,
never inline here (kit-engine-boundary #1/#2). The op respects `KIT_BASE_BRANCH` (default `develop`)
and the `KIT_PROJECTS_V2` board toggle, so the same code serves any project. `--base <branch>`
targets another branch for one PR — a hotfix to `main` — and the push exports the target to a git
pre-push hook as `KIT_PR_BASE`.

## Inputs

| Field          | Required | Notes                                                      |
| -------------- | -------- | ---------------------------------------------------------- |
| Issue number   | ✓        | Derived from branch name `<kind>/<N>-<slug>` if not passed |
| Summary        | ✓        | 1–3 bullets — the PR body's `## Summary`                   |
| Commit message | optional | Defaults to `<role>: <issue title>`                        |
| `--base <branch>` | optional | Open this PR against this branch, not the configured base (`KIT_BASE_BRANCH`) — a release PR `develop` → `main`. To cherry-pick an already-merged PR onto `main`, use `cckit hotfix <pr>` instead |

Ask via `AskUserQuestion` when the Summary is missing — never invent it.

## Execution

```bash
source "${CLAUDE_PLUGIN_ROOT}/lib/core/kit-config.sh" && load_kit_config
source "${CLAUDE_PLUGIN_ROOT}/lib/core/role-identity.sh"
source "${CLAUDE_PLUGIN_ROOT}/lib/forge/gh-project.sh"
source "${CLAUDE_PLUGIN_ROOT}/lib/verbs/kit-task-ops.sh"

kto_task_pr "" "$SUMMARY"            # issue # parsed from the branch
# kto_task_pr 173 "$SUMMARY" "tech-lead: admin Clerk sign-in"   # explicit
# kto_task_pr 173 "$SUMMARY" --base main                         # a release PR: base main, not the config's
```

The function prints `✓ <PR-URL>`.

## Rules

- Never open a PR for a branch off the `<kind>/<N>-<slug>` convention — the op aborts with instructions
- Never invent a Summary — ask if missing (the op refuses an empty Summary) · never push to the base branch directly
- `--base <branch>` wins over the configured base; exporting `KIT_BASE_BRANCH` does not (`load_kit_config` re-reads it from the config). `--base` with no value exits 2 before the commit and the push
- PR mirrors issue labels · if no milestone, the op omits it (no block)
- Commits every change the local gate saw: tracked edits and new files that are not ignored (`git add -A`), so the PR is never smaller than the worktree (#649). New files are named on stderr. A copied `.env.local` stays out because it is gitignored; a new file that must stay out of a PR belongs in `.gitignore`
- Title and body follow `pr.titleStyle`, `pr.orchestratorSection` and `pr.bodyStyle` in the config (`config-and-permissions` docs). `pr.bodyStyle: content` gives a `## Review` checklist for a draft in place of `## Verification`. `pr.bodyStyle: report` takes the author's body from `--body-file <path>` with `## Done`, `## Verified`, `## Assumed`, `## Not tested`, `## Your decision` (each non-empty, `none` when there is nothing) and refuses before the commit when one is missing
- `--title "type(scope): outcome"` sets the title; the op appends the `[#N]` token. With `pr.titleScopesFile` set, the scope must be listed in that file or the op refuses before the commit
- If `gh pr create` fails because the branch hasn't diverged, the op surfaces the error verbatim (likely forgot to commit)

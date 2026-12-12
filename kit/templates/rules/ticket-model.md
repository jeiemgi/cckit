# Ticket model — one issue, one PR

**GitHub is the single source of truth. The unit of work is one issue, and it lands as one small PR
into `{{BASE_BRANCH}}`.**

```text
issue #N  ──►  <kind>/<N>-<slug> branch + worktree (from {{BASE_BRANCH}})  ──►  ONE PR  ──►  {{BASE_BRANCH}}
```

## Why there are no efforts

Efforts (a parent issue, sub-issues, an integration branch, one PR and a close step) were retired
in cckit #678. RIP Efforts. A batch held finished work back until its last sub-issue landed, and its
close step repeated a review that every PR already had. Small PRs, each with its own checks, ship
sooner and are easier to review and to revert.

## The rules

- **Work too big for one PR is several issues.** Each one is demoable on its own and mergeable on
  its own: a vertical slice, or expand–contract for a wide refactor (add beside, move callers,
  remove).
- **A group of issues is a parent issue or a label, nothing more.** The parent has no branch, no PR
  and no close op of its own; it closes when its last child does. Order the children with
  `cckit new --blocked-by "#N"` and read the order with `cckit plan`.
- **The lifecycle is the task flow:** `cckit new` → `cckit start <N>` → `cckit pr <N>` →
  `cckit merge`. `cckit plan --wave` lists the next issues whose blockers are closed.
- **Issue body:** `## Goal` (the outcome), `## Scope` (what changes and what does not),
  `## For agents` (exact paths), `## Verification` (the commands that prove it).
- **A decision is recorded where it acts:** in the issue body, or in an ADR when it outlives the
  issue.

Old `effort/<N>` and `sub/<N><letter>` branches still parse, so `cckit gc` keeps protecting them
while their issue is open; `cckit merge` merges them like any other branch.

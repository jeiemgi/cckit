# Stage: plan — issues with Specs, in waves, inside this week's sprint

Input: a goal with a confirmed Grilling record. Output: one parent issue for the goal, one issue per
slice, each with a `## Spec`, ordered by `blocked_by` edges, on this week's sprint milestone. Each
slice lands as its own small PR (`rules/ticket-model.md`).

## 1. The sprint

A sprint is one week, Monday to Monday, named after its ISO week. Find it, and open it when the
forge has no milestone for it yet (re-running is safe):

```bash
cckit plan sprint name                                # 2026-W48
cckit plan sprint open --goal "<the one outcome of the week>"
cckit plan sprint list                                # open sprints, open and closed counts
```

## 2. Cut the slices

- **Vertical slices.** Every issue is demoable on its own, through every layer it needs, and
  mergeable on its own.
- **Expand–contract** for a wide refactor: add beside, move the callers, remove. The base branch
  stays green after every PR.
- **Each issue has a Spec:** what done means, as a checkable list. An issue nobody can check is
  not cut small enough. End an item only a person can accept with `(needs a yes)`; every report
  lists it under Waiting for a yes.
- **Waves.** Issues that touch disjoint files and block nothing run in the same wave; an issue that
  needs another's output is `blocked_by` it.

## 3. File the issues

The parent first, with its Spec and the Grilling record; then one issue per slice, each with its own
Spec and a `## Relations` line `Sub-issue of #<parent>`:

```bash
cckit new --kind plan --milestone <YYYY-Www> --body-file parent.md "<goal>"
cckit new --milestone <YYYY-Www> --body-file slice.md "<slice name>"
cckit new --milestone <YYYY-Www> --blocked-by "#<a>" --body-file slice.md "<slice that needs a>"
```

The parent has no branch, no PR and no close op of its own: it closes when its last child does.

## 4. Check the wave order

```bash
cckit plan --issues     # the open issues in dependency order, one wave per line
```

The verb's waves and the plan must agree. When they do not, an edge is missing: add it before
orchestrating.

## 5. Report

Write the step report in the order Status · Done · Waiting for a yes · Numbers · Failing or risky ·
Open questions · Next step (`references/step-report.md`), then post its trail comment:

```bash
cckit agent receipt <parent> --report .cckit/reports/<file>.md
```

Numbers: issues filed, waves, the sprint's open and closed counts. Waiting for a yes: any issue that
adds cost, and the plan itself when the owner asked to see it first.

# Stage: review — check each merged issue against its Spec

Input: a goal whose issues have merged, or claim to. Output: one verdict per issue, the gaps named,
and a decision on whether the parent is ready to close.

## 1. Read the state

```bash
cckit status --board     # each issue under the parent: open, in review, done
```

| State | Means | Do |
| --- | --- | --- |
| closed, its PR merged | the work is on the base branch | check its Spec items below |
| PR merged, issue open | the close op did not run | `cckit close <issue> "<summary>"` once its Spec holds |
| closed, no merged PR | closed on the forge, no change landed | find the work or reopen it |
| open | not built yet | back to orchestrate |
| no Spec | nothing to review against | write the Spec with the owner first |

## 2. Check each Spec item

A merged PR proves the change landed; it cannot prove the Spec holds. For each merged issue, read
its `## Spec` and check every item against the base branch: run the command an item names, read the
file it names, count what it counts. An item that cannot be checked is a defect in the Spec, not a
pass. Then the parent's own `## Spec`.

## 3. Decide

- Every issue merged and every Spec item holds: the parent is ready to close.
- A gap the goal covers: file it as a new issue under the parent and send it to orchestrate.
- A gap outside the goal: file it as its own issue and name it in the report.

## 4. Report

Write the step report in the order Status · Done · Waiting for a yes · Numbers · Failing or risky ·
Open questions · Next step (`references/step-report.md`). A Spec item ending `(needs a yes)` stays
under Waiting for a yes until the person accepts it. Then post the trail comment:

```bash
cckit agent receipt <parent> --report .cckit/reports/<file>.md
```

Numbers: issues merged of issues filed, Spec items checked and held. Failing or risky: every issue
not merged, and every Spec item that did not hold.

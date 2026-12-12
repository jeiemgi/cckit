# Stage: close — the sprint review, the retrospective, the goal

Input: a reviewed goal, or a sprint whose week is over. Output: the review and retrospective page,
the milestone closed, the parent issue closed.

## 1. Close the goal

Only after the review found every issue merged and every Spec item held (`references/review.md`):

```bash
cckit close <parent> "<what the goal delivered>"     # closes the parent; an open native sub-issue closes as not planned
```

There is no PR to merge here: each issue already landed as its own PR.

## 2. Close the sprint

At the end of the week, with the owner. Draft the review (what the sprint goal promised, what
shipped) and the retrospective (what to keep, what to change), then preview the page:

```bash
cckit plan sprint close --review-file review.md --retro-file retro.md --dry-run
```

The page lists the sprint goal, the issues done and the issues carried over, from the milestone.
Show it to the owner as a review page when the session can show one:

```bash
cckit page mode
cckit page open <sprint.html> --fallback .cckit/reports/<date>-sprint-<YYYY-Www>.md
```

Stop there and wait for a yes. The close writes the page and closes the milestone:

```bash
cckit plan sprint close --review-file review.md --retro-file retro.md
```

Carried-over issues stay open. Move them to the next sprint with `cckit plan sprint open` and
their milestone, or drop them from the plan; say which in the report.

## 3. Report

Write the step report in the order Status · Done · Waiting for a yes · Numbers · Failing or risky ·
Open questions · Next step (`references/step-report.md`), then post its trail comment:

```bash
cckit agent receipt <N> --report .cckit/reports/<file>.md
```

Numbers: issues done and carried over, goals closed. Waiting for a yes: the sprint close itself,
any release, which this stage never runs, and one line per Spec item ending `(needs a yes)` in a
goal this stage closes, naming what the person must look at.

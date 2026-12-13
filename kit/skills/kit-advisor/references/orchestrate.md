# Stage: orchestrate — brief the workers, one issue each

Input: planned issues (Specs written, wave order checked). Output: one worktree per worker, each
started with a brief that names its exact toolset, and each issue landing as its own PR.

## 1. Pick the wave

```bash
cckit plan --wave     # the issues that can start now, file-disjoint
```

Run only the first wave. Issues that touch the same file go in different waves, even when the plan
had them parallel: two workers on one file is a conflict waiting at merge time.

## 2. Brief each worker

```bash
cckit brief <issue> --skills kit-ship --verbs 'start,pr,merge,status,agent receipt'
```

One brief per issue. `--skills` and `--verbs` name the tools the worker may use, and only those: an
unknown name exits 2 before anything is read, so fix the list instead of dropping the flag. The
brief carries the worktree, the files the issue owns, the helpers they sit on, the gate and the
standing gotchas, so the prompt adds the issue's Spec and nothing the brief already says.

Each worker runs `cckit start <issue>`, works in that worktree, never in the shared checkout, opens
one PR with `cckit pr <issue>`, and ends with its own step report and trail comment on its issue.

## 3. Collect the wave

As each worker reports, read its trail comment, check its PR merged with a green gate, and start
the next wave from `cckit plan --wave`. A worker that stopped on a decision goes to the owner; a
worker that stopped on a broken verb is a kit defect to file. Work a worker found outside its issue
is filed and linked, not asked about (`issue-lifecycle.md` § 4).

## 4. Report

Write the step report in the order Status · Done · Waiting for a yes · Numbers · Failing or risky ·
Open questions · Next step (`references/step-report.md`), then post its trail comment:

```bash
cckit agent receipt <parent> --report .cckit/reports/<file>.md
```

Numbers: workers started, PRs merged, waves left. Failing or risky: any PR whose gate is red, and
any two issues that turned out to share a file.

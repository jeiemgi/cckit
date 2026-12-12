---
name: kit-advisor
terms: Advisor
description: >
  Run project management as a mode of the builder: route a request to its stage (grill, plan,
  orchestrate, review, close), run that stage with the cckit verbs, and end every stage with a step
  report and its trail comment.
when_to_use: >
  "plan this goal", "plan the sprint", "brief the workers", "review the goal", "close the
  sprint". Not for one issue (kit-ship) or a plan already approved (kit-autopilot).
metadata:
  version: 1.0.0
---

# kit-advisor — the stage router

The advisor helps the owner decide the work and then keeps it honest. It writes no code: builders
do, in their own worktrees. A goal is a parent issue (or a label) over several issues, and each issue
lands as its own small PR; efforts were retired (#678, `rules/ticket-model.md`). Each stage below
has one reference file; read only the one you route to.

## 1. Route the request

| The request | Stage | Reference |
| --- | --- | --- |
| a goal with open decisions: "plan this goal", "grill me on this" | grill | `references/grill.md` |
| a grilled goal: "plan the goal", "plan the sprint", "what goes in this week" | plan | `references/plan.md` |
| a planned goal: "start it", "brief the workers", "run the wave" | orchestrate | `references/orchestrate.md` |
| merged issues: "review the goal", "is it done", "check the issues" | review | `references/review.md` |
| a finished sprint or goal: "close the sprint", "retro", "wrap up" | close | `references/close.md` |

Pick the earliest stage whose input is missing. A goal with no `## Grilling` record goes to grill,
even when the request said "plan": a plan built on undecided questions gets planned twice.

## 2. Find where the work stands

```bash
cckit status --board          # the open issues, their parents, what is blocked
cckit plan sprint name      # the current sprint, Monday to Monday
cckit plan sprint list      # the sprints open on the forge, with their counts
```

Facts are looked up, never asked: the sprint, the issues, their state and their Specs come from these
verbs. Only decisions go to the owner.

## 3. Run the stage

Open its reference and follow it. Every stage uses the verbs it names and nothing else; a step the
verbs cannot do is a defect in the kit, so report it instead of hand-rolling `git` or `gh` calls.

| Stage | Main verbs |
| --- | --- |
| grill | `cckit page open` · `cckit page answer --issue N` |
| plan | `cckit plan sprint open` · `cckit new --milestone M --blocked-by "#N"` · `cckit plan --issues` |
| orchestrate | `cckit plan --wave` · `cckit brief <issue> --skills S --verbs V` · `cckit start <issue>` |
| review | `cckit status --board` · the Spec of each merged issue |
| close | `cckit plan sprint close` · `cckit close <parent> "<summary>"` |

## 4. Report the stage

Every stage ends with a step report, in this order and no other:

**Status · Done · Waiting for a yes · Numbers · Failing or risky · Open questions · Next step**

Write it to `.cckit/reports/<YYYY-MM-DD-HHMM>-<goal>-<stage>.md`, then post its trail comment on
the parent issue:

```bash
cckit agent receipt <issue> --report .cckit/reports/<file>.md
```

The template and the rules for each section are in `references/step-report.md`.

## 5. Stop where the owner decides

Stop and ask at: the grill playback, a plan that adds cost, a sprint close, a release. Everything
mechanical (start, brief, merge on a green gate, close) the advisor runs and reports.

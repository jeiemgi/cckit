---
name: kit-autopilot
terms: Captain
description: Autonomous execution under hard caps — run ONE long objective hands-off, OR drive the next wave of issues in parallel. On an APPROVED plan the captain DECIDES, MERGES each wave, and CONTINUES; it pings the human ONLY on a genuine blocker. THIN wrapper over the built-in /loop + the kit's orchestrate scripts; never a new engine.
when_to_use: When delegating work to run unattended — a single capped objective (overnight) or several planned flows at once without tab-juggling. A verifiable stop condition is required. Maps to Kun Chen's "Good Night Have Fun" (the loop) and "First Mate" (the multi-flow captain). Not for one-off tasks (just do them) or open-ended work with no measurable stop.
---

# kit-autopilot — capped, hands-off execution

## Current implementation limit

`cckit autopilot [<issue> …]` launches issue flows through `orchestrate.sh`. It accepts issue
numbers, `--cap`, `--agent`, `--dry-run`, `--no-seed`, `--force`, and `--session`.

`cckit autopilot run [<issue>] --objective "<text>"` runs ONE objective headlessly on the current
branch (`claude -p` or `codex exec`) and enforces these in code: `--max-iters`, `--max-seconds`,
`--round-seconds`, `--until "<cmd>"`, `--check "<cmd>"`, and a stop on a round that changed
nothing. `--max-tokens` is checked between rounds only, from the usage the runtime prints, and a
round that prints none stops the run. `--notify` and `--plan` are refused: nothing implements them.
A run never merges. The stop reason and the resume command are in `.cckit/autopilot/<branch>.json`;
`cckit autopilot run --resume` continues with the counters carried over.

The `/kit-autopilot "<objective>"` examples below that pass `--plan` or `--notify` are workflow
requirements, not working commands. If a requested limit is not in the enforced list above, report
it as unsupported and do not start that bounded run. A prompt asking an agent to stay under a
token budget does not enforce that budget. The full table, including what no live run has
confirmed, is in the docs site's agent-compatibility page under "Unattended run limits".

One skill, two modes — both delegate work that runs **autonomously to a verifiable stop, under hard
caps**. It is a **thin wrapper**: it composes the built-in `/loop` and the kit's `orchestrate`
scripts; it never reimplements looping or orchestration.

| Mode          | What runs                                                   | Wraps                                                         |
| ------------- | ----------------------------------------------------------- | ------------------------------------------------------------- |
| **objective** | one long objective on the current branch                    | the built-in `/loop` + caps + a stop-check                    |
| **plan**      | the next wave of unblocked issues, in parallel               | `cckit plan --wave` + `orchestrate.sh` + `orchestrate-watch.sh` |

> Need the plan first? `/kit-plan-next` (`cckit plan --next`) proposes what to build next from the
> kit's current capabilities, then hands a chosen item to `/kit-task-new` — one issue, one PR. Keep that planner output with the human/orchestrator; never feed it into a monitored
> agent's context (context-anxiety rule).

## Established-plan autonomy (the default)

**When the plan is already approved, the captain DECIDES + MERGES + CONTINUES — it does not bounce
back to the human to confirm a planned step.** "Do these issues", an approved
`cckit plan --wave`, or a green wave are an **established plan**: execute it end to end —
build a wave → merge its PRs → close the issues → gc → launch the next wave — **without asking
"merge or review?"**. A planned merge is _execution_, not a new decision (the canonical "Error 1" incident: stalling an approved plan to ask for a routine merge).

- A `risk:med` change the plan already approved (a product feature in the agreed scope) is **not** a
  reason to stop — the plan blessed it. The risk-tiered review tiers
  (`risk-tiered-review.md`) govern **ad-hoc** PRs, **not** execution of an approved plan.
- **The permission is shipped, not improvised.** `cckit init` scaffolds a **versioned**
  `.claude/settings.json` (from `kit/templates/settings/settings.json.tmpl`) whose explicit
  `Bash(cckit merge:*)` / `Bash(cckit watch:*)` allow pre-authorizes the wave-merge (a raw
  `gh pr merge` is blocked by the guard hook, #364) — checked in, so it travels to every
  worktree and collaborator (the gitignored `settings.local.json` does not). A captain merge that
  still prompts means the project predates the template: re-run `cckit init --upgrade`.

### Ping the human ONLY on a genuine blocker

Interrupt only when the plan genuinely can't proceed without a human:

- an **unresolvable merge conflict** the captain can't safely resolve;
- a **surprise always-human change not implied by the plan** — a NEW dependency/lockfile,
  security/auth/secret, or `.github/workflows/**` edit the plan didn't call for;
- a **real ambiguity the plan doesn't cover** (a fork the approved scope is silent on);
- a **destructive/irreversible step outside the plan**.

Everything else: decide, land it, report on completion.

## The contract (hard — both modes)

- **Caps are mandatory and hard.** A run declares a token budget, an iteration cap, and a
  **verifiable** `--until` stop-check. Autopilot refuses to start without them and never raises its
  own budget mid-run.
- **Plan mode merges its waves.** Driving an approved plan, the captain merges each wave's PRs
  (squash), closes their issues, and gc's — then advances any issue that was `blocked_by` them.
- **Objective mode never auto-merges its own run.** A single capped objective lands commits on its
  branch; the merge is the captain's/human's call under the plan, not the loop's.
- **No review pages.** An unattended run has no reader. `cckit page mode` answers `terminal` there
  (`cckit autopilot run` and the tmux wave worker export `CCKIT_HEADLESS=1`), and `cckit page open` prints instead and exits 0. Never set `CCKIT_PAGES=page`.
- **Never free-spawn (plan mode).** The parallel set comes from `cckit plan --wave`, never improvised;
  co-launch only **file-disjoint** issues (sequence the rest).

## Mode: objective (single capped run)

```
kit autopilot "<objective>" --max-tokens N --max-iters K --until "<check>"
```

| Flag                | Meaning                                                                     | Default  |
| ------------------- | --------------------------------------------------------------------------- | -------- |
| `<objective>`       | the goal in one line (e.g. "make the build pass and open a PR")             | required |
| `--max-tokens N`    | hard token budget for the whole run                                         | required |
| `--max-iters K`     | hard cap on loop rounds                                                     | required |
| `--until "<check>"` | a command that exits 0 when done (`typecheck`, a build, a test, a PR state) | required |

**Execution:** validate caps -> drive `/loop` with the objective -> after each round evaluate the
stop conditions -> commit each round's progress (commit-early; an unattended run must be durable if
the session dies). Work stays on the branch it started on (one branch per worktree).

## Mode: plan (drive the parallel set)

```
kit autopilot --plan            # read the plan and launch the planned set
```

1. **Read the plan** — `cckit plan --wave` lists the next wave: the open issues whose `blocked_by`
   edges are all closed. That output IS the launch plan — the set and the order are read from it,
   not chosen.
2. **Launch** — `orchestrate.sh <issueA> <issueB> ...` (one worktree per issue, file-disjoint;
   respect `blocked_by` so blocked issues wait). Use `--notify`.
3. **Babysit** — `orchestrate-watch.sh` (launched by `--notify`) signals PR open / conflict / failing
   checks / merged, and GCs each worktree + branch on merge.
4. **Decide + advance** — as each wave's gates go green, **merge it** (established-plan autonomy
   above) and advance any issue that was `blocked_by` it. Surface to the human only a genuine blocker.
5. **Close the wave** — a merged wave closes only with no new loose issues. `cckit watch --merge`
   runs `cckit doctor --loose --ratchet` after it merges; merging by hand, run it yourself:
   - exit 0 — at or under `lib/core/loose-issues.baseline`: the wave closes; launch the next one.
   - exit 1 — over the baseline: the wave stays open (`cckit watch` exits 3 and shows no next wave).
     File each listed issue — a new issue with its relation (`cckit new --blocked-by`), or Backlog
     on the board — then run the ratchet again.
   - exit 2 — not judged (no forge, no repository, no baseline): note it in the report and advance.

## On wake / on a pause (the report — always)

- **Branch(es)** + final short HEAD, or per-flow PRs (plan mode).
- **Commits made** this run (count + one-line subjects).
- **Why it stopped** — cap hit / check passed / stalled / waves landed / a genuine blocker (what + the decision needed).
- **State** — objective verifiably done, or parked (and the next step a human needs).

## Stop conditions (any one ends a run)

1. **Cap hit** — `--max-tokens` or `--max-iters` reached.
2. **Check passes** — `--until` exits 0, or all planned waves are merged.
3. **No new progress** — no new commit / no measurable advance for K rounds (stall guard).
4. **Genuine blocker** — pause + report (see above).

## Rules

- **Never start without a verifiable check** — an uncapped, uncheckable run is banned.
- **Thin wrapper only** — never grow a second loop or orchestration engine here; if `/loop` or the
  orchestrate scripts lack something, fix them at the source.
- **Adopt-first** — evaluate Kun Chen's open-source **GNHF** (the loop) and **First Mate** (the
  captain) before extending this native skill; this is the thin native version.

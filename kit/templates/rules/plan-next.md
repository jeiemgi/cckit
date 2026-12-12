# Plan-next — forward planning from the current state

cckit plans **forward from what already ships**. `cckit plan --next` (and the `/kit-plan-next` skill)
inventory what the kit CURRENTLY ships at runtime — skills, verbs/commands, rules, docs —
and propose what to build next, grounded in that inventory.

> Two planners coexist, and they answer different questions. `cckit plan` / `/kit-next` order the
> issues that **already exist** (deps-ordered, file-disjoint waves). `cckit plan --next` proposes the
> issues that **don't exist yet**, derived from gaps in the current inventory. Use plan-next
> to decide *what* to create; use plan / next to decide *in what order* to do the created work.

## Where it sits in the workflow

```
cckit plan --next        →  propose next work (grounded in current skills/verbs/rules/docs)
   └─ /kit-plan-next   →  choose one with the human, hand off to:
        └─ /kit-task-new  →  file it as one or more issues, one PR each (ticket-model.md)
             └─ cckit plan / cckit next  →  order + drive the now-existing work
```

It feeds [`/kit-task-new`](ticket-model.md), which files the issues the rest of the lifecycle
drives.

## The mandatory docs + README step (docs-always)

**Every plan plan-next emits carries a docs + README update step as rank 1 — never
dropped, even for a tiny change.** Docs are part of "done," not a follow-up. When you split a chosen
proposal into issues, one of them MUST be the docs + README update.

## Grounded, not generative

The proposals are deterministic and derived from the inventory, not invented:

- **Coverage gaps** — skills or verbs that ship but are not referenced in any doc page become
  "document X" proposals.
- **Thinnest area** — the capability area with the fewest entries becomes a "deepen X" proposal, so
  there is always at least one concrete next issue beyond docs.

Run it from the cckit repo for a full inventory, or from a host project where the kit is installed —
there it degrades to whatever capability dirs exist (host docs only) and never crashes.

## Critical — context-anxiety rule

**The plan-next output is HUMAN / orchestrator-facing ONLY.** It must NEVER be injected into a
monitored model's prompt or context, and it is never wired into any agent's context automatically.

The thesis is the opposite of context-stuffing: planning that is *pre-grounded* in the current
docs/skills/rules means the EXECUTING agent burns fewer tokens rediscovering what the kit can do —
the plan informs the human/orchestrator's decision, then only the CHOSEN, scoped issue reaches an
agent. The verb states this in its output footer; the
skill states it up front.

## See also

- [ticket-model.md](ticket-model.md) — the unit of work a chosen proposal becomes.
- [plan-output-format.md](plan-output-format.md) — the format for any written "plan" deliverable.

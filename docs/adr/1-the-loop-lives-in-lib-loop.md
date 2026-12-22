# 1. The loop lives in lib/loop

- Status: accepted
- Date: 2026-12-22
- Issue: #722
- Parent: #719

## Context

#719 makes the engineering loop cckit's core. The docs benchmark already ran as `cckit bench`. The verb count in `lib/core/verbs.baseline` may only go down. The CLI is bash. Session traces need a default folder that worktrees share and git does not commit.

The owner recorded three decisions on 2026-12-21.

## Decision

**D2. One verb, `cckit loop`, with every subcommand registered.** The subcommands are `trace`, `send`, `pr-traces`, `judge`, `rule-judge`, `evidence-judge`, `bench`, `lap`, `open-coding` and `groups`. `cckit bench` is an alias of `cckit loop bench`, so the top-level verb count stays at the live baseline (37). Aliases do not count. `cckit bench` stays until 1.0.

**D3. The loop core is Node 22 ES modules under `lib/loop/`, with no dependencies.** Tests use `node:test` and run in the gate through `lib/loop/loop-test.sh`. `lib/loop/index.mjs` loads `lib/loop/<subcommand>/index.mjs`. A later issue adds or replaces files in its own folder and does not edit `index.mjs`.

**D4. Local traces default to `<git-common-dir>/traces/sessions/`.** Worktrees share that folder. Git does not commit it. Traces are pruned after `loop.traceRetention` days (default 14). The `loop` block in `kit.config.schema.json` holds that key and the rest of the loop config, so later issues do not edit the schema.

## Consequences

- A stub subcommand prints `not built yet, coming in #<child issue>` and exits 1 until its issue lands the behaviour.
- `cckit loop bench` keeps the existing documentation-benchmark subcommands. #728 adds evaluator and kit-change beside them.
- The CLI still has no root package lockfile. `lib/loop/` uses the Node standard library only.

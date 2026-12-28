# AGENTS.md

This project is driven by [cckit](https://cckit.dev). Every operation is a `cckit` verb in the shell.

- Read state before acting: `cckit status --board --json`.
- One issue, one branch, one worktree, one pull request. Start with `cckit start <issue>`, work in the worktree it prints, and open the pull request with `cckit pr <issue> "<summary>"`.
- Append `--json` to any verb for machine-readable output.
- Paths and repository settings come from the project config. Do not invent them.
- A raw `gh issue create`, `gh pr create`, `gh pr merge`, `gh issue close`, or a new branch from the base branch is blocked. Run the `cckit` verb the guard names.

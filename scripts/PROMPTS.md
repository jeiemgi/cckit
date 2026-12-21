# scripts/ — two kept stubs and the benchmark harness

The code moved to `lib/` in #600-#604. The forwarding stubs that kept the old paths working were
due "in the release after 0.13" (decision 66) and went in #737, all but two:

| Stub | Forwards to | Why it stays |
| --- | --- | --- |
| `scripts/check.sh` | `lib/core/check.sh` | the rules (`delegation-brief.md` § Gate commands) and the docs name `bash scripts/check.sh` as the gate |
| `scripts/web-install.sh` | `lib/verbs/web-install.sh` | the public install URL, `curl -fsSL https://raw.githubusercontent.com/jeiemgi/cckit/main/scripts/web-install.sh \| bash` (README) |

`scripts/benchmark/` is the harness `cckit init` copies, not yet moved.

A project's own `scripts/` is a different directory: `cckit init` copies real helpers there
(`scripts/setup-labels.sh`, `scripts/lib/kit-config.sh`, `scripts/lib/kit-cli.sh`, …). Paths like
`./scripts/task-sync.sh` in `kit/templates/` name those copies, not anything here.

| Rule | Check |
| --- | --- |
| A file directly under `scripts/` or `scripts/lib/` is a forwarding stub or a symlink | `lib/core/layout-fence.sh` |
| The stub count may not grow; a removed stub lowers the baseline in the same change (now `scripts-top 2`, `scripts-lib 0`) | `lib/core/layout-fence.sh` |
| A copy an upgrade retires in a project is a row of `kit/upgrade.json`, not code | `lib/core/upgrade-retired-test.sh` |
| Everything passes the local gate | `bash scripts/check.sh` |

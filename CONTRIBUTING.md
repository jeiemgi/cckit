# Contributing to cckit

Contributions — issues, ideas, and pull requests — are welcome.

## Where it lives

cckit is a standalone repository: **https://github.com/jeiemgi/cckit**. Contributing means opening
an issue or a pull request against this repo.

## Workflow

cckit develops itself with its own lifecycle:

```bash
cckit start <issue>          # isolated worktree + branch
cckit start --detach <ref>   # detached worktree at <ref>, no branch
# … make your change, commit early …
cckit pr <issue> "<summary>" # open the PR
```

- Branch from `develop` (the integration branch); one issue = one branch = one PR. `main` is
  releases-only. `cckit start` already branches from the configured base.
- **Scope after v0.10.** The landing-site rebranding and the docs rewrite are paused: cckit changes
  only for what the projects built with it need, through weekly contributions. The paused issues
  stay open and resume by decision, not by default.
- Use [Conventional Commits](https://www.conventionalcommits.org/) — releases are cut from them.
  PRs are squash-merged, so **the PR title must be a Conventional Commit subject** (`type(scope): summary`).
  **`cckit pr` builds one for you** (derived from the issue's `kind:` label, `[Effort …]` prefix
  stripped); pass an already-conventional summary — `cckit pr <issue> "fix: guard the empty case"` —
  to set the type yourself. CI (`commitlint`) fails the PR until the title is valid; check one locally
  with `lib/core/commitlint.sh "feat: your summary"`.
- Run the local gate before opening a PR: `bash lib/core/check.sh` (shell syntax, valid manifests,
  the leak fence, the forge fence, the commitlint rules, the skill-listing and instruction-file budgets,
  installed hooks against their templates). A green gate is the bar.
- A fresh worktree has no `desk/node_modules`. Locally, `desk/desk-test.sh` then skips with a
  one-line notice. In CI (`CI` is set) the same missing install fails the gate. CI installs `desk/`
  before the gate (`.github/workflows/test.yml`). To run the desk Node tests locally:
  `pnpm install --frozen-lockfile` in `desk/`.
- **The leak fence.** cckit is public and is developed next to private repositories, so gate step 3
  fails on any tracked line that contains a private word: a product or client name, a person's name,
  a private path. The built-in word is always on; your own patterns live in `.cckit/leak-words`
  (local, gitignored, one extended regex per line) or in the `CCKIT_LEAK_WORDS` repository secret
  (CI, `|`-separated). Never commit the list: a public denylist publishes the words it hides. A hit
  prints `file:line` only. `pnpm-lock.yaml` files are not scanned: pnpm writes them from public package
  names, which can match a private word. `bash lib/core/leak-fence-test.sh` is its selftest. Write a word end as
  `([^[:alnum:]]|$)`, not `\b`: `\b` matches nothing in `git grep -E` on macOS.
- The gate ends with `bash lib/core/test.sh`, which runs every `*-test.sh` under `bin/` and
  `scripts/`, several files at a time (the CPU count, capped at 8). `bash lib/core/test.sh <pattern>`
  runs the files whose path matches; `-j <N>` or `TEST_JOBS=<N>` sets how many run at once,
  `--serial` runs one at a time and `--timings` lists wall seconds per file. A new test file keeps
  its fixtures under its own `mktemp -d` and binds no fixed port, because it runs beside others; if
  it cannot, put `# test-runner: serial` in its first 30 lines and it runs alone after the rest.
- **No pipe into a reader that stops early.** `producer | grep -q PAT` and `producer | head -1`
  let the reader exit while the producer is still writing. The producer then gets SIGPIPE — or a
  write error where SIGPIPE is ignored, which is the case on GitHub Actions — and under
  `set -o pipefail` the pipeline fails although the match was found. A test written that way fails
  at random under load (cckit issue 449: `printf: write error: Broken pipe`, then an assertion that
  read `no` for `yes`). Write `grep -q PAT <<<"$var"`; capture a command first
  (`out="$(cmd)"; grep -q PAT <<<"$out"`); use `sed -n 1p` for `head -1` and an `awk` rule without
  `exit` for "first match". `lib/core/review-lint.sh` fails the gate on a new `| grep -q` or
  `| head -N` under `bin/` or `scripts/` (rule `pipe-into-early-exit-reader`).
- **A lock is taken with the shell, not with `mkdir`.** `( set -C; : > "$lock" ) 2>/dev/null` is an
  `O_EXCL` open. `mkdir "$lock"` is not exclusive everywhere: the `mkdir` of uutils coreutils
  0.10.0 (Ubuntu 26.04, GitHub's `ubuntu-latest`) exits 0 for every process that races to create
  the same directory. A test of a lock races the primitive itself — N processes, one attempt each,
  exactly one winner — as `lib/core/worktree-ports-test.sh` section 7 does.

## A rule declares when it loads

Claude Code loads every `.claude/rules/*.md` without a `paths:` frontmatter into every session. A
rule that covers one kind of file therefore opens with `paths:`, so it loads only when a matching file is read:

```markdown
---
paths:
  - "**/*.tsx"
---
```

`kit/templates/rules/react-annotate.md` is the shipped example. A cross-cutting rule (branch naming, the
ticket model) stays unscoped, and a behavioural routing rule must: scoped, it would not load until a
matching file had already been read. A rule that outgrows 200 lines splits into a short rule plus a
`knowledge/` doc it points at. `lib/core/instruction-budget-lint.sh` is the gate — `--report` lists
every file's cost; `lib/core/instruction-budget-baseline.txt` grandfathers `naming-and-ids.md` (208
lines), which may shrink but not grow.

## Durable prose goes through `concrete`

Every durable artifact — a commit message, a PR or issue body, a rule, an ADR, a knowledge doc —
goes through the `concrete` skill (`.claude/skills/concrete/SKILL.md`) before it is written. It diagnoses first, cuts only by
**named offense** and never by length, and treats evidence — commands, output, exit codes,
reproductions, file paths, numbers, stated limits — as untouchable. The two offenses that matter are
`O13` unverifiable claim and `O14` undecided decision: when either fires, fix the gap (verify the
claim, make the decision) instead of rewording it.

`.claude/rules/communication-style.md` states the mandate;
`.claude/rules/delegation-brief.md` § *Durable prose — the concrete pass* is what carries it to a
delegated agent, and `cckit brief <issue>` emits that block. A sub-agent applies a skill only when
it is told to, so the brief is where the instruction has to live.

The receipt for why that matters is this repo's own history: `concrete` shipped in PR 247 and
`communication-style.md` has mandated the pass ever since, but no brief mentioned it, so no issue or
PR body written before #283 records one. Issue #254 exists to run the kit's own prose through it
after the fact.

## cckit's own `.claude/`

`kit/templates/skills/` and `kit/templates/rules/` are what `cckit init` writes into a **consuming**
project. cckit is the kit, so it was never `cckit init`'d against itself — for its whole history
those templates shipped to every consumer and applied to nothing here.

`.claude/skills/` and `.claude/rules/` are now the subset cckit applies to its own work. It is a
subset by decision, not by accident: `page-design` serves a page built through `cckit task run`,
`plan-output-format` mandates a plans dir cckit does not use (the parent issue is the plan), and so
on. No agents are installed — `AGENTS.md` plus `cckit brief` is this repo's delegation contract.

`lib/core/self-install-test.sh` is the guard, and the manifest lives in it:

- Every template under `kit/templates/skills/` and `kit/templates/rules/` must be listed as **installed** or
  **skipped with a reason**. A new template fails the test until someone decides — which is what
  stops the silent partial install from coming back.
- Every installed file must still match its template: byte-identical, or byte-identical after
  `init`'s `{{VAR}}` substitution (`{{PROJECT_NAME}}`, `{{OWNER_NAME}}`, `{{COMMS_LANG}}`,
  `{{BASE_BRANCH}}`, …), or — for `delegation-brief.md`, whose template asks the project to fill in
  its own specifics — identical in the kit-owned sections.

Edit a template and the installed copy in the same commit, or the test fails.

**A template must never hard-code a value the project can override.** The retired
`kit/templates/rules/effort-model.md` named `main` as the branch efforts cut from and open their PR against; this repo integrates on
`develop`, so the installed copy told agents to target a releases-only branch — and it passed the
byte-identical check, because byte-identical to a wrong template is exactly the bug. The integration
branch is `{{BASE_BRANCH}}` now, resolved by `init.sh` from `github.baseBranch` (falling back to
`integrationBranch` / `flow` / the repo's GitHub default / `main`, the same precedence as
`KIT_BASE_BRANCH` in `lib/core/kit-config.sh`) and written back into the generated config so the
rendered rule and the resolver can never disagree. `lib/core/self-install-test.sh` fails if either
half regresses.

## Scope of changes

- **bash CLI + lib** → `bin/cckit`, `scripts/lib/*.sh`. A new verb is a row in
  `lib/core/verbs.tsv` (name, question, prompt, usage, needs) plus its `case` label in
  `bin/cckit`; run `bash lib/core/verbs-gen.sh` to refresh the CLI reference block.
  `lib/core/verbs-test.sh` fails when the dispatcher, the help, the catalog, the CLI reference,
  `kit/skills/routing.yaml` or `lib/core/forge-report.sh` disagree with the table.
  The top level only shrinks: `lib/core/verbs-ratchet.sh` fails the gate when the table holds more
  `verb` rows than `lib/core/verbs.baseline`, so a new command is a subcommand of a verb that exists.
  To rename a verb, change its row's name and add an `alias` row for the old name
  (`old<TAB>alias<TAB>new`, the other columns `-`): the old name keeps working and prints a one-line
  notice. To retire one, fold it under another verb and lower the baseline in the same change.
- **Claude Code plugin** → `skills/`, `commands/`, `.claude-plugin/`.
- **Docs** → `docs-site/` (published to [cckit.dev](https://cckit.dev)).
- **What cckit installs for itself** → `.claude/skills/`, `.claude/rules/`, and the manifest in
  `lib/core/self-install-test.sh`.

### Every lib file declares how it fails

A helper in `scripts/lib/` either propagates a failure to its caller or swallows it. Both are
correct — a logger that breaks the op it logs is worse than a lost log line — but a caller mixing
the two silently inherits the weaker behaviour. So each file states which it is, on one greppable
line at the end of its header comment:

```
# errors: best-effort — warns and returns 0 so a failed post never breaks the PR flow
```

| Value | Meaning |
| --- | --- |
| `pure` | No network, no state mutation, no side effects; deterministic on its args/stdin. Safe to call anywhere. The kit's baseline tools (`git`, `jq`, `date`, coreutils) are assumed present — a helper that shells out to one of them is still `pure`, because the whole CLI already requires them. Reach for `strict` when the helper depends on something that may genuinely be missing (`gh`, auth, a network call). |
| `strict` | A failed dependency or API call returns non-zero. A call that could not run is never reported as a clean result. |
| `best-effort` | Warns on stderr and returns 0, so the calling op is never broken. |
| `mixed` | Both, per function — the reason says which half is which. |

The reason after the em dash is required, not decorative: for a `mixed` file it is the only thing
telling a reader which functions propagate. `lib/core/errors-header-test.sh` fails on a missing
header, a value outside the vocabulary, or a bare value with no reason — so a new lib file cannot
land without one.

## License

By contributing, you agree that your contributions are dual licensed under MIT OR Apache-2.0
(see [LICENSE-MIT](LICENSE-MIT) and [LICENSE-APACHE](LICENSE-APACHE)), matching the project.

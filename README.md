<p align="center">
  <img src=".github/banner.png" alt="cckit — you're the architect, cckit runs the mechanics" width="100%">
</p>

# cckit

> **You're the architect. cckit runs the mechanics.** The GitHub work lifecycle — issues,
> worktrees, PRs, merges, parallel agents — as one CLI that Claude Code or any other agent can drive.

[![License: MIT OR Apache-2.0](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](#license)
[![Built for Claude Code](https://img.shields.io/badge/built%20for-Claude%20Code-8A63D2.svg)](https://docs.claude.com/claude-code)
[![Docs](https://img.shields.io/badge/docs-cckit.dev-0A7E8C.svg)](https://cckit.dev)
[![Platforms: macOS · Linux · WSL](https://img.shields.io/badge/platforms-macOS%20%C2%B7%20Linux%20%C2%B7%20WSL-555.svg)](#platforms--requirements)

**[📖 Documentation](https://cckit.dev)** · [The idea](https://cckit.dev/philosophy/) · [Quick start](#quick-start) · [CLI reference](https://cckit.dev/cli-reference/) · [Contributing](CONTRIBUTING.md) · [Code of Conduct](CODE_OF_CONDUCT.md)

You bring the ideas. cckit handles the mechanics: the branch, the isolated worktree, the PR, the
merge, the cleanup, and the trail of issues that records *why*. It is a bash CLI plus a Claude Code
plugin (skills, rules, hooks). Claude Code is first-class, but any agent that can run a shell can
run every verb ([`AGENTS.md`](AGENTS.md) is the contract).

## What it does

| | |
| --- | --- |
| **One issue, one PR** | `cckit start <issue>` cuts a worktree and branch from a fresh base; `cckit pr` opens the PR; `cckit merge` lands it, closes the issue and removes the worktree. |
| **Parallel agents** | `cckit plan --wave` lists the issues whose blockers are closed; `cckit orchestrate` runs one agent per issue, each in its own worktree; `cckit watch --merge` gates and merges what is green. |
| **Sessions that resume** | `cckit handoff "<note>"` saves a resume-here note, and bare `cckit` prints it next session. `cckit agent msg send` mails another live session on the machine. |
| **Agent-readable output** | Every verb takes `--json`; list reads come back as TOON, which costs fewer tokens than the same rows as JSON. |
| **Git first, GitHub optional** | Bash over `git`. GitHub is reached over REST with a token; with no token the git core (`start`, `pr`, `merge`, `gc`) still runs and says what it skipped. |
| **No hardcoded project** | Everything comes from `cckit.config.json`. |

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/jeiemgi/cckit/main/scripts/web-install.sh | bash   # one-liner
brew tap jeiemgi/cckit && brew install cckit                                                     # Homebrew
npm install -g @jeiemgi/cckit                                                                    # npm (scoped: the bare name is taken)
```

From source: `git clone https://github.com/jeiemgi/cckit.git && cd cckit && ./lib/verbs/install.sh`
(symlinks `bin/cckit` onto your `PATH`).

### Platforms & requirements

| Platform | Supported |
| --- | --- |
| macOS | ✅ native |
| Linux | ✅ native |
| Windows | ✅ via WSL or Git Bash (not native cmd/PowerShell) |

Requirements: `bash` 3.2+, `git`, `jq`, `perl`, `curl`, and a GitHub token (`GH_TOKEN`, or a
signed-in `gh`) for the verbs that write issues and PRs. `gh` itself is optional. `cckit doctor`
checks each one and offers to install what is missing.

## Quick start

```bash
cckit doctor              # preflight: dependencies, GitHub auth, the integrations you switched on
cckit init [<folder>]     # guided setup: config, .claude/, then git + GitHub after one confirmation
cckit status              # where are we: undone local work, PRs waiting on you, cleanup available
cckit next                # the next unblocked issue and the command that starts it
```

Then the everyday loop:

```bash
cckit new --kind feat "Slug handles"            # file an issue
cckit new --blocked-by "#93" "Resolve slugs"    # order it after another one
cckit start <issue>                             # worktree + <kind>/<N>-<slug> branch from the base
cckit pr <issue> "what changed"                 # commit, push, open the PR
cckit merge                                     # squash-merge, close the issue, remove the worktree
cckit gc                                        # what can be pruned (report only); cckit cleanup acts on it
```

`cckit help` lists every verb grouped by the question it answers; `cckit <verb> --help` gives one
verb's usage, its question and a prompt to paste into an agent.

**Already have a repo?** `cckit scan` detects the stack, `cckit adopt` records the kit-shaped files
it already has. → [Existing repo](https://cckit.dev/getting-started/existing-repo/)

**Scaffolded by an older cckit?** `cckit update` says whether the project is behind;
`cckit init --upgrade --dry-run` prints what an upgrade would change, without changing it.
→ [Update a project](https://cckit.dev/getting-started/update/)

## Set up a project

`cckit init` takes a folder from whatever state it is in — empty, plain files, a git repo with or
without a remote — to a project `cckit start` can work on. It names what it found before writing
anything, asks in plain language, and every question has one recommended answer. It never
scaffolds in your home directory, `~/Desktop`, `~/Documents`, `~/Downloads` or `/`.

- **Profiles:** `software` · `content` · `marketing` · `research` · `automation` · `minimal`.
- **Agents:** `--adapter claude|codex|both`. Codex gets `AGENTS.md` and `.agents/` instead of `.claude/`.
- **Recipes** for a new project live in `kit/recipes/` (one ships: `nextjs-shadcn`), and databases
  in `kit/databases/` (one ships: `supabase`). cckit never reads or prints your secret values.
- **GitHub setup** — repo, `develop` branch, labels, auto-delete of merged branches, base-branch
  protection — runs after one confirmation, or with `--yes` when there is no terminal. A re-run
  skips what is done.

```bash
cckit init my-app --dry-run --recipe nextjs-shadcn --database supabase   # print every step, write nothing
cckit init --profile software --no-github                                # scaffold only
```

→ [cckit init reference](https://cckit.dev/init-reference/)

## The unit of work: one issue, one PR

Efforts — a parent issue, sub-issues and one integration branch landing as one PR — were retired in
0.15.0 (#678). A batch held finished work back until its last sub-issue landed. Now:

- **One issue lands as one small PR** into the base branch, with its own checks.
- **Work too big for one PR is several issues.** Group them under a parent issue or a label, and
  order them with `--blocked-by`. The parent has no branch and no PR; it closes with its last child.
- **`cckit effort` is an alias of `cckit plan`.** Its lifecycle forms (`new`, `start`, `pr`,
  `close`, …) print a notice and exit 2. Old `effort/<N>` and `sub/<N><letter>` branches still
  parse, so `cckit gc` protects them while their issue is open.

Other recent changes to the loop:

- **PR bodies can be a report.** With `pr.bodyStyle: "report"`, `cckit pr` takes the body from
  `--body-file` and refuses one without the sections Done, Verified, Assumed, Not tested and Your
  decision, in that order. `pr.titleScopesFile` refuses a commit scope the file does not list.
- **`cckit merge` keeps a worktree that holds untracked files**, lists them, and prints the command
  that removes it, instead of refusing the merge (#653).

The weekly rhythm: `cckit plan --issues` on Monday for the week's order (blockers first, then
`priority:p0` → `p3`), `cckit next` daily, `cckit gc` on Friday.
→ [Issue to merged PR](https://cckit.dev/development/issue-to-merged-pr/) ·
[Merge and close](https://cckit.dev/ship/merge-and-close/)

## Waves — several agents at once

```bash
cckit plan --wave                       # the issues ready now, with a brief for each worker
cckit orchestrate <issues…> --dry-run   # the launch plan; drop --dry-run to open one tmux pane per issue
cckit orchestrate --results --wait 600  # how each worker ended: success · failure · interrupted
cckit watch --merge                     # the captain: squash-merge the green PRs, hold the risky ones
cckit autopilot run <issue> --objective "make the tests pass" --until "pnpm test" --max-iters 5
                                        # one headless objective under hard caps
```

- **One agent, one worktree.** `orchestrate` leases each branch to one writer, and `start` refuses
  an issue another live session already claims (`cckit claims` lists them).
- **The captain holds PRs** that touch CI, lockfiles or secrets for a person. Set `review.command`
  and it also sends each PR to an agent reviewer and refuses to merge on `fail`; a PR with no
  verdict never merges silently.
- **`cckit qa`** brings up a review stack per issue on its own ports, opens the changed screen, and
  records a pass or fail against the reviewed commit.

→ [Run a wave in parallel](https://cckit.dev/development/run-a-wave-in-parallel/) ·
[Run unattended](https://cckit.dev/development/run-unattended/) ·
[QA lane](https://cckit.dev/review/qa-lane/)

## Asking a person: review pages and the desk

Some output needs a person to compare, annotate and answer, not just read.

- **Review pages.** A plan, a decision with options, or a grilling round opens as a page you
  annotate ([Lavish](https://github.com/kunchenguid/lavish-axi), third-party, run through `npx`).
  With no browser — CI, SSH, an unattended run — the same content prints to the terminal.
  `cckit page answer` writes the answer back to the issue. →
  [Review pages](https://cckit.dev/project-management/plan-pages/)
- **The review desk** (`desk/`, new). A Cloudflare Worker with a D1 database where agents post
  **cards** — approve a plan, label a judged output, note a trace, approve a kit change — and people
  answer them on a page, from a phone if they like. Answers are append-only, and the asking agent
  gets a signed notice. Agents use a JSON API or an MCP server; cards can carry images that people
  mark with points and boxes. It is not a ticket tracker: GitHub issues stay the tracker. →
  [`desk/README.md`](desk/README.md)

## Light tasks — work without GitHub issues

A team that does not track work in GitHub issues keeps one file per task under `tasks/`. State is
read from git, and review is still a pull request.

```bash
cckit task new "Write the spring newsletter"   # prints the id
cckit task start <id>                          # worktree + light/<id>-<slug> branch
cckit task finish <id> "what was done"         # push and open the PR
cckit task run <id> --check "pnpm build"       # or hand it to a headless agent: one round, then the PR
```

The `marketing` profile makes light tasks the default list and has the agent speak plain language
(draft, review, approve) instead of git terms. Page tasks run with the `page-design` skill, which
coordinates three third-party design skills in a fixed order.
→ [Light tasks](https://cckit.dev/project-management/light-tasks/) ·
[The marketing profile](https://cckit.dev/init-reference/#the-marketing-profile) ·
[Integrations](https://cckit.dev/integrations/)

## The forge and cloud sessions

Every GitHub call is REST over `curl`, through one port (`lib/forge/forge.sh`). The token comes
from `GH_TOKEN`, `GITHUB_TOKEN` or a signed-in `gh`; no verb runs a `gh` subcommand. That is why
the lifecycle verbs work in Claude Code cloud sessions, whose proxy refuses GraphQL. Two things are
still skipped there, each with one line on stderr: a board step REST cannot serve, and deleting the
remote branch after a merge. → [Config and permissions](https://cckit.dev/config-and-permissions/)

## cckit builds cckit

Every feature and fix in this repo went through cckit's own lifecycle: an issue, a worktree, a PR,
a merge. [Every closed issue →](https://github.com/jeiemgi/cckit/issues?q=is%3Aissue%20state%3Aclosed)

The repo also runs on the rules and skills it ships. `.claude/rules/` and `.claude/skills/` are the
subset of `kit/templates/` cckit applies to itself: one issue one PR, branch naming, merge safety,
the shared checkout, authoring (docs change with the behaviour), review pages, and the `concrete`
pass every commit and PR body goes through. `lib/core/self-install-test.sh` fails when an installed
copy drifts from its template. → [Rules cckit ships](https://cckit.dev/rules/)

The gate is `bash scripts/check.sh`: syntax and `shellcheck` over every script, JSON validity, the
leak, forge and force-push fences, the secret guard, then every `*-test.sh`. CI runs the same script.

## Project layout

```
cckit/
  bin/cckit        # the CLI dispatcher
  lib/core/        # shared libraries and the gate's checks (check.sh, fences, lints)
  lib/verbs/       # one implementation per verb (start, pr, merge, orchestrate, …)
  lib/forge/       # the forge port: GitHub over REST, or none
  scripts/         # forwarding stubs kept for old paths, plus the benchmark harness
  kit/             # what cckit installs: profiles, templates, skills, commands, recipes, integrations
  ontology/        # one JSON file per term the CLI, skills and rules share
  desk/            # the review desk (Cloudflare Worker + D1)
  docs-site/       # the documentation, deployed to cckit.dev (Astro/Starlight)
  benchmarks/      # doc-retrieval question sets and recorded runs
  .claude/         # the rules and skills cckit applies to its own work
  cckit.config.json
```

`bin/`, `lib/`, `kit/`, `scripts/` and `docs-site/` each have a `PROMPTS.md` that tells an agent how to
work there.

## Documentation

**[cckit.dev](https://cckit.dev)** — start with [the idea](https://cckit.dev/philosophy/). The
Software track ([cckit.dev/software](https://cckit.dev/software/)) is for developers; the
[Marketing track](https://cckit.dev/marketing/), also [in Spanish](https://cckit.dev/es/marketing/),
is for a team that works by talking to Claude and never opens a terminal. Guides carry a "Copy as
Markdown" prompt to paste into Claude Code. See also the [cookbook](https://cckit.dev/cookbook/)
and the [CLI reference](https://cckit.dev/cli-reference/).

## Built with cckit

Using cckit in your project? Add a badge (optional, but appreciated):

[![Built with cckit](https://img.shields.io/badge/built%20with-cckit-0A7E8C.svg)](https://github.com/jeiemgi/cckit)

```markdown
[![Built with cckit](https://img.shields.io/badge/built%20with-cckit-0A7E8C.svg)](https://github.com/jeiemgi/cckit)
```

More variants (HTML, flat-square): [Built with cckit badge](https://cckit.dev/badge/).

## Contributing

Issues and PRs welcome — see [`CONTRIBUTING.md`](CONTRIBUTING.md). cckit develops itself with its
own lifecycle (`cckit start` / `cckit pr`), and `cckit contribute "<summary>"` opens a contribution
PR gated on the repo checks. Be curious, and be kind — that's how the open-source community works.

## Support

If cckit saves you time, you can support its development:

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-jeiemgi-FFDD00?logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/jeiemgi)

## License

Licensed under either of

- MIT license ([LICENSE-MIT](LICENSE-MIT))
- Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE))

at your option. Unless you explicitly state otherwise, any contribution intentionally submitted for
inclusion in cckit by you, as defined in the Apache-2.0 license, shall be dual licensed as above,
without any additional terms or conditions.

## Disclaimer & trademarks

cckit is an **independent, community-built project for educational purposes**. It is **not an
official Anthropic product** and is **not affiliated with, endorsed, sponsored, or supported by
Anthropic PBC** in any way.

"Anthropic", "Claude", and "Claude Code", along with related names, logos, and marks, are
trademarks of **Anthropic PBC**. All rights to Anthropic's products, services, names, and
intellectual property belong to Anthropic. cckit uses these names only **nominatively** — to
describe interoperability with Claude Code — and claims no ownership of or rights to them.

cckit is provided **"as is", without warranty of any kind**, for learning and experimentation.
Nothing here is legal advice. You are responsible for your own use of cckit and for complying with
the terms of any third-party service it integrates with, including
[Anthropic's Usage Policies and Terms](https://www.anthropic.com/legal). The cckit source code
itself is licensed as stated above; this disclaimer does not extend cckit's license to any
third-party trademark or product.

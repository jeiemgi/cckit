# Delegation brief — what every delegated agent gets up front

When spawning a sub-agent (Agent tool, orchestrate, CI agent), **prepend this**. It encodes the
environment knowns so agents don't burn turns rediscovering "how do I get X". Keep it current —
when an agent rediscovers something it should have been handed, add it here.

## Project specifics (cckit)

- Repo `jeiemgi/cckit` · base branch **`develop`** (`main` is releases-only) · owner **`jeiemgi`** ·
  **no Projects v2 board** (`github.projectsV2: false` in `cckit.config.json`) — GitHub issues are
  the whole board, so every board-writing step is a no-op here.
- Build/dep tooling: the CLI is bash plus Node 22 ES modules under `lib/loop/`, with **no root
  dependencies** — there is no build step and no root lockfile (`/pnpm-lock.yaml` is gitignored as a
  stray artifact). `docs-site/` is the one installable package (Astro/Starlight, pnpm,
  `docs-site/pnpm-lock.yaml`).
- **Secrets by NAME, never value** — no token value is written anywhere in `bin/` or `scripts/`;
  every GitHub call goes through the forge port (`scripts/lib/forge.sh`, REST over `curl`), whose
  token is read at run time from `GH_TOKEN`, `GITHUB_TOKEN` or a signed-in `gh`, never from a file
  in the repo. No verb runs a `gh` subcommand. The one token in the repo is
  `GH_TOKEN` in `.github/workflows/release-please.yml`, fed from the `HOMEBREW_TAP_TOKEN` secret
  for the Homebrew tap push.
- Config lives in **`cckit.config.json` at the repo root**, not `.claude/kit.config.json` — cckit is
  the kit, so it was never `cckit init`'d against itself. Anything reading the scaffolded path finds
  nothing here.

## Standing gotchas (transferable — these bite on most projects)

- **Refresh the base first.** An isolation worktree can seed from a **stale commit**. Start with
  `git fetch origin <base> && git reset --hard origin/<base>` on a fresh branch; confirm
  `git rev-parse --short HEAD` == `git rev-parse --short origin/<base>` — resolve BOTH sides to a
  commit id, or you are comparing a SHA to a ref name and the check always "fails".
- **Commit so the guard sees the right branch.** A base-branch commit guard inspects the command's
  named directory — a `$VAR` path can resolve to the main checkout and false-block. Commit via
  `git -C <literal-worktree-path>` or `cd <literal-path>` (never a variable).
- **zsh quirks:** `${VAR:+--flag "$VAR"}` word-splits — pass flags explicitly. `status` and `path`
  are read-only vars — don't use them as loop variables.
- **Board finder paginates the full board.** `project_find_item_by_issue` (gh-project.sh) pages the
  whole board — use it; don't hand-roll a `first:100` query that misses recent issues.
- **Never hard-code the config path.** Two layouts exist and both are current, so
  `.claude/kit.config.json` is a guess, not the answer. `kit_config_path` (`scripts/lib/config-path.sh`
  in a scaffolded project, `lib/core/config-path.sh` in the cckit repo) resolves it in this order,
  walking up from the start dir: `$KIT_CONFIG` if set → a root
  `cckit.config.json` (self-host layout) → `.claude/kit.config.json` (scaffolded layout). Read
  `.github.owner` / `.github.projectNumber` / `.github.baseBranch` out of whatever it prints, or let
  `load_kit_config` (`kit-config.sh`, in the same directory) export `KIT_REPO` / `KIT_OWNER` /
  `KIT_BASE_BRANCH` / `KIT_PROJECT_NUMBER` for you.
- **Read the board from the local snapshot.** After `cckit status --board`, grep `.cckit/board.md` (the
  primary checkout's, shared by every worktree; sync prints its absolute path) with
  `rg '#572' <path>`: one line per open issue — status, kind, token, labels, title. `.cckit/`
  is gitignored, so give `rg` the path.
- **Project IDs are worktree-durable.** `source scripts/lib/gh-project.sh; load_project_ids`
  (`lib/forge/gh-project.sh` in the cckit repo) reads the captured IDs from the shared
  git-common-dir, so worktrees see them too.

## Durable prose — the concrete pass

Any delegated agent that will write a **durable artifact** — a GitHub issue body, a PR body, a
commit message, a rule, an ADR, a knowledge doc — applies the `concrete` catalogue to that text
**before** writing it.

The brief has to say this, because a sub-agent applies a skill only when it is told to or can read
the skill file. **An installed skill that no brief mentions does not fire** — a mandate written only
in `communication-style.md` reaches the orchestrator and stops there, and the artifacts it governs
keep shipping without the pass. Nothing warns you: the rule is present, the skill is installed, and
the output looks fine.

The constraints, so this block is self-sufficient when the skill file is not in the agent's context:

- **Cut only by NAMED offense, never by length.** A text can be long and clean. Name the offense in
  the diagnosis so the author can argue with it.
- **Untouchable:** evidence, command output, exit codes, reproductions, counts, dates, SHAs,
  `file:line`, flag and label names, stated limits, and the reason a claim was rejected. If a cut
  would remove one of these, the text is dense, not slop.
- **`O13` unverifiable claim** ("this improves quality", "this is more secure") and **`O14`
  undecided decision** (options listed as though a conclusion) are the two that matter. When either
  fires, the fix is the underlying gap — verify the claim, or make the decision. Rewording it into
  fluent prose is the failure mode, not the fix.

## Gate commands (cckit)

- **`bash scripts/check.sh` is the whole gate** and the bar for a PR: `bash -n` over every script in
  `bin/` + `scripts/`, `shellcheck --severity=error`, JSON validity of `.claude-plugin/plugin.json`
  and `cckit.config.json`, the leak fence (`scripts/lib/leak-fence.sh`: no private word in a tracked file; the list is local or the `CCKIT_LEAK_WORDS` secret), the forge fence (`scripts/forge-fence.sh`: no file outside `scripts/lib/forge*.sh` and `gh-rest.sh` calls `gh` or names `api.github.com`; ratchet in `scripts/forge-fence.baseline`, 0 and 0), the secret + privacy guard, installed hooks against their templates (`lib/core/hook-drift-lint.sh`), then `scripts/test.sh`
  (every `*-test.sh` under `bin/` and `scripts/`). `shellcheck` and `jq` are skipped when absent
  locally; CI installs both, so run them locally before trusting a green.
- `scripts/test.sh` runs the test files several at a time: the CPU count, capped at 8. `-j <N>` or
  `TEST_JOBS=<N>` sets the count, `--serial` runs one file at a time, `--timings` prints wall
  seconds per file, and a `<pattern>` argument filters by path. A failing file's output is printed
  whole after the run. A test file must therefore keep its fixtures under its own `mktemp -d` and
  bind no fixed port; one that cannot run beside others carries `# test-runner: serial` in its
  first 30 lines and runs alone after the rest. The runner turns `commit.gpgsign` and `tag.gpgsign`
  off for every test, so fixture commits are not signed with the developer's key.
- CI runs the same script: `.github/workflows/test.yml` on push to `main`/`develop` and on every PR.
  `.github/workflows/commitlint.yml` separately fails a PR whose **title** is not a Conventional
  Commit subject — PRs are squash-merged, so the title becomes the commit.
- There is no build and no typecheck. `docs-site/` builds on Vercel from its own package.

## The unit of work

- 1 issue = 1 branch = **1 small PR** (+ a `## For agents` section listing touched files). See
  `ticket-model.md`; efforts are retired. Sub-agents **don't merge** — implement,
  push, open the PR, and report the PR URL + a short summary + risks.

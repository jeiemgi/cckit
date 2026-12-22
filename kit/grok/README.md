# Grok Build

The files a cckit project installs so Grok Build can drive the lifecycle.

## Requirements

- `cckit` on `PATH`
- `jq`
- `bash`
- The project has already run `cckit init` (`cckit.config.json` or `.claude/kit.config.json`)
- Grok Build opens the project root
- On the Grok CLI, the project folder is trusted (`/hooks-trust`). Until then project hooks stay off.

## Install

From the project root, with this cckit checkout or install on disk:

```bash
bash /path/to/cckit/kit/grok/install.sh
```

When `cckit` on `PATH` is a symlink to that install:

```bash
root="$(dirname "$(readlink "$(command -v cckit)")")/.."
bash "$root/kit/grok/install.sh"
```

The installer writes these files and keeps any that already exist:

| File | What Grok does with it |
| --- | --- |
| `AGENTS.md` | Reads the cckit contract at the start of a session. Written only when the project has no `AGENTS.md`. |
| `.cursor/hooks.json` | Desktop Grok Build runs the guard before each shell command. |
| `.cursor/hooks/guard-cckit.sh` | Translates the desktop shell event into the cckit guard. |
| `.cursor/hooks/guard-raw-git-ops.sh` | The same raw-git check Claude Code runs. |
| `.grok/hooks/cckit-guard.json` | Grok CLI runs the guard before a shell tool call. Cursor-format entries in `.cursor/hooks.json` stay off on the CLI unless `features.cursor_hook_entries` is on. |
| `.grok/hooks/guard-cckit.sh` | The same translator, beside the CLI hook file. |
| `.grok/hooks/guard-raw-git-ops.sh` | The same raw-git check, beside the CLI translator. |

The raw-git check blocks `gh issue create`, `gh pr create`, `gh pr merge`, `gh issue close`, and a new branch from the base branch.

A second run changes nothing. If a hook file already exists and does not call the guard, the file is kept and the installer prints the hook to add, then exits 1.

## What this example does not install

Session traces and Langfuse export. Those stay in the project that already records Claude Code sessions.

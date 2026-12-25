# lib/ — library code, by layer

Four layers: `lib/core` for the gate, checks and helpers with no forge or
verb knowledge, `lib/forge` for the GitHub adapters, `lib/verbs` for verb implementations, `lib/loop`
for the engineering loop (`cckit loop`, Node 22 ES modules, no dependencies). Each
test sits beside the file it tests. `scripts/` keeps two forwarding stubs, `check.sh` and `web-install.sh` (#737, `scripts/PROMPTS.md`).

| Rule | Check |
| --- | --- |
| New code goes under a layer; `scripts/` and `scripts/lib/` only shrink | `lib/core/layout-fence.sh` against `lib/core/layout-fence.baseline` |
| Tests sit beside the code as `<name>-test.sh` | `lib/core/test.sh` discovers `*-test.sh` under `bin/`, `scripts/` and `lib/` |
| Only `lib/forge` may call `gh` or name the GitHub API | `lib/core/forge-fence.sh` |
| Every lib helper declares an `# errors:` header; the entry points are listed in `lib/core/errors-header.exempt` | `lib/core/errors-header-test.sh` |
| Every script parses and passes shellcheck at error severity | `lib/core/check.sh` steps 1 and 1b |
| An installed hook that differs from its template fails unless it carries `# cckit-hook-local: <reason>` | `lib/core/hook-drift-lint.sh` |
| A file `cckit init` copies into a project's flat `scripts/` finds its siblings in both layouts, through `kit_lib_path` (`lib/core/kit-cli.sh`, copied as `scripts/lib/kit-cli.sh`) | `lib/verbs/init-upgrade-test.sh`, `lib/forge/gh-project-test.sh` |

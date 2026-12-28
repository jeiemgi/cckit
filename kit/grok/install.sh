#!/usr/bin/env bash
# install.sh — write the Grok Build files a cckit project needs.
#
#   bash kit/grok/install.sh [<project>]
#
# Requirements, checked here: bash, jq, a cckit project config. `cckit` itself must
# be on PATH for the agent; this script does not install the CLI.
#
# Writes, and never overwrites a file the project already has:
#   AGENTS.md
#   .cursor/hooks.json
#   .cursor/hooks/guard-cckit.sh
#   .cursor/hooks/guard-raw-git-ops.sh
#   .grok/hooks/cckit-guard.json
#   .grok/hooks/guard-cckit.sh
#   .grok/hooks/guard-raw-git-ops.sh
#
# Desktop Grok Build reads .cursor/hooks.json. Grok CLI reads .grok/hooks/.
# Cursor-format entries in .cursor/hooks.json stay off on the CLI unless
# features.cursor_hook_entries is on, so the CLI hook is a separate file.
#
# A second run leaves those files as they are. An existing hook file that does
# not call guard-cckit.sh is kept, the hook to add is printed, and the script
# exits 1.
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
kit="$(cd "$here/../.." && pwd)"
target="${1:-$PWD}"
guard_src="$kit/kit/templates/hooks/guard-raw-git-ops.sh.tmpl"

die() { echo "grok install: $*" >&2; exit 1; }

command -v jq >/dev/null 2>&1 || die "jq is required"
[ -d "$target" ] || die "no such folder: $target"
target="$(cd "$target" && pwd)"

if [ ! -f "$target/cckit.config.json" ] && [ ! -f "$target/.claude/kit.config.json" ]; then
  die "no cckit config in $target — run cckit init first"
fi
[ -f "$guard_src" ] || die "missing guard template: $guard_src"

wrote=0
kept=0
blocked=0

copy_new() { # <src> <dest>
  local src="$1" dest="$2"
  if [ -e "$dest" ]; then
    echo "kept  $dest"
    kept=$((kept + 1))
    return 0
  fi
  mkdir -p "$(dirname "$dest")" || die "cannot create $(dirname "$dest")"
  cp "$src" "$dest" || die "cannot write $dest"
  echo "wrote $dest"
  wrote=$((wrote + 1))
}

keep_or_refuse() { # <path> <needle> <hint>
  local path="$1" needle="$2" hint="$3"
  if grep -q "$needle" "$path"; then
    echo "kept  $path"
    kept=$((kept + 1))
    return 0
  fi
  echo "kept  $path"
  echo "grok install: $path does not call guard-cckit.sh" >&2
  echo "$hint" >&2
  blocked=1
}

copy_new "$here/AGENTS.md" "$target/AGENTS.md"

mkdir -p "$target/.cursor/hooks" || die "cannot create $target/.cursor/hooks"
copy_new "$here/guard-cckit.sh" "$target/.cursor/hooks/guard-cckit.sh"
chmod +x "$target/.cursor/hooks/guard-cckit.sh"
copy_new "$guard_src" "$target/.cursor/hooks/guard-raw-git-ops.sh"
chmod +x "$target/.cursor/hooks/guard-raw-git-ops.sh"

mkdir -p "$target/.grok/hooks" || die "cannot create $target/.grok/hooks"
copy_new "$here/guard-cckit.sh" "$target/.grok/hooks/guard-cckit.sh"
chmod +x "$target/.grok/hooks/guard-cckit.sh"
copy_new "$guard_src" "$target/.grok/hooks/guard-raw-git-ops.sh"
chmod +x "$target/.grok/hooks/guard-raw-git-ops.sh"

hooks="$target/.cursor/hooks.json"
if [ -e "$hooks" ]; then
  keep_or_refuse "$hooks" 'guard-cckit.sh' \
    'Add this under hooks.beforeShellExecution: { "command": ".cursor/hooks/guard-cckit.sh", "failClosed": true }'
else
  copy_new "$here/hooks.json" "$hooks"
fi

cli_hooks="$target/.grok/hooks/cckit-guard.json"
if [ -e "$cli_hooks" ]; then
  keep_or_refuse "$cli_hooks" 'guard-cckit.sh' \
    'Point a PreToolUse command hook at guard-cckit.sh in that file.'
else
  copy_new "$here/cckit-guard.json" "$cli_hooks"
fi

echo "grok install: $wrote written, $kept kept"
echo "Open the project root in Grok Build. Desktop reads .cursor/hooks.json. The CLI reads .grok/hooks/ and needs the folder trusted."
[ "$blocked" -eq 0 ] || exit 1

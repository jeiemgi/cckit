#!/usr/bin/env bash
# hook-drift-lint.sh — fail the gate when an installed kit hook differs from its template (#702).
#
# WHY: `cckit init --upgrade` keeps a hook whose content matches no shipped template and lists it
# as Drifted. A project that never ran the upgrade, or that kept an old copy, ran hooks that missed
# later template fixes. The update notice was the only signal.
#
# WHAT: compare every installed hook under `.claude/hooks/` and `.codex/hooks/` with the template
# of the same name in the installed kit (`kit/templates/hooks/<name>.tmpl`). A byte-identical copy
# passes. A difference passes only when the installed file carries a marker line with a reason:
#   # cckit-hook-local: <reason>
# An unmarked difference fails and names `cckit init --upgrade --dry-run`, which prints the merge.
# A hook with no matching template is the project's own and is not compared. A missing hook is
# not this check's job. When no kit root resolves, the check skips and exits 0, so a CI run that
# has the script but not cckit stays green. `--kit-root` without templates still fails: the caller
# asked for that comparison.
#
#   scripts/hook-drift-lint.sh                 the gate
#   scripts/hook-drift-lint.sh --kit-root DIR  templates from DIR (tests, or a non-PATH install)
#
# This script ships to projects as scripts/hook-drift-lint.sh and lives in lib/core/ in the cckit
# repo. bash 3.2 compatible.
set -uo pipefail

_kit_self="$(cd "$(dirname "$0")" && pwd)"
case "$_kit_self" in
  */lib/core) ROOT="$(cd "$_kit_self/../.." && pwd)" ;;
  *) ROOT="$(cd "$_kit_self/.." && pwd)" ;;
esac
cd "$ROOT" || exit 1

KIT_ROOT_ARG=""
while [ $# -gt 0 ]; do
  case "$1" in
    --kit-root) KIT_ROOT_ARG="${2:-}"; shift 2 ;;
    --kit-root=*) KIT_ROOT_ARG="${1#--kit-root=}"; shift ;;
    *) echo "hook-drift-lint: unknown argument: $1" >&2; exit 2 ;;
  esac
done

FAIL=0
MARKER_RE='^[[:space:]]*#[[:space:]]*cckit-hook-local:[[:space:]]+[^[:space:]]'

_has_templates() {
  [ -n "${1:-}" ] && [ -d "$1/kit/templates/hooks" ]
}

# Resolve the kit whose templates this check compares against. First hit wins:
#   --kit-root, CLAUDE_PLUGIN_ROOT, KIT_ROOT, this tree when it is the cckit repo,
#   `cckit` on PATH (follow the symlink to bin/cckit), then installed plugin dirs.
_resolve_kit_root() {
  local cand src dir pj
  if [ -n "$KIT_ROOT_ARG" ]; then
    _has_templates "$KIT_ROOT_ARG" && { printf '%s\n' "$KIT_ROOT_ARG"; return 0; }
    return 1
  fi
  for cand in "${CLAUDE_PLUGIN_ROOT:-}" "${KIT_ROOT:-}"; do
    _has_templates "$cand" && { printf '%s\n' "$cand"; return 0; }
  done
  _has_templates "$ROOT" && [ -f "$ROOT/.claude-plugin/plugin.json" ] && { printf '%s\n' "$ROOT"; return 0; }
  src="$(command -v cckit 2>/dev/null || true)"
  if [ -n "$src" ]; then
    while [ -h "$src" ]; do
      dir="$(cd -P "$(dirname "$src")" && pwd)"
      src="$(readlink "$src")"
      case "$src" in /*) ;; *) src="$dir/$src" ;; esac
    done
    dir="$(cd -P "$(dirname "$src")" 2>/dev/null && pwd)"
    cand="$(cd "$dir/.." 2>/dev/null && pwd)"
    _has_templates "$cand" && { printf '%s\n' "$cand"; return 0; }
  fi
  for pj in "$HOME"/.claude/plugins/*/cckit*/.claude-plugin/plugin.json \
            "$HOME"/.claude/plugins/*/*/cckit*/.claude-plugin/plugin.json \
            "$HOME"/.claude/plugins/*/claude-kit*/.claude-plugin/plugin.json \
            "$HOME"/.claude/plugins/*/*/claude-kit*/.claude-plugin/plugin.json; do
    [ -f "$pj" ] || continue
    cand="$(cd "$(dirname "$pj")/.." && pwd)"
    _has_templates "$cand" && { printf '%s\n' "$cand"; return 0; }
  done
  return 1
}

_marked() {
  grep -qE "$MARKER_RE" "$1" 2>/dev/null
}

# Collect installed kit hooks: a .sh whose name matches a template.
HOOKS=""
for _dir in .claude/hooks .codex/hooks; do
  [ -d "$_dir" ] || continue
  for _f in "$_dir"/*.sh; do
    [ -f "$_f" ] || continue
    HOOKS="$HOOKS $_f"
  done
done

if [ -z "$HOOKS" ]; then
  echo "hook-drift-lint: no installed kit hooks — nothing to compare"
  exit 0
fi

KIT="$(_resolve_kit_root)" || {
  if [ -n "$KIT_ROOT_ARG" ]; then
    echo "x hook-drift-lint: kit templates not found — install cckit, or pass --kit-root"
    exit 1
  fi
  echo "hook-drift-lint: skipped — kit templates not found (install cckit or pass --kit-root to compare)"
  exit 0
}
TPL_DIR="$KIT/kit/templates/hooks"

compared=0
for inst in $HOOKS; do
  name="$(basename "$inst")"
  tpl="$TPL_DIR/${name}.tmpl"
  [ -f "$tpl" ] || continue
  compared=$((compared + 1))
  if cmp -s "$tpl" "$inst"; then
    echo "ok $inst matches ${name}.tmpl"
    continue
  fi
  if _marked "$inst"; then
    reason="$(grep -E "$MARKER_RE" "$inst" | head -n 1 | sed 's/^[[:space:]]*#[[:space:]]*cckit-hook-local:[[:space:]]*//')"
    echo "ok $inst differs from ${name}.tmpl (local: $reason)"
    continue
  fi
  echo "x $inst differs from ${name}.tmpl"
  echo "  preview the merge: cckit init --upgrade --dry-run"
  echo "  or keep the local copy and add a line: # cckit-hook-local: <reason>"
  FAIL=1
done

if [ "$compared" -eq 0 ]; then
  echo "hook-drift-lint: no installed kit hooks — nothing to compare"
  exit 0
fi

[ "$FAIL" -eq 0 ] && echo "hook-drift-lint: all installed kit hooks match their templates or carry a local marker"
exit "$FAIL"

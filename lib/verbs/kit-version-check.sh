#!/usr/bin/env bash
# claude-kit — CLI-style update check. Compares a kit-initialized project's recorded kitVersion
# against the installed plugin version, and prints a one-line notice when the project is behind.
# Safe no-op when it can't determine either side. Used by the SessionStart hook and /kit-update.
#
# Usage: kit-version-check.sh [--target DIR] [--plugin-root DIR] [--quiet]
# This script ships to projects as scripts/kit-version-check.sh, beside scripts/lib/; in the cckit repo it lives in
# lib/verbs/, beside lib/core/ and lib/forge/ (#602). kit_lib_path (kit-cli.sh) finds a helper in
# either layout; kit-cli.sh itself sits in scripts/lib/ or lib/core/ (#737).
_kit_dir="$(cd "$(dirname "$0")" && pwd)"
case "$_kit_dir" in */lib/verbs) _kit_dir="$(cd "$_kit_dir/.." && pwd)" ;; esac   # scripts/ or lib/
for _kit_cli in "$_kit_dir/lib/kit-cli.sh" "$_kit_dir/core/kit-cli.sh"; do
  # shellcheck source=/dev/null
  [ -f "$_kit_cli" ] && { . "$_kit_cli"; break; }
done
command -v kit_lib_path >/dev/null 2>&1 || { echo "x kit-cli.sh not found beside $0" >&2; exit 1; }
set -uo pipefail

TARGET="$PWD"; PLUGIN_ROOT="${CLAUDE_PLUGIN_ROOT:-}"; QUIET=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --target) TARGET="$2"; shift 2 ;;
    --plugin-root) PLUGIN_ROOT="$2"; shift 2 ;;
    --quiet) QUIET=1; shift ;;
    *) shift ;;
  esac
done

command -v jq >/dev/null 2>&1 || exit 0
# Resolve the target project's config via the ONE shared resolver (config-path.sh, #69).
# shellcheck source=/dev/null
. "$(kit_lib_path config-path.sh)"
cfg="$(kit_config_find "$TARGET" 2>/dev/null || true)"
[[ -n "$cfg" && -f "$cfg" ]] || exit 0

# Locate the installed cckit's plugin.json. Order (first hit wins):
#   1. explicit --plugin-root / CLAUDE_PLUGIN_ROOT
#   2. THIS script's own install root — kit-version-check.sh ships at <install>/scripts/, so
#      <install>/.claude-plugin/plugin.json is the version of the cckit that is actually running.
#      This is the reliable self-resolution for a Homebrew/symlink/`cckit update` install, which the
#      plugin-dir glob below never matched (it only looked for claude-kit* under ~/.claude/plugins).
#   3. best-effort glob over installed plugins — cckit* first, then legacy claude-kit*.
pj=""
[[ -n "$PLUGIN_ROOT" && -f "$PLUGIN_ROOT/.claude-plugin/plugin.json" ]] && pj="$PLUGIN_ROOT/.claude-plugin/plugin.json"
if [[ -z "$pj" ]]; then
  _self_dir="$(cd -- "$(dirname -- "$0")" >/dev/null 2>&1 && pwd)"
  for _pj in "$_self_dir/../.claude-plugin/plugin.json" "$_self_dir/../../.claude-plugin/plugin.json"; do
    [[ -n "$_self_dir" && -f "$_pj" ]] && { pj="$_pj"; break; }
  done
fi
if [[ -z "$pj" ]]; then
  pj="$(ls -t "$HOME"/.claude/plugins/*/cckit*/.claude-plugin/plugin.json \
            "$HOME"/.claude/plugins/*/*/cckit*/.claude-plugin/plugin.json \
            "$HOME"/.claude/plugins/*/claude-kit*/.claude-plugin/plugin.json \
            "$HOME"/.claude/plugins/*/*/claude-kit*/.claude-plugin/plugin.json \
            "$HOME"/.claude/plugins/*/*/claude-kit*/*/.claude-plugin/plugin.json \
            "$HOME"/.claude/plugins/*/*/*/claude-kit*/.claude-plugin/plugin.json 2>/dev/null | sed -n 1p || true)"
fi
[[ -n "$pj" && -f "$pj" ]] || exit 0

have="$(jq -r '.kitVersion // "0.0.0"' "$cfg" 2>/dev/null || echo 0.0.0)"
latest="$(jq -r '.version // "0.0.0"' "$pj" 2>/dev/null || echo 0.0.0)"

# Branded one-line status — ALWAYS shown (the banner is never silenced unless --quiet).
# Renders the seed-head sigil when the brand lib is present; plain text otherwise.
SIGIL="$TARGET/.claude/lib/kit-sigil.sh"
banner() {  # banner <skill-slot> <note>
  [[ $QUIET -eq 1 ]] && return 0
  if [[ -f "$SIGIL" ]]; then
    # shellcheck source=/dev/null
    source "$SIGIL"; kit_sigil "$1" "$2"
  else
    echo "claude-kit${1:+ · $1}${2:+ · $2}"
  fi
}

# Up to date — still announce it (no longer a silent no-op).
if [[ "$have" == "$latest" ]]; then
  banner "v$latest" "al día · up to date"
  exit 0
fi

# Is `latest` strictly newer than `have`? We can't lean on `sort -V` for the whole string:
# neither GNU nor BSD `sort -V` implements SemVer pre-release precedence (both rank
# `0.7.0-beta.1` ABOVE `0.7.0`, which is wrong — a pre-release must be LOWER than its release).
# So we split each version into a numeric CORE (x.y.z) and an optional PRE (after the first `-`),
# and compare per SemVer §11:
#   1. cores differ        → the higher core wins (sort -V is reliable on pure numeric cores)
#   2. cores equal:
#        stable  vs pre    → stable is newer (a release outranks any pre-release of same core)
#        pre     vs pre    → compare the pre identifiers (sort -V, e.g. beta.1 < beta.2)
# POSIX-ish: only bash parameter expansion + a tiny `sort -V` on suffix-free strings.
ver_is_newer() {  # ver_is_newer HAVE LATEST → exit 0 if LATEST strictly newer than HAVE
  local h="$1" l="$2"
  [[ "$h" == "$l" ]] && return 1
  local hcore="${h%%-*}" lcore="${l%%-*}" hpre="" lpre="" top
  [[ "$h" == *-* ]] && hpre="${h#*-}"
  [[ "$l" == *-* ]] && lpre="${l#*-}"
  if [[ "$hcore" != "$lcore" ]]; then
    top="$(printf '%s\n%s\n' "$hcore" "$lcore" | sort -V | tail -1)"
    [[ "$top" == "$lcore" ]]; return
  fi
  # cores equal — decide on the pre-release component
  [[ -z "$lpre" && -n "$hpre" ]] && return 0   # latest = release, have = pre  → newer
  [[ -n "$lpre" && -z "$hpre" ]] && return 1   # latest = pre,     have = release → not newer
  # both pre-release on the same core
  top="$(printf '%s\n%s\n' "$hpre" "$lpre" | sort -V | tail -1)"
  [[ "$top" == "$lpre" && "$hpre" != "$lpre" ]]
}

if ver_is_newer "$have" "$latest"; then
  # Both entry points are named: `cckit init --upgrade` is what a terminal user or any agent runs;
  # /kit-update is the Claude Code command that wraps it (#448).
  banner "update available" "$have -> $latest · run: cckit init --upgrade (in Claude Code: /kit-update) · preview with --dry-run · your edits are kept"
  # `cckit update` (not the SessionStart hook) also lists what the upgrade would retire (#737). It
  # only reports: yes 0, no terminal, so nothing changes here.
  _ur_root="$(cd "$(dirname "$pj")/.." 2>/dev/null && pwd)"
  if [[ "${CCKIT_VERB:-}" == "update" && $QUIET -eq 0 && -f "$_ur_root/lib/core/upgrade-retired.sh" ]]; then
    # shellcheck source=/dev/null
    . "$_ur_root/lib/core/upgrade-retired.sh"
    _ur_mf="$TARGET/.claude/kit.manifest.json"; [[ -f "$_ur_mf" ]] || _ur_mf="$TARGET/.cckit/kit.manifest.json"
    upgrade_retired_scan "$TARGET" "$_ur_root" "$_ur_mf" | awk -F'\t' '
      NR == 1 { print "  cckit init --upgrade would retire (each asks first; --yes applies):" }
      { printf "    - %s  (%s: %s) -> %s%s\n", $4, $3, $6, $5, ($1 == "edited" ? "  · edited by the project: kept unless you pick it" : "") }'
  fi
  exit 10  # signal: behind
fi

# have is NEWER than the installed plugin — local dev ahead of the release.
banner "v$have" "ahead of plugin $latest"
exit 0

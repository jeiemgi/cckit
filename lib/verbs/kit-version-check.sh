#!/usr/bin/env bash
# claude-kit — CLI-style update check. Compares a kit-initialized project's recorded kitVersion
# against the installed plugin version, and prints a one-line notice when the project is behind.
# Safe no-op when it can't determine either side. Used by the SessionStart hook and /kit-update.
#
# Usage: kit-version-check.sh [--target DIR] [--plugin-root DIR] [--quiet]
#
# Two comparisons, in this order (#674):
#   1. the INSTALL against the latest released tag of cckit — a stale install used to pass as
#      "up to date" whenever the project was scaffolded by that same stale install. When the install
#      is behind, the notice names the update command for its install route and exits 11; the
#      project comparison is skipped, since its answer would be against an old install.
#   2. the PROJECT (kitVersion) against the install (exit 10 when behind, 0 otherwise).
# The tag lookup is best-effort: one `git ls-remote` per CCKIT_RELEASE_CHECK_THROTTLE seconds
# (default 4h, cached under $XDG_CACHE_HOME/cckit), skipped silently offline or when
# CCKIT_RELEASE_CHECK=0. CCKIT_LATEST_VERSION=<x.y.z> bypasses the lookup (tests, air-gapped CI).
# This script ships to projects as scripts/kit-version-check.sh, beside scripts/lib/; in the cckit repo it lives in
# lib/verbs/, beside lib/core/ and lib/forge/ (#602). _kit_lib finds a helper in either layout.
_kit_dir="$(cd "$(dirname "$0")" && pwd)"
case "$_kit_dir" in */lib/verbs) _kit_dir="$(cd "$_kit_dir/.." && pwd)" ;; esac   # scripts/ or lib/
_kit_lib() {
  local c
  for c in "$_kit_dir/lib/$1" "$_kit_dir/core/$1" "$_kit_dir/forge/$1" "$_kit_dir/verbs/$1"; do
    [ -f "$c" ] && { printf '%s\n' "$c"; return 0; }
  done
  printf '%s\n' "$_kit_dir/lib/$1"
}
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
. "$(_kit_lib config-path.sh)"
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

install_root="$(cd -- "$(dirname -- "$pj")/.." >/dev/null 2>&1 && pwd)"

# ── 1. the install against the latest release (#674) ──────────────────────────────────────────
# release_latest — prints the highest stable `vX.Y.Z` tag of the cckit repository, or nothing.
# Cached: the tag list is read at most once per CCKIT_RELEASE_CHECK_THROTTLE seconds, so the
# SessionStart hook that runs this script costs no network on most sessions (the same shape as
# kit-self-update.sh's pull throttle). A failed lookup writes nothing and prints nothing.
release_latest() {
  [[ "${CCKIT_RELEASE_CHECK:-1}" == "0" ]] && return 0
  [[ -n "${CCKIT_LATEST_VERSION:-}" ]] && { printf '%s\n' "$CCKIT_LATEST_VERSION"; return 0; }
  command -v git >/dev/null 2>&1 || return 0
  local repo="${CCKIT_RELEASE_REPO:-https://github.com/jeiemgi/cckit}"
  local throttle="${CCKIT_RELEASE_CHECK_THROTTLE:-14400}"
  local dir="${XDG_CACHE_HOME:-$HOME/.cache}/cckit" cache now last v
  cache="$dir/latest-release"
  if [[ -f "$cache" ]]; then
    now=$(date +%s)
    last=$(stat -c %Y "$cache" 2>/dev/null || stat -f %m "$cache" 2>/dev/null || echo 0)
    if (( now - last < throttle )); then
      v="$(head -1 "$cache" 2>/dev/null)"
      [[ -n "$v" ]] && { printf '%s\n' "$v"; return 0; }
    fi
  fi
  # Short timeouts: a dead network must not hang a hook. Stable tags only — a pre-release is
  # never what "update your install" points at.
  v="$(GIT_HTTP_LOW_SPEED_LIMIT=1000 GIT_HTTP_LOW_SPEED_TIME=5 GIT_TERMINAL_PROMPT=0 \
       git ls-remote --tags --refs "$repo" 'v*' 2>/dev/null \
       | sed -n 's|.*refs/tags/v\([0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)$|\1|p' \
       | sort -V | tail -1)"
  [[ -n "$v" ]] || return 0
  mkdir -p "$dir" 2>/dev/null && printf '%s\n' "$v" > "$cache" 2>/dev/null
  printf '%s\n' "$v"
}

# install_update_cmd <install-root> — the command that moves THIS install forward, by route
# (docs-site/src/content/docs/install-matrix.mdx § Install routes). The route is read off the
# install root's path and shape; the one-liner and a source clone are both a git checkout.
install_update_cmd() {
  local root="$1"
  case "$root" in
    "$HOME"/.claude/plugins/*)
      echo "in Claude Code: /plugin marketplace update <marketplace>, then /plugin update cckit@<marketplace>"; return ;;
    */Cellar/*|*/homebrew/*|*/Homebrew/*|*/libexec*)
      echo "brew upgrade cckit"; return ;;
    */node_modules/*)
      echo "npm install -g @jeiemgi/cckit@latest"; return ;;
  esac
  if git -C "$root" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    echo "git -C $root pull --ff-only"; return
  fi
  echo "reinstall cckit (https://cckit.dev/install-matrix/)"
}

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

release="$(release_latest)"
if [[ -n "$release" ]] && ver_is_newer "$latest" "$release"; then
  # The install is behind the latest release. Comparing the project against this install would
  # answer "up to date" for a project the install scaffolded — the misreport #674 is about — so the
  # project line is not printed; the next run after the update prints it.
  banner "install behind" "$latest -> $release · update it: $(install_update_cmd "$install_root") · then run cckit update again"
  exit 11  # signal: the install itself is behind
fi

# Up to date — still announce it (no longer a silent no-op).
if [[ "$have" == "$latest" ]]; then
  banner "v$latest" "al día · up to date"
  exit 0
fi

if ver_is_newer "$have" "$latest"; then
  # Both entry points are named: `cckit init --upgrade` is what a terminal user or any agent runs;
  # /kit-update is the Claude Code command that wraps it (#448).
  banner "update available" "$have -> $latest · run: cckit init --upgrade (in Claude Code: /kit-update) · preview with --dry-run · your edits are kept"
  exit 10  # signal: behind
fi

# have is NEWER than the installed plugin — local dev ahead of the release.
banner "v$have" "ahead of plugin $latest"
exit 0

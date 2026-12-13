#!/usr/bin/env bash
# shellcheck shell=bash
# kit-version-check-test.sh — covers `cckit update` self-version resolution (#124). The check must
# resolve the RUNNING install's plugin.json from the script's own dir (it ships at <install>/scripts/)
# — not only via a ~/.claude/plugins glob that matched claude-kit* and never a cckit install, so
# `cckit update` silently no-op'd. Hermetic: a throwaway target config; CLAUDE_PLUGIN_ROOT unset so
# only the self-resolution can find the version. Run:  bash lib/verbs/kit-version-check-test.sh
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRIPT="$ROOT/lib/verbs/kit-version-check.sh"
fail=0
t() { if [ "$2" = "$3" ]; then echo "ok: $1"; else echo "FAIL: $1 -> got '[$2]' want '[$3]'"; fail=1; fi; }
command -v jq >/dev/null 2>&1 || { echo "kit-version-check-test: jq required — skipping"; exit 0; }

INSTALLED="$(jq -r '.version // "0.0.0"' "$ROOT/.claude-plugin/plugin.json" 2>/dev/null || echo 0.0.0)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# A project recorded BEHIND the installed cckit → the check must self-resolve the install version and
# signal "behind" (exit 10), instead of exiting 0 because a plugin-dir glob found nothing.
printf '{"kitVersion":"0.0.1"}' > "$tmp/cckit.config.json"
out="$(env -u CLAUDE_PLUGIN_ROOT bash "$SCRIPT" --target "$tmp" 2>&1)"; rc=$?
t "behind project → exit 10 (self-resolved, not a silent no-op)" "$rc" "10"
case "$out" in *"$INSTALLED"*) echo "ok: notice names the resolved install version ($INSTALLED)" ;; *) echo "FAIL: notice lacks install version: $out"; fail=1 ;; esac
# #448: the notice names the command a terminal user or a non-Claude agent runs, beside the slash
# command — `/kit-update` alone exists only inside Claude Code.
case "$out" in *"cckit init --upgrade"*) echo "ok: notice names cckit init --upgrade" ;; *) echo "FAIL: notice lacks 'cckit init --upgrade': $out"; fail=1 ;; esac
case "$out" in *"/kit-update"*) echo "ok: notice still names /kit-update" ;; *) echo "FAIL: notice lacks '/kit-update': $out"; fail=1 ;; esac

# A project recorded AT the installed version → up to date (exit 0), still self-resolved.
printf '{"kitVersion":"%s"}' "$INSTALLED" > "$tmp/cckit.config.json"
env -u CLAUDE_PLUGIN_ROOT bash "$SCRIPT" --target "$tmp" >/dev/null 2>&1
t "at-version project → exit 0 (up to date)" "$?" "0"

# No config at the target → safe no-op (exit 0), never an error.
rm -f "$tmp/cckit.config.json"
env -u CLAUDE_PLUGIN_ROOT bash "$SCRIPT" --target "$tmp" >/dev/null 2>&1
t "no config → safe no-op (exit 0)" "$?" "0"


# ── #674: the INSTALL against the latest release ──────────────────────────────────────────────
# A stale install scaffolds a project at its own version, so the project comparison alone answered
# "up to date" for both. Every case below pins the lookup with CCKIT_LATEST_VERSION or a dead
# CCKIT_RELEASE_REPO, and a throwaway XDG_CACHE_HOME so no real cache is read or written.
export XDG_CACHE_HOME="$tmp/cache"
printf '{"kitVersion":"%s"}' "$INSTALLED" > "$tmp/cckit.config.json"

# The project is at the install's version, the install is behind the release → exit 11, the
# notice names both versions and the update command for a git checkout (this repo).
out="$(env -u CLAUDE_PLUGIN_ROOT CCKIT_LATEST_VERSION=99.0.0 bash "$SCRIPT" --target "$tmp" 2>&1)"; rc=$?
t "install behind → exit 11" "$rc" "11"
case "$out" in *"install behind"*"$INSTALLED -> 99.0.0"*) echo "ok: notice names installed -> release" ;; *) echo "FAIL: notice: $out"; fail=1 ;; esac
case "$out" in *"git -C $ROOT pull --ff-only"*) echo "ok: git-checkout route names git pull on the install root" ;; *) echo "FAIL: route command missing: $out"; fail=1 ;; esac
case "$out" in *"up to date"*) echo "FAIL: stale install still reported up to date: $out"; fail=1 ;; *) echo "ok: no 'up to date' while the install is behind" ;; esac

# A behind project under a behind install: the install line wins (exit 11, not 10).
printf '{"kitVersion":"0.0.1"}' > "$tmp/cckit.config.json"
env -u CLAUDE_PLUGIN_ROOT CCKIT_LATEST_VERSION=99.0.0 bash "$SCRIPT" --target "$tmp" >/dev/null 2>&1
t "behind project + behind install → exit 11 (install first)" "$?" "11"
printf '{"kitVersion":"%s"}' "$INSTALLED" > "$tmp/cckit.config.json"

# The release equals the install → today's behaviour: up to date, exit 0.
env -u CLAUDE_PLUGIN_ROOT CCKIT_LATEST_VERSION="$INSTALLED" bash "$SCRIPT" --target "$tmp" >/dev/null 2>&1
t "install at the release → exit 0" "$?" "0"

# A pre-release install ahead of the stable release is not "behind" (1.0.0-beta.1 vs 0.9.0).
env -u CLAUDE_PLUGIN_ROOT CCKIT_LATEST_VERSION=0.0.1 bash "$SCRIPT" --target "$tmp" >/dev/null 2>&1
t "release older than the install → exit 0" "$?" "0"

# The lookup fails (dead repo, cold cache) → silently skipped, exit 0, nothing cached.
rm -rf "$tmp/cache"
out="$(env -u CLAUDE_PLUGIN_ROOT CCKIT_RELEASE_REPO="$tmp/no-such-repo" bash "$SCRIPT" --target "$tmp" 2>&1)"; rc=$?
t "lookup fails → exit 0 (skipped)" "$rc" "0"
case "$out" in *"install behind"*) echo "FAIL: install line printed with no release: $out"; fail=1 ;; *) echo "ok: no install line without a release" ;; esac
t "lookup fails → nothing cached" "$(ls "$tmp/cache/cckit" 2>/dev/null | wc -l | tr -d ' ')" "0"

# The lookup reads a local bare repo's tags, takes the highest STABLE one, and caches it.
bare="$tmp/release.git"; src="$tmp/release-src"
git init -q "$src" && git -C "$src" -c user.email=t@example.invalid -c user.name=t -c commit.gpgsign=false commit -q --allow-empty -m r
for tag in v0.1.0 v12.0.0 v12.1.0-beta.1 v9.9.9; do git -C "$src" -c tag.gpgsign=false tag "$tag"; done
git clone -q --bare "$src" "$bare"
rm -rf "$tmp/cache"
out="$(env -u CLAUDE_PLUGIN_ROOT CCKIT_RELEASE_REPO="$bare" bash "$SCRIPT" --target "$tmp" 2>&1)"; rc=$?
t "tag lookup → exit 11 (12.0.0 is newer than $INSTALLED)" "$rc" "11"
case "$out" in *"-> 12.0.0"*) echo "ok: highest stable tag wins (12.1.0-beta.1 is skipped)" ;; *) echo "FAIL: wrong release picked: $out"; fail=1 ;; esac
t "tag lookup → cached" "$(cat "$tmp/cache/cckit/latest-release" 2>/dev/null)" "12.0.0"
# Warm cache: the repo is now unreachable and the answer still comes from the cache.
env -u CLAUDE_PLUGIN_ROOT CCKIT_RELEASE_REPO="$tmp/no-such-repo" bash "$SCRIPT" --target "$tmp" >/dev/null 2>&1
t "warm cache → exit 11 without the repo" "$?" "11"
# Expired cache (throttle 0) with the repo gone → the stale cache is not trusted; skipped.
env -u CLAUDE_PLUGIN_ROOT CCKIT_RELEASE_REPO="$tmp/no-such-repo" CCKIT_RELEASE_CHECK_THROTTLE=0 bash "$SCRIPT" --target "$tmp" >/dev/null 2>&1
t "expired cache + dead repo → exit 0" "$?" "0"

# CCKIT_RELEASE_CHECK=0 turns the install check off, override or not.
env -u CLAUDE_PLUGIN_ROOT CCKIT_RELEASE_CHECK=0 CCKIT_LATEST_VERSION=99.0.0 bash "$SCRIPT" --target "$tmp" >/dev/null 2>&1
t "CCKIT_RELEASE_CHECK=0 → exit 0" "$?" "0"

# The update command follows the install route, read off the install root's path.
route() {  # route <install-root> → the "update it: …" fragment
  mkdir -p "$1/.claude-plugin"; printf '{"version":"0.1.0"}' > "$1/.claude-plugin/plugin.json"
  env -u CLAUDE_PLUGIN_ROOT CCKIT_LATEST_VERSION=99.0.0 bash "$SCRIPT" --target "$tmp" --plugin-root "$1" 2>&1 | sed -n 's/.*update it: \(.*\) · then run.*/\1/p'
}
t "route: npm"      "$(route "$tmp/r/lib/node_modules/@jeiemgi/cckit")" "npm install -g @jeiemgi/cckit@latest"
t "route: homebrew" "$(route "$tmp/r/Cellar/cckit/0.1.0/libexec")"      "brew upgrade cckit"
t "route: plugin"   "$(HOME="$tmp/h" route "$tmp/h/.claude/plugins/m/cckit")" "in Claude Code: /plugin marketplace update <marketplace>, then /plugin update cckit@<marketplace>"
t "route: unknown"  "$(route "$tmp/r/plain")" "reinstall cckit (https://cckit.dev/install-matrix/)"
git init -q "$tmp/r/clone"
t "route: git checkout" "$(route "$tmp/r/clone")" "git -C $tmp/r/clone pull --ff-only"

[ "$fail" -eq 0 ] && echo "ALL OK (kit-version-check)" || echo "kit-version-check: FAILURES"
exit "$fail"

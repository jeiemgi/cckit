#!/usr/bin/env bash
# shellcheck shell=bash
# kit-gc-closed-test.sh — a PR closed without merge leaves no worktree, local branch or remote
# branch after `cckit gc --yes` (#701). Unpushed commits are listed and kept. `cckit close` on
# that issue offers the same cleanup and deletes nothing.
# Hermetic: throwaway repo, bare origin, forge shim. Run: bash lib/verbs/kit-gc-closed-test.sh
# errors: strict — a test runner: rc 1 on any failed assertion
set -u
LIB="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$LIB/../.." && pwd)"
CCKIT="$ROOT/bin/cckit"
# shellcheck source=/dev/null
. "$LIB/../core/test-env.sh" && test_env_seal
fail=0
t()   { if [ "$2" = "$3" ]; then echo "ok: $1"; else echo "FAIL: $1 -> got '[$2]' want '[$3]'"; fail=1; fi; }
has() { case "$2" in *"$3"*) echo "ok: $1" ;; *) echo "FAIL: $1 -> '[$2]' lacks '[$3]'"; fail=1 ;; esac; }
command -v git >/dev/null 2>&1 || { echo "kit-gc-closed-test: git required" >&2; exit 1; }
command -v jq >/dev/null 2>&1 || { echo "kit-gc-closed-test: jq required" >&2; exit 1; }

tmp="$(cd "$(mktemp -d)" && pwd -P)"; trap 'rm -rf "$tmp"' EXIT
export GH_LOG="$tmp/gh.log" GH_CLOSED="70 71"
: > "$GH_LOG"
# shellcheck source=/dev/null
. "$LIB/../forge/test-forge-shim.sh"; forge_shim_install "$tmp/bin"
export GH_TOKEN=test-token CCKIT_FORGE=github GH_FIXTURE="$tmp/fixture.sh"
export PATH="$tmp/bin:$PATH"

git init -q --bare "$tmp/remote.git"
git clone -q "$tmp/remote.git" "$tmp/work" 2>/dev/null
cd "$tmp/work" || exit 1
git config user.email t@t; git config user.name t
cat > cckit.config.json <<'JSON'
{"kitVersion":"0.0.0","project":{"name":"x","slug":"x","owner":"o","language":"en"},"profile":"p",
 "github":{"repo":"o/r","owner":"o","baseBranch":"develop","projectsV2":false}}
JSON
echo "base" > base.txt
git add -A; git commit -q -m init; git branch -M develop; git push -q origin develop

# Closed-unmerged PR: worktree + local branch + remote branch, issue closed, commits pushed.
git worktree add -q "$tmp/wt70" -b fix/70-gone >/dev/null 2>&1
echo "abandoned" > "$tmp/wt70/gone.txt"
git -C "$tmp/wt70" add gone.txt; git -C "$tmp/wt70" commit -q -m "fix: abandoned"
git -C "$tmp/wt70" push -q -u origin fix/70-gone

# Closed-unmerged PR with one commit the remote does not have.
git worktree add -q "$tmp/wt71" -b fix/71-ahead >/dev/null 2>&1
echo "pushed" > "$tmp/wt71/ahead.txt"
git -C "$tmp/wt71" add ahead.txt; git -C "$tmp/wt71" commit -q -m "fix: pushed"
git -C "$tmp/wt71" push -q -u origin fix/71-ahead
echo "only local" > "$tmp/wt71/local.txt"
git -C "$tmp/wt71" add local.txt; git -C "$tmp/wt71" commit -q -m "fix: unpushed"

cat > "$GH_FIXTURE" <<'SH'
case "$method $ep" in
  "GET repos/o/r/pulls")
    out='[{"number":70,"head":{"ref":"fix/70-gone"},"state":"closed","merged_at":null},
          {"number":71,"head":{"ref":"fix/71-ahead"},"state":"closed","merged_at":null}]' ;;
  "GET repos/o/r/issues/"*"/timeline") out='[]' ;;
  "GET repos/o/r/issues/"*"/parent") code=404; out='{"message":"Not Found"}' ;;
esac
SH

# ── gc lists the closed-unmerged rows ──────────────────────────────────────────────────────────
out="$("$CCKIT" gc 2>/dev/null)"
has "gc lists the closed-unmerged branch" "$out" "fix/70-gone -> CLOSED"
has "gc lists the closed-unmerged worktree" "$out" "fix/70-gone] -> CLOSED"
has "gc lists the unpushed closed-unmerged branch" "$out" "fix/71-ahead -> CLOSED"

plan="$("$CCKIT" cleanup 2>&1)"
has "cleanup plan names the closed-unmerged branch" "$plan" "fix/70-gone"
has "cleanup plan has a CLOSED block" "$plan" "CLOSED branches"

# ── close offers the same cleanup and deletes nothing ──────────────────────────────────────────
close_out="$("$CCKIT" close 70 "Abandoned; the pull request was closed without merge." --reason not-planned 2>&1)"
has "close offers gc cleanup" "$close_out" "cckit gc --yes"
has "close names the leftover branch" "$close_out" "fix/70-gone"
t "close left the worktree" "$( [ -d "$tmp/wt70" ] && echo yes || echo no )" "yes"
t "close left the local branch" "$(git branch --list fix/70-gone | wc -l | tr -d ' ')" "1"
t "close left the remote branch" "$(git ls-remote --heads origin fix/70-gone | wc -l | tr -d ' ')" "1"

# ── gc --yes removes the level closed-unmerged row and keeps unpushed work ─────────────────────
gc_out="$("$CCKIT" gc --yes 2>&1)"
t "gc --yes removed the worktree" "$( [ -d "$tmp/wt70" ] && echo yes || echo no )" "no"
t "gc --yes deleted the local branch" "$(git branch --list fix/70-gone | wc -l | tr -d ' ')" "0"
t "gc --yes deleted the remote branch" "$(git ls-remote --heads origin fix/70-gone | wc -l | tr -d ' ')" "0"
t "gc --yes kept the unpushed local branch" "$(git branch --list fix/71-ahead | wc -l | tr -d ' ')" "1"
t "gc --yes kept the unpushed worktree" "$( [ -d "$tmp/wt71" ] && echo yes || echo no )" "yes"
t "gc --yes kept the unpushed remote branch" "$(git ls-remote --heads origin fix/71-ahead | wc -l | tr -d ' ')" "1"
has "gc --yes listed the unpushed skip" "$gc_out" "unpushed"

[ "$fail" -eq 0 ] && echo "ALL OK (kit-gc-closed)" || echo "kit-gc-closed: FAILURES"
exit "$fail"

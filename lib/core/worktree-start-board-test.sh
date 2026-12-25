#!/usr/bin/env bash
# worktree-start-board-test.sh — #813: once the worktree exists, a board or GraphQL
# failure cannot make `cckit start` exit non-zero.
#
# The bug: bin/cckit runs under `set -e`. After the worktree was created, the rest-mode
# board check (`cckit_board_skipped`) returned 1 when the board was not skipped, and
# start exited 1 with the worktree already on disk. A GraphQL lookup in the board
# block had the same effect.
#
# The bar: the forge answers REST and fails GraphQL; `cckit start` exits 0; the
# worktree is present; one notice on stderr. A missing issue still exits 1.
#
# Hermetic: throwaway repo, forge shim, stubbed zoxide. Run:
#   bash lib/core/worktree-start-board-test.sh
# errors: strict — a test runner: rc 1 on any failed assertion
set -u
LIB="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$LIB/../.." && pwd)"
# shellcheck source=/dev/null
. "$LIB/test-env.sh" && test_env_seal
command -v jq >/dev/null 2>&1 || { echo "worktree-start-board-test: jq required" >&2; exit 1; }

fail=0
t()   { if [ "$2" = "$3" ]; then echo "ok: $1"; else echo "FAIL: $1 -> got '[$2]' want '[$3]'"; fail=1; fi; }
has() { case "$2" in *"$3"*) echo "ok: $1" ;; *) echo "FAIL: $1 -> missing '$3' in [$2]"; fail=1 ;; esac; }

tmp="$(cd "$(mktemp -d 2>/dev/null || mktemp -d -t wstb)" && pwd -P)"
trap 'rm -rf "$tmp"' EXIT

# shellcheck source=/dev/null
. "$LIB/../forge/test-forge-shim.sh"; forge_shim_install "$tmp/bin"
export GH_TITLE="Board start" GH_LABELS='[{"name":"kind:fix"}]'
export GH_TOKEN=test-token CCKIT_FORGE=github
printf '#!/bin/sh\nexit 0\n' > "$tmp/bin/zoxide"
chmod +x "$tmp/bin/zoxide"
PATH="$tmp/bin:$PATH"; export PATH
export GH_LOG="$tmp/gh.calls"; : > "$GH_LOG"

git init -q --bare "$tmp/origin.git"
git init -q "$tmp/repo"
(
  cd "$tmp/repo" || exit 1
  git config user.email t@example.invalid; git config user.name t; git config commit.gpgsign false
  git checkout -q -b main
  printf '{ "kitVersion":"9.9.9", "project":{"name":"fx","slug":"fx"},\n  "github":{"repo":"octo/fx","owner":"octo","baseBranch":"main","projectsV2":true,"projectNumber":3} }\n' > cckit.config.json
  git add cckit.config.json && git commit -q -m init
  git remote add origin "$tmp/origin.git" && git push -q origin main
) || { echo "FAIL: fixture repo setup"; exit 1; }
REPO="$tmp/repo"

export KIT_WT_INSTALL=0 KIT_SESSION_PID="$$"

# REST answers; GraphQL does not. CCKIT_GRAPHQL=0 is the same switch a cloud session
# sets with CLAUDE_CODE_REMOTE=true.
export CCKIT_GRAPHQL=0 GH_FAIL_EP=graphql

out="$( cd "$REPO" && "$ROOT/bin/cckit" start 7 2>"$tmp/err" )"; rc=$?
t "REST ok, GraphQL fails: cckit start exits 0" "$rc" "0"
wt="$REPO/.claude/worktrees/fix+7-board-start"
t "REST ok, GraphQL fails: prints path|branch|issue" \
  "$(printf '%s\n' "$out" | tail -1)" \
  "$wt|fix/7-board-start|7"
t "REST ok, GraphQL fails: the worktree exists" "$([ -d "$wt" ] && echo yes || echo no)" "yes"
t "REST ok, GraphQL fails: the branch exists" \
  "$(git -C "$REPO" show-ref --verify --quiet refs/heads/fix/7-board-start && echo yes || echo no)" "yes"
has "REST ok, GraphQL fails: one notice on stderr" "$(cat "$tmp/err")" "board step skipped"
t "REST ok, GraphQL fails: the notice is one line" \
  "$(grep -c 'board step skipped' "$tmp/err")" "1"
t "REST ok, GraphQL fails: the issue was read over REST" \
  "$(grep -c 'GET repos/octo/fx/issues/7' "$GH_LOG")" "1"

# A failure before the worktree exists still exits non-zero.
: > "$GH_LOG"
export GH_FAIL_EP='repos/octo/fx/issues/99'
err="$( cd "$REPO" && "$ROOT/bin/cckit" start 99 2>&1 >/dev/null )"; rc=$?
t "missing issue: cckit start exits 1" "$rc" "1"
has "missing issue: names the miss" "$err" "issue not found"
t "missing issue: no worktree" \
  "$([ -d "$REPO/.claude/worktrees/fix+99-board-start" ] && echo yes || echo no)" "no"

[ "$fail" -eq 0 ] && echo "ALL OK (worktree-start-board)" || echo "worktree-start-board: FAILURES"
exit "$fail"

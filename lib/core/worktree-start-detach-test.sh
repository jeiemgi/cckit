#!/usr/bin/env bash
# worktree-start-detach-test.sh — `cckit start --detach <ref>` (#700).
#
# The command creates a folder at the ref with no new branch; a re-run reuses it; a missing ref
# fails; `cckit gc --yes` removes the clean inspection tree.
#
# Hermetic: a throwaway repo with a local bare origin, the forge shim in place of GitHub, and a
# stubbed zoxide. Run: bash lib/core/worktree-start-detach-test.sh
# errors: strict — a test runner: rc 1 on any failed assertion
set -u
LIB="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$LIB/../.." && pwd)"
# shellcheck source=/dev/null
. "$LIB/test-env.sh" && test_env_seal
command -v jq >/dev/null 2>&1 || { echo "worktree-start-detach-test: jq required" >&2; exit 1; }

fail=0
t()   { if [ "$2" = "$3" ]; then echo "ok: $1"; else echo "FAIL: $1 -> got '[$2]' want '[$3]'"; fail=1; fi; }
has() { case "$2" in *"$3"*) echo "ok: $1" ;; *) echo "FAIL: $1 -> missing '$3' in [$2]"; fail=1 ;; esac; }

tmp="$(cd "$(mktemp -d 2>/dev/null || mktemp -d -t wsd)" && pwd -P)"
cleanup() { rm -rf "$tmp"; }
trap cleanup EXIT INT TERM

# shellcheck source=/dev/null
. "$LIB/../forge/test-forge-shim.sh"; forge_shim_install "$tmp/bin"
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
  printf '{ "kitVersion":"9.9.9", "project":{"name":"fx","slug":"fx"},\n  "github":{"repo":"octo/fx","owner":"octo","baseBranch":"main","projectsV2":false} }\n' > cckit.config.json
  echo one > file.txt && git add cckit.config.json file.txt && git commit -q -m init
  git checkout -q -b feat/side
  echo two > file.txt && git add file.txt && git commit -q -m side
  git checkout -q main
  git remote add origin "$tmp/origin.git" && git push -q origin main feat/side
) || { echo "FAIL: fixture repo setup"; exit 1; }
REPO="$tmp/repo"
SIDE="$(git -C "$REPO" rev-parse feat/side)"
MAIN="$(git -C "$REPO" rev-parse main)"

export WT_START_REPO="octo/fx" KIT_BASE_BRANCH="main" KIT_WT_INSTALL=0 KIT_GC_REPO="octo/fx"
# shellcheck source=/dev/null
. "$LIB/worktree-start.sh"

branches() { git -C "$REPO" for-each-ref --format='%(refname:short)' refs/heads | sort | tr '\n' ' '; }
b_before="$(branches)"

# ── creates the folder at the ref, no new branch ──────────────────────────────────────────────
: > "$GH_LOG"
out="$( cd "$REPO" && wt_start --detach feat/side 2>/dev/null )"; rc=$?
WT="$REPO/.claude/worktrees/detach+feat-side"
t "start --detach succeeds" "$rc" "0"
t "prints path|-|ref" "$out" "$WT|-|feat/side"
t "the folder exists" "$([ -d "$WT" ] && echo yes || echo no)" "yes"
t "HEAD is the ref" "$(git -C "$WT" rev-parse HEAD)" "$SIDE"
t "HEAD is detached" "$(git -C "$WT" rev-parse --abbrev-ref HEAD)" "HEAD"
t "no new branch" "$(branches)" "$b_before"
t "no forge call" "$(wc -l < "$GH_LOG" | tr -d ' ')" "0"
t "no session claim" "$([ -d "$REPO/.git/kit-sessions" ] && ls "$REPO/.git/kit-sessions"/issue-*.json 2>/dev/null | wc -l | tr -d ' ' || echo 0)" "0"

# ── re-run reuses the same folder ─────────────────────────────────────────────────────────────
out="$( cd "$REPO" && wt_start --detach feat/side 2>/dev/null )"; rc=$?
t "re-run succeeds" "$rc" "0"
t "re-run prints the same line" "$out" "$WT|-|feat/side"
t "re-run added no branch" "$(branches)" "$b_before"

# ── a second ref gets its own folder ──────────────────────────────────────────────────────────
out="$( cd "$REPO" && wt_start --detach main 2>/dev/null )"; rc=$?
WTMAIN="$REPO/.claude/worktrees/detach+main"
t "start --detach main succeeds" "$rc" "0"
t "main folder is at main" "$(git -C "$WTMAIN" rev-parse HEAD)" "$MAIN"

# ── missing ref fails, creates nothing ────────────────────────────────────────────────────────
err="$( cd "$REPO" && wt_start --detach no-such-ref 2>&1 >/dev/null )"; rc=$?
t "missing ref exits 1" "$rc" "1"
has "missing ref names the ref" "$err" "no-such-ref"
t "missing ref creates no folder" "$([ -e "$REPO/.claude/worktrees/detach+no-such-ref" ] && echo yes || echo no)" "no"

# ── --detach without a ref fails ──────────────────────────────────────────────────────────────
err="$( cd "$REPO" && wt_start --detach 2>&1 >/dev/null )"; rc=$?
t "--detach without a ref exits 1" "$rc" "1"

# ── the CLI accepts the flag ──────────────────────────────────────────────────────────────────
cli="$( cd "$REPO" && "$ROOT/bin/cckit" start --detach feat/side 2>/dev/null | tail -1 )"
t "cckit start --detach prints the machine line" "$cli" "$WT|-|feat/side"

# ── gc removes the clean inspection trees ─────────────────────────────────────────────────────
# feat/side is not an ancestor-only-of-base case in the old rule: HEAD is on feat/side, not on
# main. The #700 LANDED rule is what lets gc remove it.
# shellcheck source=/dev/null
. "$ROOT/lib/verbs/kit-gc.sh"
analysis="$( cd "$REPO" && kit_gc_analyze 2>/dev/null )"
has "gc rates the side-branch inspection tree LANDED" "$analysis" "detach+feat-side"
has "the LANDED reason names start --detach" "$analysis" "start --detach inspection tree"
( cd "$REPO" && kit_gc_prune --yes >/dev/null 2>&1 )
t "gc --yes removed the side-branch inspection tree" "$([ -d "$WT" ] && echo yes || echo no)" "no"
t "gc --yes removed the main inspection tree" "$([ -d "$WTMAIN" ] && echo yes || echo no)" "no"
t "gc --yes created no branch" "$(branches)" "$b_before"

[ "$fail" -eq 0 ] && echo "ALL OK (worktree-start-detach)" || echo "worktree-start-detach: FAILURES"
exit "$fail"

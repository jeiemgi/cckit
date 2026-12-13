#!/usr/bin/env bash
# shellcheck shell=bash
# naming-verbs-test.sh — the naming rule at the verbs (E546.1), over the forge shim: each creating
# verb refuses a bad title before any forge write; `start E<n>.<step>` still resolves a legacy token. Hermetic, no network.
# Run: bash lib/core/naming-verbs-test.sh
# errors: strict — a test runner: rc 1 on any failed assertion
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=/dev/null
. "$ROOT/lib/core/test-env.sh" && test_env_seal
LIB="$ROOT/lib"
fail=0
t()  { if [ "$2" = "$3" ]; then echo "ok: $1"; else echo "FAIL: $1 -> got '[$2]' want '[$3]'"; fail=1; fi; }
tc() { if grep -qE -- "$2" "$1"; then echo "ok: $3"; else echo "FAIL: $3 (no /$2/ in $1)"; fail=1; fi; }
command -v jq >/dev/null 2>&1 || { echo "naming-verbs-test: jq required" >&2; exit 1; }

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
export GH_LOG="$tmp/gh.log" GH_N="$tmp/n"; : > "$GH_LOG"; echo 49 > "$GH_N"
# shellcheck source=/dev/null
. "$LIB/forge/test-forge-shim.sh"; forge_shim_install "$tmp/bin"
export PATH="$tmp/bin:$PATH" GH_TOKEN=test-token CCKIT_FORGE=github
export KIT_REPO="o/r" EFFORT_REPO="o/r" KIT_BASE_BRANCH="main" KIT_PROJECTS_V2="false"
unset KIT_CONFIG CLAUDE_CODE_REMOTE CCKIT_GH_TRANSPORT GH_FAIL_EP KIT_PR_TITLE_STYLE
# Effort 30 has two subs: #301 a legacy title, #302 already new. Effort 40 has two untitled-by-step subs.
export GH_FIXTURE="$tmp/fixture.sh"
cat > "$GH_FIXTURE" <<'SH'
case "$method $ep" in
  "GET repos/o/r/issues/30/sub_issues") out='[{"number":301,"state":"open","title":"[Effort 30] 1 · first step"},{"number":302,"state":"open","title":"[E30.2] second step"}]' ;;
  "GET repos/o/r/issues/40/sub_issues") out='[{"number":401,"state":"open","title":"plain one"},{"number":402,"state":"open","title":"plain two"}]' ;;
esac
SH
writes() { grep -cE '^(POST|PATCH|PUT|DELETE) ' "$GH_LOG" | tr -d ' '; }
fresh() { : > "$GH_LOG"; echo 49 > "$GH_N"; }

# ── start: the token resolves ─────────────────────────────────────────────────────────────────────
(
  # shellcheck source=/dev/null
  . "$LIB/core/worktree-start.sh" >/dev/null 2>&1
  export WT_START_REPO="o/r"
  r=0
  [ "$(_wt_resolve_token E545 2>/dev/null)" = 545 ]   || { echo "FAIL: E545 -> 545"; r=1; }
  [ "$(_wt_resolve_token E30.2 2>/dev/null)" = 302 ]  || { echo "FAIL: E30.2 by title -> 302"; r=1; }
  [ "$(_wt_resolve_token E30.1 2>/dev/null)" = 301 ]  || { echo "FAIL: E30.1 by legacy title -> 301"; r=1; }
  [ "$(_wt_resolve_token E40.2 2>/dev/null)" = 402 ]  || { echo "FAIL: E40.2 by position -> 402"; r=1; }
  _wt_resolve_token E40.5 >/dev/null 2>&1             && { echo "FAIL: E40.5 should not resolve"; r=1; }
  _wt_resolve_token E4x >/dev/null 2>&1               && { echo "FAIL: E4x is not a token"; r=1; }
  [ "$r" = 0 ] && echo "ok: start resolves E<n>, E<n>.<step> by title, legacy title and position"
  exit "$r"
) || fail=1

# ── cckit new: a bad standalone title is refused before any write ─────────────────────────────────
(
  cd "$tmp" || exit 1
  # shellcheck source=/dev/null
  . "$LIB/verbs/kit-task-ops.sh"
  r=0
  fresh
  kto_task_new "[E12] an effort title" backend task p2 "" "" "" x >/dev/null 2>&1 && { echo "FAIL: new accepted a prefixed title"; r=1; }
  [ "$(writes)" = 0 ] || { echo "FAIL: new wrote to the forge on a bad title"; r=1; }
  fresh
  kto_task_new "one two three four five six seven" backend task p2 "" "" "" x >/dev/null 2>&1 && { echo "FAIL: new accepted 7 words"; r=1; }
  [ "$(writes)" = 0 ] || { echo "FAIL: new wrote on a long title"; r=1; }
  [ "$r" = 0 ] && echo "ok: cckit new refuses a bad title and writes nothing"
  # The PR title carries the trailing token.
  [ "$(kto_pr_title "[E30.2] second step" "fix the thing" "kind:fix" 302)" = "fix: second step [E30.2]" ] \
    || { echo "FAIL: kto_pr_title sub token: $(kto_pr_title "[E30.2] second step" "fix the thing" "kind:fix" 302)"; r=1; }
  [ "$(kto_pr_title "Fix the thing" "fix the thing" "kind:fix" 42)" = "fix: Fix the thing [#42]" ] \
    || { echo "FAIL: kto_pr_title standalone token: $(kto_pr_title "Fix the thing" "fix the thing" "kind:fix" 42)"; r=1; }
  [ "$r" = 0 ] && echo "ok: cckit pr titles end in the work's token"
  exit "$r"
) || fail=1

[ "$fail" -eq 0 ] && echo "ALL OK"
exit "$fail"

#!/usr/bin/env bash
# shellcheck shell=bash
# plan-dispatch-test.sh — #678: efforts are retired. `cckit plan` keeps the planners that lived under
# `cckit effort plan`, `cckit effort` is an alias of it, and every old effort lifecycle subcommand
# answers with the retirement notice, rc 2, before it reads any project config. No network.
# Run:  bash lib/verbs/plan-dispatch-test.sh
# errors: strict — a test runner: rc 1 on any failed assertion
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BIN="$ROOT/bin/cckit"
fail=0
t()   { if [ "$2" = "$3" ]; then echo "ok: $1"; else echo "FAIL: $1 -> got '[$2]' want '[$3]'"; fail=1; fi; }
has() { case "$2" in *"$3"*) echo "ok: $1" ;; *) echo "FAIL: $1 -> missing '$3'"; fail=1 ;; esac; }
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

blk="$(awk '/^  plan\)/{f=1} f{print} f && /^    ;;$/{exit}' "$BIN")"
t "plan) branch found" "$([ -n "$blk" ] && echo yes)" "yes"
t "plan) dispatches bare, --issues and bare flags" "$(printf '%s\n' "$blk" | grep -cF "      ''|--issues|-*)" | tr -d ' ')" "1"
for s in --wave --next sprint; do
  t "plan) dispatches '$s'" "$(printf '%s\n' "$blk" | grep -cE "^      ${s}\)" | tr -d ' ')" "1"
done
t "the effort) branch is gone" "$(grep -cE '^  effort\)' "$BIN" | tr -d ' ')" "0"
t "effort is an alias of plan" "$(awk -F'\t' '$1 == "effort" { print $2 "|" $3 }' "$ROOT/lib/core/verbs.tsv")" "alias|plan"

for s in new sub retitle chain start pr close review; do
  out="$(cd "$tmp" && bash "$BIN" effort "$s" 1 2>&1)"; rc=$?
  t "effort $s: rc 2" "$rc" "2"
  has "effort $s: says RIP Efforts" "$out" "RIP Efforts"
done
out="$(cd "$tmp" && bash "$BIN" plan start 1 2>&1)"; rc=$?
t "plan start: rc 2" "$rc" "2"
has "plan start: names the task flow" "$out" "cckit start <issue>"

[ "$fail" -eq 0 ] && echo "ALL OK"
exit "$fail"

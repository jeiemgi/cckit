#!/usr/bin/env bash
# guard-cckit.sh — Grok shell hook.
#
# Grok Build desktop sends beforeShellExecution as {command, cwd}.
# Grok CLI sends PreToolUse as {toolInput.command} (Claude alias: tool_input.command).
# The cckit guard reads Claude Code's {cwd, tool_input.command}. This script
# translates those events into that check. A deny is written in both reply
# shapes, and exit 2, so either surface blocks the command. Anything the guard
# cannot read is allowed, matching the guard's own fail-open rule.
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
guard="$here/guard-raw-git-ops.sh"

allow() {
  printf '%s\n' '{ "permission": "allow", "decision": "allow" }'
  exit 0
}

command -v jq >/dev/null 2>&1 || allow
[ -f "$guard" ] || allow

input="$(cat 2>/dev/null)" || allow
cmd="$(printf '%s' "$input" | jq -r '.command // .toolInput.command // .tool_input.command // empty' 2>/dev/null)" || allow
cwd="$(printf '%s' "$input" | jq -r '.cwd // .toolInput.cwd // .tool_input.cwd // empty' 2>/dev/null)" || true
[ -n "$cmd" ] || allow

payload="$(jq -nc --arg cmd "$cmd" --arg cwd "$cwd" '{cwd:$cwd, tool_input:{command:$cmd}}')" || allow
err="$(printf '%s' "$payload" | bash "$guard" 2>&1 >/dev/null)"
rc=$?

if [ "$rc" -eq 2 ]; then
  jq -nc --arg msg "$err" '{permission:"deny", decision:"deny", reason:$msg, user_message:$msg, agent_message:$msg}'
  exit 2
fi

allow

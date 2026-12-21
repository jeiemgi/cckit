#!/usr/bin/env bash
# cckit-forwarding-stub: scripts/check.sh moved to lib/core/check.sh (#600).
# Kept by #737: the rules (delegation-brief.md § Gate commands) and the docs name `bash scripts/check.sh`.
# Sourced (bash or zsh) or run, it forwards.
_cckit_self="${BASH_SOURCE[0]:-$0}"
_cckit_fwd="$(cd "$(dirname "$_cckit_self")" 2>/dev/null && pwd)/../lib/core/check.sh"
_cckit_sourced=0
if [ -n "${ZSH_VERSION:-}" ]; then
  case "${ZSH_EVAL_CONTEXT:-}" in *file*) _cckit_sourced=1 ;; esac
elif [ "$_cckit_self" != "$0" ]; then
  _cckit_sourced=1
fi
# shellcheck source=/dev/null
if [ "$_cckit_sourced" = 1 ]; then unset _cckit_self _cckit_sourced; . "$_cckit_fwd" "$@"; return $?; fi
exec bash "$_cckit_fwd" "$@"

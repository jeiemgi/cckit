#!/usr/bin/env bash
# agent-ident.sh — does a git identity name an AI agent? (#833)
#
# GitHub's squash merge turns the author of every commit in a pull request into a
# `Co-authored-by:` trailer on the base branch. A commit made with an agent's default git
# identity (a merge commit included) therefore signs the base branch even when the PR's own
# commits are clean, and a protected branch's history cannot be rewritten afterwards.
#
#   agent_ident_hit "<name> <email>"   rc 0 when the identity names an agent
#   agent_ident_offenders              reads `sha|author name|author email|committer name|committer email`
#                                      lines on stdin; prints one line per offending identity; rc 1 if any
# errors: strict — a validator: rc 1 when any identity names an agent
AGENT_IDENT_WORDS='claude|anthropic|grok|xai|x\.ai|codex|openai|chatgpt|copilot|cursor|gemini|devin|aider'

agent_ident_hit() {
  printf '%s' "$1" | grep -Eiq "(^|[^a-z0-9])(${AGENT_IDENT_WORDS})([^a-z0-9]|\$)"
}

agent_ident_offenders() {
  local sha an ae cn ce bad=0
  while IFS='|' read -r sha an ae cn ce; do
    [[ -n "$sha" ]] || continue
    if agent_ident_hit "$an $ae"; then echo "  $sha author '$an <$ae>' names an agent"; bad=1; fi
    if agent_ident_hit "$cn $ce"; then echo "  $sha committer '$cn <$ce>' names an agent"; bad=1; fi
  done
  return "$bad"
}

# Printed after the offenders by the refusing verb.
agent_ident_fix_msg() {
  echo "  Re-author those commits as the human account that pushes, then push and merge again:"
  echo "    git config user.name \"<login>\"; git config user.email \"<id>+<login>@users.noreply.github.com\""
  echo "    git rebase -r --exec 'git commit --amend --no-edit --reset-author' origin/<base>"
}

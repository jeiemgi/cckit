#!/usr/bin/env bash
# desk-test.sh - runs the review desk's Node tests (desk/test/*.test.mjs) against node:sqlite.
# Skips with a note (exit 0) when node is missing or older than 22.5, which ships node:sqlite.
# The MCP tests (test/mcp*.test.mjs) need the packages in desk/node_modules (`pnpm install --frozen-lockfile`
# inside desk/); without them they are skipped with a note and the rest still run.
set -uo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "desk-test: skip - node is not installed"
  exit 0
fi
if ! node -e 'require("node:sqlite")' >/dev/null 2>&1; then
  echo "desk-test: skip - this node has no node:sqlite (needs 22.5 or newer)"
  exit 0
fi

if [ -d node_modules/@cloudflare/codemode ] && [ -d node_modules/@modelcontextprotocol/sdk ]; then
  node --test --no-warnings 'test/*.test.mjs'
else
  echo "desk-test: skip MCP tests - desk/node_modules is not installed (run: pnpm install --frozen-lockfile in desk/)"
  files=()
  for f in test/*.test.mjs; do
    case "$f" in test/mcp*.test.mjs) ;; *) files+=("$f") ;; esac
  done
  node --test --no-warnings "${files[@]}"
fi

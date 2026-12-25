#!/usr/bin/env bash
# desk-test.sh - runs the review desk's Node tests (desk/test/*.test.mjs) against node:sqlite.
# Skips with a note (exit 0) when node is missing or older than 22.5, which ships node:sqlite.
# The tests need the packages in desk/node_modules (`pnpm install --frozen-lockfile` inside desk/).
# Without them: locally, skip with a one-line notice (exit 0) so a fresh worktree's gate can pass;
# in CI (CI is set) fail, so a missing install cannot hide a broken desk suite.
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
  exit $?
fi

# GitHub Actions sets CI=true. Treat empty, 0 and false as a local run.
case "${CI:-}" in
  ''|0|false|False|FALSE)
    echo "desk-test: skip - desk/node_modules is not installed (run: pnpm install --frozen-lockfile in desk/)"
    exit 0
    ;;
esac
echo "desk-test: desk/node_modules is not installed (CI requires: pnpm install --frozen-lockfile in desk/)"
exit 1

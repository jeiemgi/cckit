#!/usr/bin/env bash
# desk-test.sh - runs the review desk's Node tests (desk/test/*.test.mjs) against node:sqlite.
# Skips with a note (exit 0) when node is missing or older than 22.5, which ships node:sqlite.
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

node --test --no-warnings 'test/*.test.mjs'

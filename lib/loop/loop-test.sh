#!/usr/bin/env bash
# loop-test.sh — the loop core's Node tests run in the gate (#722).
# Run:  bash lib/loop/loop-test.sh
# errors: strict — a test runner: rc 1 on any failed assertion
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
# Node 22 on this machine loads a directory argument as a module, so name the test file.
node --test lib/loop/loop.test.mjs

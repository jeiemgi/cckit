#!/usr/bin/env bash
# desk-test-test.sh — desk/desk-test.sh skips locally without desk packages and fails in CI (#811).
#
# A fresh worktree has no desk/node_modules. The desk Node tests then fail on a missing
# @cloudflare/codemode unless the script skips. Locally that skip is exit 0 with a one-line notice.
# In CI the same missing install must fail, because CI installs desk/ before the gate.
# Fixtures live under mktemp -d. Run: bash desk/desk-test-test.sh
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
fail=0
t()   { if [ "$2" = "$3" ]; then echo "ok: $1"; else echo "FAIL: $1 -> got '[$2]' want '[$3]'"; fail=1; fi; }
has() { case "$2" in *"$3"*) echo "ok: $1" ;; *) echo "FAIL: $1 -> '[$2]' lacks '[$3]'"; fail=1 ;; esac; }
no()  { case "$2" in *"$3"*) echo "FAIL: $1 -> '[$2]' contains '[$3]'"; fail=1 ;; *) echo "ok: $1" ;; esac; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# fixture <name> — a desk tree with desk-test.sh and one Node test that fails if it runs.
fixture() {
  local d="$work/$1"
  mkdir -p "$d/test"
  cp "$ROOT/desk/desk-test.sh" "$d/desk-test.sh"
  cat > "$d/test/probe.test.mjs" <<'EOF'
import { test } from 'node:test';
test('probe ran', () => {
  throw new Error('desk Node tests ran');
});
EOF
  printf '%s\n' "$d"
}

run_desk() { # run_desk <dir> [env assignments…]
  local d="$1"; shift
  OUT="$(env -u CI "$@" bash "$d/desk-test.sh" 2>&1)"
  RC=$?
}

# 1. Locally, missing packages: skip, do not run the Node tests.
F="$(fixture local-missing)"
run_desk "$F"
t   "local missing packages exits 0" "$RC" "0"
has "local missing packages prints the skip notice" "$OUT" "desk-test: skip - desk/node_modules is not installed"
no  "local missing packages does not run the Node tests" "$OUT" "probe ran"
no  "local missing packages does not print the CI failure" "$OUT" "CI requires"

# 2. CI=1, missing packages: fail, do not skip.
F="$(fixture ci-missing)"
run_desk "$F" CI=1
t   "CI=1 missing packages exits 1" "$RC" "1"
has "CI=1 missing packages names the install" "$OUT" "CI requires: pnpm install --frozen-lockfile in desk/"
no  "CI=1 missing packages does not skip" "$OUT" "desk-test: skip - desk/node_modules is not installed"
no  "CI=1 missing packages does not run the Node tests" "$OUT" "probe ran"

# 3. CI=true (GitHub Actions), missing packages: same failure.
F="$(fixture ci-true-missing)"
run_desk "$F" CI=true
t   "CI=true missing packages exits 1" "$RC" "1"

# 4. Packages present: the Node tests run, even in CI.
F="$(fixture packages-present)"
mkdir -p "$F/node_modules/@cloudflare/codemode" "$F/node_modules/@modelcontextprotocol/sdk"
cat > "$F/test/probe.test.mjs" <<'EOF'
import { test } from 'node:test';
test('probe ran', () => {});
EOF
run_desk "$F"
t   "packages present exits 0" "$RC" "0"
has "packages present runs the Node tests" "$OUT" "probe ran"
no  "packages present does not skip" "$OUT" "desk-test: skip - desk/node_modules is not installed"

run_desk "$F" CI=1
t   "CI=1 with packages present exits 0" "$RC" "0"
has "CI=1 with packages present runs the Node tests" "$OUT" "probe ran"

# 5. Packages present, a failing Node test still fails the script.
F="$(fixture packages-fail)"
mkdir -p "$F/node_modules/@cloudflare/codemode" "$F/node_modules/@modelcontextprotocol/sdk"
run_desk "$F"
t   "a failing Node test fails desk-test.sh" "$RC" "1"

[ "$fail" -eq 0 ] && echo "desk-test-test: PASS" || echo "desk-test-test: FAIL"
exit "$fail"

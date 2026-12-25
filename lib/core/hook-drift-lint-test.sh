#!/usr/bin/env bash
# hook-drift-lint-test.sh — installed hooks vs kit templates (#702).
# An unchanged hook passes; an edited hook without a marker fails; the same edit with a marker
# passes. Also: a marker with no reason fails, a project-owned hook is ignored, a missing
# hooks directory is a no-op, no kit install skips, and --kit-root without templates fails.
set -uo pipefail

LINT="$(cd "$(dirname "$0")" && pwd)/hook-drift-lint.sh"
fails=0
pass() { echo "ok $1"; }
fail() { echo "FAIL $1"; fails=1; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

kit="$work/kit"
proj="$work/proj"
mkdir -p "$kit/kit/templates/hooks" "$proj/scripts" "$proj/.claude/hooks"
cp "$LINT" "$proj/scripts/hook-drift-lint.sh"
printf '%s\n' '#!/usr/bin/env bash' 'echo template-v2' > "$kit/kit/templates/hooks/guard-base-branch-commit.sh.tmpl"
printf '%s\n' '#!/usr/bin/env bash' 'echo raw-v2' > "$kit/kit/templates/hooks/guard-raw-git-ops.sh.tmpl"

run() { ( cd "$proj" && bash scripts/hook-drift-lint.sh --kit-root "$kit" "$@" 2>&1 ); }
run_out=""; run_rc=0
capture() { run_out="$(run "$@")"; run_rc=$?; }
has() { case "$run_out" in *"$1"*) return 0 ;; *) return 1 ;; esac; }

# --- no hooks directory: exits 0 --------------------------------------------------------------
rmdir "$proj/.claude/hooks"
capture
if [ "$run_rc" -eq 0 ] && has "nothing to compare"; then pass "no hooks exits 0"
else fail "no hooks exits 0 (rc=$run_rc out=$run_out)"; fi
mkdir -p "$proj/.claude/hooks"

# --- unchanged hook passes --------------------------------------------------------------------
cp "$kit/kit/templates/hooks/guard-base-branch-commit.sh.tmpl" \
   "$proj/.claude/hooks/guard-base-branch-commit.sh"
capture
if [ "$run_rc" -eq 0 ] && has "matches guard-base-branch-commit.sh.tmpl"; then
  pass "an unchanged hook passes"
else fail "an unchanged hook passes (rc=$run_rc out=$run_out)"; fi

# --- edited hook without a marker fails, and names the dry-run command ------------------------
printf '%s\n' '#!/usr/bin/env bash' 'echo local-edit' > "$proj/.claude/hooks/guard-base-branch-commit.sh"
capture
if [ "$run_rc" -ne 0 ] && has "differs from guard-base-branch-commit.sh.tmpl" \
   && has "cckit init --upgrade --dry-run"; then
  pass "an edited hook without a marker fails"
else fail "an edited hook without a marker fails (rc=$run_rc out=$run_out)"; fi

# --- the same edit with a marker passes -------------------------------------------------------
printf '%s\n' '#!/usr/bin/env bash' '# cckit-hook-local: keep the project commit trailer' 'echo local-edit' \
  > "$proj/.claude/hooks/guard-base-branch-commit.sh"
capture
if [ "$run_rc" -eq 0 ] && has "local: keep the project commit trailer"; then
  pass "the same edit with a marker passes"
else fail "the same edit with a marker passes (rc=$run_rc out=$run_out)"; fi

# --- a marker with no reason does not count ---------------------------------------------------
printf '%s\n' '#!/usr/bin/env bash' '# cckit-hook-local:' 'echo local-edit' \
  > "$proj/.claude/hooks/guard-base-branch-commit.sh"
capture
if [ "$run_rc" -ne 0 ] && has "differs from guard-base-branch-commit.sh.tmpl"; then
  pass "a marker with no reason fails"
else fail "a marker with no reason fails (rc=$run_rc out=$run_out)"; fi

# --- a project-owned hook with no template is ignored -----------------------------------------
cp "$kit/kit/templates/hooks/guard-base-branch-commit.sh.tmpl" \
   "$proj/.claude/hooks/guard-base-branch-commit.sh"
printf '%s\n' '#!/usr/bin/env bash' 'echo mine' > "$proj/.claude/hooks/own-guard.sh"
capture
if [ "$run_rc" -eq 0 ] && ! has "own-guard"; then pass "a project-owned hook is ignored"
else fail "a project-owned hook is ignored (rc=$run_rc out=$run_out)"; fi

# --- a drifted Codex copy fails ---------------------------------------------------------------
mkdir -p "$proj/.codex/hooks"
printf '%s\n' '#!/usr/bin/env bash' 'echo old-raw' > "$proj/.codex/hooks/guard-raw-git-ops.sh"
capture
if [ "$run_rc" -ne 0 ] && has ".codex/hooks/guard-raw-git-ops.sh differs"; then
  pass "a drifted Codex hook fails"
else fail "a drifted Codex hook fails (rc=$run_rc out=$run_out)"; fi

# --- no kit install: skip, exit 0. Temp HOME and PATH so no real install is found --------------
# The Codex drift from the previous case is still on disk; restore a matching hook so the skip
# path is reached only because the kit is missing, not because there is nothing to compare.
rm -f "$proj/.codex/hooks/guard-raw-git-ops.sh"
cp "$kit/kit/templates/hooks/guard-base-branch-commit.sh.tmpl" \
   "$proj/.claude/hooks/guard-base-branch-commit.sh"
nokit_home="$work/nokit-home"
nokit_bin="$work/nokit-bin"
mkdir -p "$nokit_home" "$nokit_bin"
for _cmd in bash grep sed cmp dirname readlink head basename cat; do
  _src="$(command -v "$_cmd" 2>/dev/null || true)"
  [ -n "$_src" ] && ln -s "$_src" "$nokit_bin/$_cmd"
done
run_nokit() {
  ( cd "$proj" && env -u CLAUDE_PLUGIN_ROOT -u KIT_ROOT HOME="$nokit_home" PATH="$nokit_bin" \
      bash scripts/hook-drift-lint.sh "$@" 2>&1 )
}
run_out="$(run_nokit)"; run_rc=$?
if [ "$run_rc" -eq 0 ] && has "hook-drift-lint: skipped — kit templates not found (install cckit or pass --kit-root to compare)"; then
  pass "no kit install skips and exits 0"
else fail "no kit install skips and exits 0 (rc=$run_rc out=$run_out)"; fi

# --- --kit-root given but without templates stays a failure -----------------------------------
empty_kit="$work/empty-kit"
mkdir -p "$empty_kit"
run_out="$(run_nokit --kit-root "$empty_kit")"; run_rc=$?
if [ "$run_rc" -ne 0 ] && has "kit templates not found"; then
  pass "--kit-root without templates fails"
else fail "--kit-root without templates fails (rc=$run_rc out=$run_out)"; fi

# --- the cckit repo's own installed hook matches its template ---------------------------------
repo="$(cd "$(dirname "$0")/../.." && pwd)"
repo_out="$( cd "$repo" && bash lib/core/hook-drift-lint.sh 2>&1 )"; repo_rc=$?
if [ "$repo_rc" -eq 0 ]; then pass "cckit's installed hooks match their templates"
else fail "cckit's installed hooks match their templates (rc=$repo_rc out=$repo_out)"; fi

[ "$fails" -eq 0 ] && echo "ok hook-drift-lint-test passed" || echo "FAIL hook-drift-lint-test"
exit "$fails"

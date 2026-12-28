#!/usr/bin/env bash
# grok-install-test.sh — kit/grok/install.sh writes the Grok Build files, and the
# guard denies a raw pull-request create while allowing the cckit verb.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
INSTALL="$ROOT/kit/grok/install.sh"
fail=0
ok() { echo "ok: $1"; }
bad() { echo "FAIL: $1"; fail=1; }

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

proj="$tmp/proj"
mkdir -p "$proj"
printf '%s\n' '{"github":{"repo":"example/app","baseBranch":"develop"}}' > "$proj/cckit.config.json"
git -C "$proj" init -q
git -C "$proj" checkout -q -b develop

out="$(bash "$INSTALL" "$proj" 2>&1)" || { bad "install exited non-zero: $out"; echo "$out"; exit 1; }

for f in AGENTS.md .cursor/hooks.json .cursor/hooks/guard-cckit.sh .cursor/hooks/guard-raw-git-ops.sh \
         .grok/hooks/cckit-guard.json .grok/hooks/guard-cckit.sh .grok/hooks/guard-raw-git-ops.sh; do
  if [ -f "$proj/$f" ]; then ok "wrote $f"; else bad "missing $f"; fi
done

again="$(bash "$INSTALL" "$proj" 2>&1)" || bad "second install failed: $again"
printf '%s\n' "$again" | grep -q '0 written' && ok "second run writes nothing" || bad "second run was not a no-op: $again"

deny="$(printf '%s\n' '{"command":"gh pr create --fill","cwd":"'"$proj"'"}' | bash "$proj/.cursor/hooks/guard-cckit.sh" 2>/dev/null)"
deny_rc=$?
if [ "$deny_rc" -eq 2 ] && printf '%s' "$deny" | grep -q '"permission":"deny"'; then
  ok "desktop gh pr create is denied"
else
  bad "desktop gh pr create was not denied (rc $deny_rc): $deny"
fi

cli_deny="$(printf '%s\n' '{"hook_event_name":"PreToolUse","toolInput":{"command":"gh pr create --fill"},"cwd":"'"$proj"'"}' | bash "$proj/.grok/hooks/guard-cckit.sh" 2>/dev/null)"
cli_rc=$?
if [ "$cli_rc" -eq 2 ] && printf '%s' "$cli_deny" | grep -q '"decision":"deny"'; then
  ok "CLI gh pr create is denied"
else
  bad "CLI gh pr create was not denied (rc $cli_rc): $cli_deny"
fi

allow_verb="$(printf '%s\n' '{"command":"cckit pr 1 \"summary\"","cwd":"'"$proj"'"}' | bash "$proj/.cursor/hooks/guard-cckit.sh" 2>/dev/null)"
allow_rc=$?
if [ "$allow_rc" -eq 0 ] && printf '%s' "$allow_verb" | grep -q '"permission": "allow"'; then
  ok "cckit pr is allowed"
else
  bad "cckit pr was not allowed (rc $allow_rc): $allow_verb"
fi

allow_read="$(printf '%s\n' '{"command":"gh pr list","cwd":"'"$proj"'"}' | bash "$proj/.cursor/hooks/guard-cckit.sh" 2>/dev/null)"
read_rc=$?
if [ "$read_rc" -eq 0 ] && printf '%s' "$allow_read" | grep -q '"permission": "allow"'; then
  ok "gh pr list is allowed"
else
  bad "gh pr list was not allowed (rc $read_rc): $allow_read"
fi

# An existing AGENTS.md stays the project's own.
other="$tmp/other"
mkdir -p "$other"
printf '%s\n' '{"github":{"baseBranch":"develop"}}' > "$other/cckit.config.json"
printf '%s\n' '# mine' > "$other/AGENTS.md"
bash "$INSTALL" "$other" >/dev/null
if grep -qx '# mine' "$other/AGENTS.md"; then ok "existing AGENTS.md kept"; else bad "existing AGENTS.md was replaced"; fi

# A hooks file that does not call the guard is kept, and the install exits 1.
foreign="$tmp/foreign"
mkdir -p "$foreign/.cursor"
printf '%s\n' '{"github":{"baseBranch":"develop"}}' > "$foreign/cckit.config.json"
printf '%s\n' '{"version":1,"hooks":{}}' > "$foreign/.cursor/hooks.json"
if bash "$INSTALL" "$foreign" >/dev/null 2>"$tmp/foreign.err"; then
  bad "foreign hooks.json should exit 1"
else
  grep -q 'guard-cckit.sh' "$tmp/foreign.err" && ok "foreign hooks.json names the missing hook" || bad "foreign hooks.json error did not name the hook"
fi
grep -q '"hooks":{}' "$foreign/.cursor/hooks.json" && ok "foreign hooks.json kept" || bad "foreign hooks.json was rewritten"

exit "$fail"

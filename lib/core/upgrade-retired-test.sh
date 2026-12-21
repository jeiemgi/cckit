#!/usr/bin/env bash
# upgrade-retired-test.sh — `cckit init --upgrade` lists the installed copies kit/upgrade.json
# retires, changes nothing without a yes, applies the unmodified ones with --yes, keeps an edited
# one, and leaves hooks that still run (#737). Part 1 drives the library on a fixture; part 2 runs
# the real init.sh against a project left on 0.15.0. No network, no port.
# Run: bash lib/core/upgrade-retired-test.sh
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
command -v jq >/dev/null 2>&1 || { echo "upgrade-retired-test: jq required" >&2; exit 1; }
. "$ROOT/lib/core/upgrade-retired.sh"
. "$ROOT/lib/core/kit-manifest.sh"

fail=0
t()     { if [ "$2" = "$3" ]; then echo "ok: $1"; else echo "FAIL: $1 -> got '$2' want '$3'"; fail=1; fi; }
has()   { case "$2" in *"$3"*) echo "ok: $1" ;; *) echo "FAIL: $1 -> missing '$3' in [$2]"; fail=1 ;; esac; }
hasnt() { case "$2" in *"$3"*) echo "FAIL: $1 -> unexpected '$3' in [$2]"; fail=1 ;; *) echo "ok: $1" ;; esac; }
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
g() { git -C "$1" -c user.email=t@t -c user.name=t -c commit.gpgsign=false "${@:2}"; }

TPL="$ROOT/kit/templates/hooks/kit-mail-check.sh.tmpl"
old_hook() { sed 's/"\$kit" agent msg hook-check/"$kit" msg hook-check/' "$TPL"; }

# ── 0. the manifest ──────────────────────────────────────────────────────────────────────────────
t "kit/upgrade.json parses"                       "$(jq -e '.retired | length > 0' "$ROOT/kit/upgrade.json")" "true"
t "every row has a known kind"                    "$(jq -r '[.retired[] | select(.kind != "file" and .kind != "text" and .kind != "permission")] | length' "$ROOT/kit/upgrade.json")" "0"
t "every row names what replaces it"              "$(jq -r '[.retired[] | select((.replacedBy // "") == "")] | length' "$ROOT/kit/upgrade.json")" "0"
t "the old hook line differs from the template"   "$(old_hook | cmp -s - "$TPL" && echo same || echo differs)" "differs"

# ── 1. the library on a fixture ──────────────────────────────────────────────────────────────────
p="$tmp/lib"; mkdir -p "$p/.claude/hooks"
old_hook > "$p/.claude/hooks/kit-mail-check.sh"
( cd "$p" && KIT_MANIFEST=.claude/kit.manifest.json kit_manifest_init && \
  KIT_MANIFEST=.claude/kit.manifest.json kit_manifest_record .claude/hooks/kit-mail-check.sh B init >/dev/null )
printf '{"permissions":{"allow":["Bash(cckit sync:*)","Bash(git status)"]}}\n' > "$p/.claude/settings.local.json"
rows="$(upgrade_retired_scan "$p" "$ROOT" "$p/.claude/kit.manifest.json")"
t "scan: the hook the manifest proves unmodified is clean" "$(awk -F'\t' '$4 == ".claude/hooks/kit-mail-check.sh" { print $1 }' <<<"$rows")" "clean"
t "scan: the sync permission is listed"           "$(awk -F'\t' '$3 == "permission" { print $4 }' <<<"$rows")" ".claude/settings.local.json"
out="$(upgrade_retired_run "$p" "$ROOT" "$p/.claude/kit.manifest.json" 0 0)"
has "run: lists each row with its replacement"    "$out" "-> cckit status, cckit status --board"
has "run: without a yes it says nothing changed"  "$out" "Nothing retired"
t "run: no yes leaves the permission"             "$(jq -r '.permissions.allow[0]' "$p/.claude/settings.local.json")" "Bash(cckit sync:*)"
out="$(upgrade_retired_run "$p" "$ROOT" "$p/.claude/kit.manifest.json" 1 0)"
t "yes: the hook calls agent msg"                 "$(grep -c '"\$kit" agent msg hook-check' "$p/.claude/hooks/kit-mail-check.sh")" "1"
t "yes: the sync permission is gone, status added" "$(jq -c '.permissions.allow' "$p/.claude/settings.local.json")" '["Bash(git status)","Bash(cckit status:*)"]'
t "yes: a second run finds nothing"               "$(upgrade_retired_run "$p" "$ROOT" "$p/.claude/kit.manifest.json" 1 0)" ""
# #744: a `cckit qa` permission has no replacement; the row says so and the line is only removed.
q="$tmp/qa"; mkdir -p "$q/.claude"
printf '{"permissions":{"allow":["Bash(cckit qa:*)","Bash(git status)"]}}\n' > "$q/.claude/settings.json"
has "qa permission: listed as removed"            "$(upgrade_retired_run "$q" "$ROOT" "" 0 0)" "Bash(cckit qa:*) -> (removed)"
upgrade_retired_run "$q" "$ROOT" "" 1 0 >/dev/null
t "qa permission: yes removes it, adds nothing"   "$(jq -c '.permissions.allow' "$q/.claude/settings.json")" '["Bash(git status)"]'
printf 'y\n' | upgrade_retired_run "$p" "$ROOT" "" 0 1 >/dev/null
printf '#!/usr/bin/env bash\n# ours\n"$kit" msg hook-check "$event"\n' > "$p/.claude/hooks/kit-mail-check.sh"
t "scan: a hook nothing proves unmodified is edited" "$(upgrade_retired_scan "$p" "$ROOT" "" | cut -f1)" "edited"
out="$(printf 'n\n' | upgrade_retired_run "$p" "$ROOT" "" 1 1)"
has "edited + a no on the terminal: kept"         "$out" "= kept: .claude/hooks/kit-mail-check.sh"
t "edited: untouched"                             "$(grep -c '# ours' "$p/.claude/hooks/kit-mail-check.sh")" "1"
out="$(printf 'y\n' | upgrade_retired_run "$p" "$ROOT" "" 0 1)"
has "edited + picked on the terminal: applied"    "$out" "picked"
t "picked: the edit stays, the call is replaced"  "$(grep -c '# ours' "$p/.claude/hooks/kit-mail-check.sh") $(grep -c 'agent msg hook-check' "$p/.claude/hooks/kit-mail-check.sh")" "1 1"

# ── 2. the real init.sh --upgrade on a project left on 0.15.0 ────────────────────────────────────
# The project is on 0.15.0, the last release with the aliases; while the plugin itself still reads
# 0.15.0 (before the next release is cut), 0.14.0 stands in so the upgrade has something to do.
OLD=0.15.0; [ "$(jq -r .version "$ROOT/.claude-plugin/plugin.json")" = "$OLD" ] && OLD=0.14.0
proj="$tmp/proj"; git init -q "$proj"; g "$proj" commit -q --allow-empty -m init
mkdir -p "$proj/.claude"
printf '{"kitVersion":"%s","profile":"software","project":{"name":"R","slug":"r"},"github":{"repo":"e/r","owner":"e","projectsV2":false}}\n' "$OLD" > "$proj/.claude/kit.config.json"
up() { KIT_INIT_TTY=0 CLAUDE_PLUGIN_ROOT="$ROOT" bash "$ROOT/lib/verbs/init.sh" --upgrade --target "$proj" --force "$@" 2>&1 </dev/null; }
up >/dev/null || { echo "FAIL: the first init.sh --upgrade"; fail=1; }
hook="$proj/.claude/hooks/kit-mail-check.sh"
# What 0.15.0 left behind: a hook the project edited that still calls `cckit msg`, and permission
# lines for the removed aliases.
{ old_hook; printf '# project-specific tweak\n'; } > "$hook"
jq '.permissions.allow += ["Bash(cckit sync:*)", "Bash(cckit receipt:*)"]' "$proj/.claude/settings.local.json" > "$tmp/s" \
  && mv "$tmp/s" "$proj/.claude/settings.local.json"
jq --arg v "$OLD" '.kitVersion = $v' "$proj/.claude/kit.config.json" > "$tmp/c" && mv "$tmp/c" "$proj/.claude/kit.config.json"
hook_before="$(cat "$hook")"

upd="$(cd "$proj" && CCKIT_VERB=update bash "$ROOT/lib/verbs/kit-version-check.sh" --target "$proj" --plugin-root "$ROOT" 2>&1)"; rc=$?
t "cckit update on $OLD -> exit 10 (behind)"    "$rc" "10"
has "cckit update lists what the upgrade would retire" "$upd" "Bash(cckit sync:*)"

dry="$(KIT_INIT_TTY=0 CLAUDE_PLUGIN_ROOT="$ROOT" bash "$ROOT/lib/verbs/init.sh" --upgrade --dry-run --target "$proj" 2>&1 </dev/null)"
has "the dry run lists the retired rows"          "$dry" "Retired by this kit version"
has "…the permission row with its replacement"    "$dry" "-> cckit agent lib|encode-context|render|receipt|msg"

out="$(up)"
has "upgrade without a yes lists the rows"        "$out" "Retired by this kit version"
has "…and the edited hook as kept unless picked"  "$out" ".claude/hooks/kit-mail-check.sh  (text:"
has "…and says nothing was retired"               "$out" "Nothing retired"
t "no yes: the permission lines stay"             "$(jq -r '[.permissions.allow[] | select(test("cckit (sync|receipt)"))] | length' "$proj/.claude/settings.local.json")" "2"
t "no yes: the edited hook is untouched"          "$(cat "$hook")" "$hook_before"

jq --arg v "$OLD" '.kitVersion = $v' "$proj/.claude/kit.config.json" > "$tmp/c" && mv "$tmp/c" "$proj/.claude/kit.config.json"
out="$(up --yes)"
has "--yes retires the unmodified rows"           "$out" "✓ retired: .claude/settings.local.json (permission)"
has "--yes keeps the edited hook"                 "$out" "= kept: .claude/hooks/kit-mail-check.sh"
t "--yes: the alias permissions are gone"         "$(jq -r '[.permissions.allow[] | select(test("cckit (sync|receipt)"))] | length' "$proj/.claude/settings.local.json")" "0"
has "--yes: the replacement permissions are in"   "$(jq -c '.permissions.allow' "$proj/.claude/settings.local.json")" '"Bash(cckit agent:*)"'
t "--yes: the edited hook is still untouched"     "$(cat "$hook")" "$hook_before"

# The project's hooks still run after the upgrade.
for h in kit-mail-check.sh repo-hygiene.sh kit_version_check.sh; do
  [ -f "$proj/.claude/hooks/$h" ] || continue
  ( cd "$proj" && printf '{"hook_event_name":"SessionStart","cwd":"%s"}' "$proj" \
      | PATH="$ROOT/bin:$PATH" bash ".claude/hooks/$h" >/dev/null 2>&1 ); rc=$?
  t "the hook $h still runs (rc 0)" "$rc" "0"
done
hasnt "the upgrade names no scripts/ stub of cckit" "$(cat "$hook")" "/scripts/lib/"

[ "$fail" -eq 0 ] && echo "upgrade-retired: all passed" || echo "upgrade-retired: FAILURES"
exit "$fail"

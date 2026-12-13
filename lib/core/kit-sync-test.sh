#!/usr/bin/env bash
# kit-sync-test.sh — lib/core/kit-sync.sh: the kit-managed path pattern (#218) and the
# manifest-first filter (#652). Pure: no gh, no network.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=/dev/null
source "$ROOT/lib/core/kit-sync.sh"
fail=0
t()  { if [ "$2" = "$3" ]; then echo "ok: $1"; else echo "FAIL: $1 -> got '[$2]' want '[$3]'"; fail=1; fi; }

# ── #218 · KIT_SYNC_MANAGED_RE — only the rules the kit ships are kit-managed ──────────────────────
# init.sh writes .claude/rules/<name>.md only for a templates/rules/<name>.md, so the regex lists
# those basenames instead of matching the directory. The list is hand-written; this is what fails
# when a template is added or removed without it.
_re_hit() { grep -qE "$KIT_SYNC_MANAGED_RE" <<<"$1" && echo yes || echo no; }
t "a project-owned rule is not kit-managed"        "$(_re_hit .claude/rules/admin-ui-conventions.md)" "no"
t "a shipped rule is kit-managed"                  "$(_re_hit .claude/rules/ticket-model.md)"         "yes"
t "a shipped rule name with a suffix is not"       "$(_re_hit .claude/rules/ticket-model.md.bak)"     "no"
t "a file under a rules subdirectory is not"       "$(_re_hit .claude/rules/local/ticket-model.md)"   "no"
t "skills / hooks / lib / agents stay kit-managed" \
  "$(_re_hit .claude/skills/x/SKILL.md)$(_re_hit .claude/hooks/h.sh)$(_re_hit .claude/lib/l.sh)$(_re_hit .claude/agents/a.md)$(_re_hit scripts/lib/x.sh)" "yesyesyesyesyes"
re_rules="$(printf '%s\n' "$KIT_SYNC_MANAGED_RE" | sed -n 's/.*rules\/(\([^)]*\)).*/\1/p' | tr '|' '\n' | sort)"
tpl_rules="$(find "$ROOT/kit/templates/rules" -maxdepth 1 -type f -name '*.md' -exec basename {} .md \; | sort)"
t "the regex lists exactly the templates/rules basenames" "$re_rules" "$tpl_rules"
case "$tpl_rules" in "") echo "FAIL: no templates/rules/*.md found — the sync assertion compared nothing"; fail=1 ;; esac

# ── #652 · kit_sync_managed_filter — the manifest is the source; the regex is the fallback ─────────
# A project's own file under a kit-managed directory is flagged by the regex but never written by
# `init --upgrade` (kit_op_remove refuses what the manifest does not list), so the warning must list
# only the manifest's files when a manifest exists.
mdir="$(mktemp -d)"; mkdir -p "$mdir/.claude"
printf '{"schema":1,"entries":{".claude/skills/kit-one/SKILL.md":{"hash":"x","tier":"A"},".claude/rules/ticket-model.md":{"hash":"y","tier":"A"}}}' > "$mdir/.claude/kit.manifest.json"
changed="$(printf '.claude/skills/kit-one/SKILL.md\n.claude/skills/mine/SKILL.md\n.claude/rules/ticket-model.md\nsrc/app.ts\n')"
t "manifest: only the listed files are kit-managed" \
  "$(printf '%s\n' "$changed" | kit_sync_managed_filter "$mdir" | tr '\n' ' ')" ".claude/skills/kit-one/SKILL.md .claude/rules/ticket-model.md "
t "manifest: the source is the manifest file" "$(kit_sync_manifest_file "$mdir")" "$mdir/.claude/kit.manifest.json"
mkdir -p "$mdir/codex/.cckit"; printf '{"schema":1,"entries":{"AGENTS.md":{"hash":"z","tier":"A"}}}' > "$mdir/codex/.cckit/kit.manifest.json"
t "manifest: a Codex-only project's .cckit manifest is found" "$(printf 'AGENTS.md\n.claude/skills/x/SKILL.md\n' | kit_sync_managed_filter "$mdir/codex" | tr '\n' ' ')" "AGENTS.md "
ndir="$(mktemp -d)"
t "no manifest: the path pattern decides" \
  "$(printf '%s\n' "$changed" | kit_sync_managed_filter "$ndir" | tr '\n' ' ')" ".claude/skills/kit-one/SKILL.md .claude/skills/mine/SKILL.md .claude/rules/ticket-model.md "
t "no manifest: no source" "$(kit_sync_manifest_file "$ndir")" ""
wm="$(kit_sync_warn ".claude/skills/kit-one/SKILL.md" "$mdir/.claude/kit.manifest.json" 2>&1)"
case "$wm" in *"no kit.manifest.json"*) echo "FAIL: manifest-backed warning claims a fallback"; fail=1 ;; *"kit-one/SKILL.md"*) echo "ok: manifest-backed warning lists the file, no fallback note" ;; *) echo "FAIL: warning lost the file: $wm"; fail=1 ;; esac
wn="$(kit_sync_warn ".claude/skills/mine/SKILL.md" "" 2>&1)"
case "$wn" in *"no kit.manifest.json"*"path pattern"*) echo "ok: fallback warning says it matched by path pattern" ;; *) echo "FAIL: fallback warning does not say so: $wn"; fail=1 ;; esac
rm -rf "$mdir" "$ndir"

[ "$fail" -eq 0 ] && echo "kit-sync-test: all ok"
exit "$fail"

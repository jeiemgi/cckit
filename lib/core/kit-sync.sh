#!/usr/bin/env bash
# shellcheck shell=bash
# kit-sync.sh — the advisory kit-sync drift check run after a merge (kit-task-pr-merge skill). A
# change to a kit-managed file likely belongs upstream (/kit-contribute); an un-upstreamed change is
# a latent regression the next /kit-update can clobber. Never blocks. Moved here from effort-ops.sh
# when efforts were retired (#678).
#
# Functions:
#   kit_sync_manifest_file [<dir>]      the project's ownership manifest, or nothing
#   kit_sync_managed_filter [<dir>]     stdin: changed paths; stdout: the kit-managed ones
#   kit_sync_warn <files> [<manifest>]  the warning, on stderr
#
# errors: best-effort — every function returns 0; the drift warning is advisory and never blocks.

# .claude/rules/ is matched by BASENAME, not as a directory (#218): init.sh writes a rule only from
# kit/templates/rules/<name>.md, so any other file there is the project's own and no /kit-update can
# touch it. The list is the kit/templates/rules basenames; kit-sync-test.sh fails when they differ.
KIT_SYNC_MANAGED_RE='^(scripts/(lib/|kit$|kit-)|\.claude/(skills|hooks|lib|agents)/|\.claude/rules/(authoring|branch-naming|code-retrieval|communication-style|delegation-brief|design-routing|gate-and-review|issue-lifecycle|knowledge-base|merge-safety|naming-and-ids|plain-language|plan-next|plan-output-format|react-annotate|review-pages|risk-tiered-review|shared-checkout|skill-gaps|task-management|ticket-model)\.md$)'

# kit_sync_manifest_file [<dir>] — the project's ownership manifest (kit-manifest.sh), or nothing:
# `$KIT_MANIFEST` when it names a file, else <dir>/.claude/kit.manifest.json, else the Codex-only
# <dir>/.cckit/kit.manifest.json. Needs jq to be readable; without jq it prints nothing, so the
# caller falls back to the pattern.
kit_sync_manifest_file() {
  local dir="${1:-.}" mf
  command -v jq >/dev/null 2>&1 || return 0
  for mf in "${KIT_MANIFEST:-}" "$dir/.claude/kit.manifest.json" "$dir/.cckit/kit.manifest.json"; do
    [ -n "$mf" ] && [ -f "$mf" ] && { printf '%s\n' "$mf"; return 0; }
  done
  return 0
}

# kit_sync_managed_filter [<dir>] — stdin: changed paths, one per line (relative to the project
# root). stdout: the ones the kit manages (#652). The manifest is the source: a path is kit-managed
# when it is an entry of <dir>'s kit.manifest.json, which is what `init --upgrade` writes — a
# project's own file under `.claude/skills/` is not flagged. With no manifest the path pattern
# KIT_SYNC_MANAGED_RE decides, and kit_sync_warn says so.
kit_sync_managed_filter() {
  local mf; mf="$(kit_sync_manifest_file "${1:-.}")"
  if [ -n "$mf" ]; then
    grep -xF -f <(jq -r '.entries | keys[]' "$mf" 2>/dev/null; echo '//never//') || true
  else
    grep -E "$KIT_SYNC_MANAGED_RE" || true
  fi
}

# kit_sync_warn <files> [<manifest>] — the warning; with no <manifest> (the path-pattern fallback,
# #652) it says so in one more line.
kit_sync_warn() {
  [ -n "${1:-}" ] || return 0
  {
    echo ""
    echo "  ⚠ kit-sync: this merge changed kit-managed files — review for upstream (/kit-contribute):"
    printf '%s\n' "$1" | sed 's/^/     /'
    echo "     kit ⇄ project must stay in sync; an un-upstreamed change can be clobbered by /kit-update."
    if [ -z "${2:-}" ]; then
      echo "     (no kit.manifest.json read: matched by path pattern, so a project-owned file under a kit directory may be listed)"
    fi
  } >&2
}

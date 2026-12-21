#!/usr/bin/env bash
# Create the project's milestones on the repo. Idempotent.
# Reads repo + milestones from .claude/kit.config.json. Run from project root.
# The forge port (E537): every GitHub call goes through forge_* / gh_rest_* (scripts/lib/gh-rest.sh).
# This script ships to projects as scripts/setup-milestones.sh, beside scripts/lib/; in the cckit repo it lives in
# lib/verbs/, beside lib/core/ and lib/forge/ (#602). kit_lib_path (kit-cli.sh) finds a helper in
# either layout; kit-cli.sh itself sits in scripts/lib/ or lib/core/ (#737).
_kit_dir="$(cd "$(dirname "$0")" && pwd)"
case "$_kit_dir" in */lib/verbs) _kit_dir="$(cd "$_kit_dir/.." && pwd)" ;; esac   # scripts/ or lib/
for _kit_cli in "$_kit_dir/lib/kit-cli.sh" "$_kit_dir/core/kit-cli.sh"; do
  # shellcheck source=/dev/null
  [ -f "$_kit_cli" ] && { . "$_kit_cli"; break; }
done
command -v kit_lib_path >/dev/null 2>&1 || { echo "x kit-cli.sh not found beside $0" >&2; exit 1; }
if ! command -v gh_rest_issue_json >/dev/null 2>&1; then
  # shellcheck source=/dev/null
  . "$(kit_lib_path gh-rest.sh)"
fi

set -euo pipefail
source "$(kit_lib_path kit-config.sh)" && load_kit_config

echo "→ Milestones on $KIT_REPO"
existing=$(forge_rest "repos/$KIT_REPO/milestones?state=all" --jq '.[].title' 2>/dev/null || echo "")
while IFS= read -r m; do
  [[ -z "$m" ]] && continue
  if grep -qxF "$m" <<<"$existing"; then
    echo "  • $m (exists)"
  else
    forge_rest "repos/$KIT_REPO/milestones" -f title="$m" >/dev/null && echo "  ✓ $m"
  fi
done <<< "$KIT_MILESTONES"
echo "✓ done"

#!/usr/bin/env bash
# shellcheck shell=bash
# init-defaults-test.sh — the one default set `cckit init` writes (#742: role profiles removed).
#
#   - the default set: the workflow rules, concrete and karpathy-guidelines, no agents, no
#     `profile` or `roles` key, none of the content-work keys, no role: or content kind label;
#   - `--profile <name>` is refused with rc 2;
#   - `--plain-language on|off`: the rule and `plainLanguage.enabled` follow the switch, and
#     `--upgrade` keeps a switch the project turned off;
#   - `--plans markdown` adds the plan-output-format rule; page-design follows tasks.design;
#   - CLAUDE.md names the project's base branch and credits the kit's repository.
# Hermetic: every project is a mktemp directory, gh is a stub that fails, no network.
# Run:  bash lib/verbs/init-defaults-test.sh
# errors: strict — a test runner: rc 1 on any failed assertion
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=/dev/null
. "$ROOT/lib/core/test-env.sh" && test_env_seal
INIT="$ROOT/lib/verbs/init.sh"
fail=0
t()     { if [ "$2" = "$3" ]; then echo "ok: $1"; else echo "FAIL: $1 -> got '[$2]' want '[$3]'"; fail=1; fi; }
has()   { case "$2" in *"$3"*) echo "ok: $1" ;; *) echo "FAIL: $1 -> output lacks '[$3]'"; fail=1 ;; esac; }
hasnt() { case "$2" in *"$3"*) echo "FAIL: $1 -> output has '[$3]'"; fail=1 ;; *) echo "ok: $1" ;; esac; }
command -v jq >/dev/null 2>&1 || { echo "init-defaults-test: jq absent — skipping (dependency-light gate)"; exit 0; }

tmp="$(cd "$(mktemp -d)" && pwd -P)"; trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin"
printf '#!/bin/sh\nexit 1\n' > "$tmp/bin/gh"; chmod +x "$tmp/bin/gh"
export PATH="$tmp/bin:$PATH"
export KIT_INIT_PREFLIGHT=0   # the doctor preflight needs an authenticated gh; this test has none

# init <dir> <args…> — a scaffold-only run: nothing outside <dir>, no question asked.
init() {
  local d="$1"; shift
  bash "$INIT" --target "$d" --no-github --owner-login o --repo o/r "$@" < /dev/null
}
cfg() { jq -c "$2" "$1/.claude/kit.config.json" 2>/dev/null; }

# ── the default set ─────────────────────────────────────────────────────────────────────────────
d="$tmp/default"; mkdir -p "$d"
out="$(init "$d" 2>&1)"; t "default: init exits 0" "$?" "0"
t "default: no profile or roles key"      "$(cfg "$d" '[has("profile"), has("roles")]')" "[false,false]"
t "default: no content-work keys" "$(cfg "$d" '[has("kinds"), has("pr"), has("plainLanguage"), has("tasks")]')" "[false,false,false,false]"
t "default: no project.path key"          "$(cfg "$d" '.project | has("path")')" "false"
t "default: milestones"                   "$(cfg "$d" '.milestones')" '["Backlog","Doing","Done"]'
t "default: no agents"                    "$([ -e "$d/.claude/agents" ] && echo yes || echo no)" "no"
t "default: the skills" "$(ls "$d/.claude/skills" | LC_ALL=C sort | tr '\n' ' ')" "concrete karpathy-guidelines "
t "default: the rules" "$(ls "$d/.claude/rules" | sed 's/\.md$//' | LC_ALL=C sort | tr '\n' ' ')" \
  "authoring branch-naming communication-style gate-and-review issue-lifecycle merge-safety review-pages shared-checkout task-management ticket-model "
md="$(cat "$d/CLAUDE.md")"
hasnt "default CLAUDE.md: no unrendered placeholder" "$md" "{{"
hasnt "default CLAUDE.md: names no profile" "$md" "profile"
has   "default CLAUDE.md: credits the kit's repository" "$md" "[cckit](https://github.com/jeiemgi/cckit)"
has   "default CLAUDE.md: GitHub issues are the source of truth" "$md" "**Source of truth:** GitHub issues"
hasnt "default task-management: no roles section" "$(cat "$d/.claude/rules/task-management.md")" "## Roles"
has   "default next steps: the label scripts" "$out" "./scripts/setup-labels.sh && ./scripts/setup-milestones.sh"
labels="$( cd "$d" && KIT_LABELS_LIST=1 bash "$ROOT/lib/verbs/setup-labels.sh" 2>/dev/null )"
t "default: no content kind label" "$(printf '%s\n' "$labels" | grep -c -E '^kind:(post|campaign|brand|research)	')" "0"
t "default: no role label"         "$(printf '%s\n' "$labels" | grep -c '^role:')" "0"
bad="$(init "$tmp/refused" --profile software 2>&1)"; t "--profile is refused with rc 2" "$?" "2"
has "--profile refusal says why" "$bad" "--profile was removed"
t "--profile refusal wrote nothing" "$([ -e "$tmp/refused/.claude" ] && echo yes || echo no)" "no"
pl="$tmp/plans"; mkdir -p "$pl"
init "$pl" --plans markdown >/dev/null 2>&1
t "--plans markdown adds plan-output-format" "$([ -f "$pl/.claude/rules/plan-output-format.md" ] && echo yes || echo no)" "yes"
t "default: no plan-output-format" "$([ -e "$d/.claude/rules/plan-output-format.md" ] && echo yes || echo no)" "no"
bb="$tmp/base"; mkdir -p "$bb"
KIT_BASE_BRANCH=develop init "$bb" >/dev/null 2>&1
has   "CLAUDE.md names the project's base branch" "$(cat "$bb/CLAUDE.md")" 'lands on `develop` through a Pull Request'
hasnt "CLAUDE.md does not say main when the base is develop" "$(cat "$bb/CLAUDE.md")" '`main`'

# ── the plain-language switch ───────────────────────────────────────────────────────────────────
p="$tmp/plain"; mkdir -p "$p"
init "$p" --plain-language on >/dev/null 2>&1; t "plain on: init exits 0" "$?" "0"
t "plain on: plainLanguage.enabled is true" "$(cfg "$p" '.plainLanguage.enabled')" "true"
t "plain on: the rule is installed" "$([ -f "$p/.claude/rules/plain-language.md" ] && echo yes)" "yes"
rule="$(cat "$p/.claude/rules/plain-language.md" 2>/dev/null)"
hasnt "plain on: the rule has no unrendered placeholder" "$rule" "{{"
has "plain on: the rule names this project's config" "$rule" '`.claude/kit.config.json`'
has "plain on: the rule says draft, review, approve" "$rule" "Say draft, review, approve."
dry="$(init "$tmp/plain-dry" --plain-language on --dry-run 2>&1)"
has "plain on: the dry run plans the rule" "$dry" ".claude/rules/plain-language.md"
has "plain on: the dry run says so" "$dry" "Wording : plain language"

# --upgrade keeps a switch the project turned off: the rule is not written back.
jq '.plainLanguage.enabled = false | .kitVersion = "0.0.1"' "$p/.claude/kit.config.json" > "$tmp/cfg.new" \
  && mv "$tmp/cfg.new" "$p/.claude/kit.config.json"
rm -f "$p/.claude/rules/plain-language.md"
CLAUDE_PLUGIN_ROOT="$ROOT" bash "$INIT" --upgrade --target "$p" --force >/dev/null 2>&1 < /dev/null; t "upgrade exits 0" "$?" "0"
t "upgrade: a switch turned off stays off"  "$(cfg "$p" '.plainLanguage.enabled')" "false"
t "upgrade: the rule is not written back"   "$([ -e "$p/.claude/rules/plain-language.md" ] && echo yes || echo no)" "no"
# …and re-adds the rule to a project whose switch is on and whose rule file went missing.
jq '.plainLanguage.enabled = true | .kitVersion = "0.0.1"' "$p/.claude/kit.config.json" > "$tmp/cfg.new" \
  && mv "$tmp/cfg.new" "$p/.claude/kit.config.json"
CLAUDE_PLUGIN_ROOT="$ROOT" bash "$INIT" --upgrade --target "$p" --force >/dev/null 2>&1 < /dev/null
t "upgrade: a switch that is on restores a missing rule" "$([ -f "$p/.claude/rules/plain-language.md" ] && echo yes || echo no)" "yes"
# page-design follows tasks.design the same way (#504): absent from a content project, added by an
# upgrade once the project config sets the key.
t "no page-design without tasks.design" "$([ -e "$p/.claude/skills/page-design" ] && echo yes || echo no)" "no"
jq '.tasks.design = true | .kitVersion = "0.0.1"' "$p/.claude/kit.config.json" > "$tmp/cfg.new" \
  && mv "$tmp/cfg.new" "$p/.claude/kit.config.json"
CLAUDE_PLUGIN_ROOT="$ROOT" bash "$INIT" --upgrade --target "$p" --force >/dev/null 2>&1 < /dev/null
t "upgrade: tasks.design adds the page-design skill" "$([ -f "$p/.claude/skills/page-design/SKILL.md" ] && echo yes || echo no)" "yes"
t "upgrade: tasks.design is kept" "$(cfg "$p" '.tasks.design')" "true"

# #487: every state `cckit task list` can print has a plain wording in the rule.
jq '.plainLanguage.enabled = true | .kitVersion = "0.0.1"' "$p/.claude/kit.config.json" > "$tmp/cfg.new" && mv "$tmp/cfg.new" "$p/.claude/kit.config.json"
rule="$(cat "$p/.claude/rules/plain-language.md")"
for st in draft todo shared doing review 'done' dropped; do
  has "plain-language: names the task state $st" "$rule" "\`$st\`"
done
has "plain-language: says what the draft state is" "$rule" "nobody has started the task and it is not on the shared list"

[ "$fail" -eq 0 ] && echo "ALL OK (init defaults)" || echo "init defaults: FAILURES"
exit "$fail"

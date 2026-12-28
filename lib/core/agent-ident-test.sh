#!/usr/bin/env bash
# agent-ident-test.sh — agent_ident_hit names an AI agent's git identity and nothing else (#833).
# Run: bash lib/core/agent-ident-test.sh
# errors: strict — a test runner: rc 1 on any failed assertion
set -u
LIB="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=agent-ident.sh
. "$LIB/agent-ident.sh"
fail=0
hit() { if agent_ident_hit "$1"; then echo "ok: hit: $1"; else echo "FAIL: expected a hit: $1"; fail=1; fi; }
miss() { if agent_ident_hit "$1"; then echo "FAIL: expected no hit: $1"; fail=1; else echo "ok: miss: $1"; fi; }
hit  "Claude noreply@anthropic.com"
hit  "Grok grok@x.ai"
hit  "codex codex@openai.com"
hit  "Copilot 198982749+Copilot@users.noreply.github.com"
hit  "cursoragent cursor@cursor.com"
miss "Ana ana@example.com"
miss "GitHub noreply@github.com"
miss "jeiemgi 16458560+jeiemgi@users.noreply.github.com"
miss "Claudette Smith claudette@example.com"
miss "dependabot[bot] 49699333+dependabot[bot]@users.noreply.github.com"
out="$(printf 'aaaaaaa|Ana|ana@example.com|GitHub|noreply@github.com\nbbbbbbb|Claude|noreply@anthropic.com|Ana|ana@example.com\n' | agent_ident_offenders)"; rc=$?
[ "$rc" = 1 ] && echo "ok: offenders rc 1" || { echo "FAIL: offenders rc $rc"; fail=1; }
[ "$out" = "  bbbbbbb author 'Claude <noreply@anthropic.com>' names an agent" ] && echo "ok: one offender line" || { echo "FAIL: offenders out [$out]"; fail=1; }
printf 'aaaaaaa|Ana|ana@example.com|Ana|ana@example.com\n' | agent_ident_offenders >/dev/null && echo "ok: clean rc 0" || { echo "FAIL: clean refused"; fail=1; }
[ "$fail" -eq 0 ] && echo "agent-ident: all passed" || echo "agent-ident: FAILURES"
exit "$fail"

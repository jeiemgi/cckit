#!/usr/bin/env bash
# ask-routes-test.sh — spoken requests route to cckit verbs (#765).
#
# The person asks in their own words. The agent runs the verb. This test keeps that map:
# every route names a verb in verbs.tsv, every English phrase is in AGENTS.md and
# what-to-ask.mdx, every Spanish phrase is in the Spanish twin.
# Run:  bash lib/core/ask-routes-test.sh
# errors: strict — a test runner: rc 1 on any failed assertion
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
fail=0
t() { if [ "$2" = "$3" ]; then echo "ok: $1"; else echo "FAIL: $1 -> got '[$2]' want '[$3]'"; fail=1; fi; }
has() { case "$2" in *"$3"*) echo "ok: $1" ;; *) echo "FAIL: $1 -> missing '$3'"; fail=1 ;; esac; }

ROUTES="$ROOT/lib/core/ask-routes.tsv"
# shellcheck source=/dev/null
. "$ROOT/lib/core/verbs.sh"

[ -f "$ROUTES" ] || { echo "FAIL: missing $ROUTES"; exit 1; }

verbs=" $(verbs_names verb default | tr '\n' ' ') "
rows=0
bad_verb=""
missing_en=""
missing_es=""
missing_agents=""
agents="$(cat "$ROOT/AGENTS.md")"
en="$(cat "$ROOT/docs-site/src/content/docs/what-to-ask.mdx")"
es="$(cat "$ROOT/docs-site/src/content/docs/es/what-to-ask.mdx")"

while IFS=$'\t' read -r phrase lang verb; do
  case "$phrase" in '' | '#'*) continue ;; esac
  rows=$((rows + 1))
  case "$verbs" in *" $verb "*) ;; *) bad_verb="$bad_verb $verb" ;; esac
  case "$agents" in *"$phrase"*) ;; *) missing_agents="$missing_agents [$phrase]" ;; esac
  if [ "$lang" = en ]; then
    case "$en" in *"$phrase"*) ;; *) missing_en="$missing_en [$phrase]" ;; esac
  elif [ "$lang" = es ]; then
    case "$es" in *"$phrase"*) ;; *) missing_es="$missing_es [$phrase]" ;; esac
  else
    echo "FAIL: unknown lang '$lang' for '$phrase'"
    fail=1
  fi
done < "$ROUTES"

t "ask-routes has rows" "$([ "$rows" -gt 0 ] && echo yes)" "yes"
t "every route names a verb" "$bad_verb" ""
t "every phrase is in AGENTS.md" "$missing_agents" ""
t "every English phrase is on What to ask" "$missing_en" ""
t "every Spanish phrase is on Qué pedirle" "$missing_es" ""

has "AGENTS.md says the person speaks" "$agents" "The person speaks"
has "What to ask names a verb, not a skill column" "$en" "The agent runs"
has "Qué pedirle names a verb" "$es" "El agente corre"

# A dropped phrase fails: the checker sees a page that lost "open the PR".
fx="$(mktemp -d)"; trap 'rm -rf "$fx"' EXIT
mkdir -p "$fx/docs-site/src/content/docs/es" "$fx/lib/core"
cp "$ROUTES" "$fx/lib/core/ask-routes.tsv"
cp "$ROOT/AGENTS.md" "$fx/AGENTS.md"
printf '%s\n' 'The agent runs' > "$fx/docs-site/src/content/docs/what-to-ask.mdx"
cp "$ROOT/docs-site/src/content/docs/es/what-to-ask.mdx" "$fx/docs-site/src/content/docs/es/what-to-ask.mdx"
# Re-run the English check against the fixture page by grepping the same way.
en_fx="$(cat "$fx/docs-site/src/content/docs/what-to-ask.mdx")"
dropped=0
while IFS=$'\t' read -r phrase lang verb; do
  case "$phrase" in '' | '#'*) continue ;; esac
  [ "$lang" = en ] || continue
  case "$en_fx" in *"$phrase"*) ;; *) dropped=1 ;; esac
done < "$ROUTES"
t "a What-to-ask page that lost its phrases fails the check" "$dropped" "1"

exit "$fail"

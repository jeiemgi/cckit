#!/usr/bin/env bash
# docs-i18n-parity-test.sh — the Spanish docs keep up with the English ones.
#
#   1. Every page docs-site/src/i18n-parity.txt lists has a Spanish copy under es/ at the same path.
#   2. Each Spanish page carries `sourceHash:`, the hash of the English page it translates. When the
#      English page changes, the hash no longer matches and this test fails until the Spanish page is
#      updated and stamped again:  bash lib/core/docs-i18n-parity-test.sh --stamp <es page>
#   3. Both copies have the same shape: as many `## ` headings, <Prompt> boxes and <Aside> callouts.
#   4. A Spanish page links to Spanish pages: every internal link starts with /es/.
#   5. docs-site/src/content/i18n/en.json and es.json carry the same keys.
#
# Network-free. The rule: docs-site/PROMPTS.md § Spanish parity.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DOCS="$ROOT/docs-site/src/content/docs"
LIST="$ROOT/docs-site/src/i18n-parity.txt"

hash_of() { shasum -a 256 "$1" | cut -c1-12; }

if [ "${1:-}" = "--stamp" ]; then
  es="${2:?usage: --stamp <path to a page under docs-site/src/content/docs/es/>}"
  rel="${es#*content/docs/es/}"
  en="$DOCS/$rel"
  [ -f "$en" ] || { echo "no English page for $es ($en)"; exit 2; }
  h="$(hash_of "$en")"
  if grep -q '^sourceHash:' "$es"; then
    perl -0pi -e "s/^sourceHash:.*\$/sourceHash: $h/m" "$es"
  else
    perl -0pi -e "s/\\A---\\n/---\\nsourceHash: $h\\n/" "$es"
  fi
  echo "stamped $es with $h"
  exit 0
fi

fail=0
checked=0
bad() { echo "BAD $*"; fail=1; }
count() { grep -cE -- "$1" "$2" 2>/dev/null || true; }

pages=()
while IFS= read -r line; do
  case "$line" in '' | '#'*) continue ;; esac
  for f in "$DOCS"/$line; do
    [ -f "$f" ] && pages+=("${f#"$DOCS"/}")
  done
done < "$LIST"
[ "${#pages[@]}" -gt 0 ] || bad "i18n-parity.txt matches no page"

for rel in "${pages[@]}"; do
  en="$DOCS/$rel"
  es="$DOCS/es/$rel"
  checked=$((checked + 1))
  if [ ! -f "$es" ]; then
    bad "$rel has no Spanish copy (es/$rel)"
    continue
  fi
  want="$(hash_of "$en")"
  got="$(sed -n 's/^sourceHash:[[:space:]]*//p' "$es" | head -1)"
  [ "$got" = "$want" ] || bad "es/$rel is behind its English page (sourceHash ${got:-missing}, English is $want): update it, then --stamp it"
  for pat in '^## ' '<Prompt>' '<Aside'; do
    a="$(count "$pat" "$en")"
    b="$(count "$pat" "$es")"
    [ "$a" = "$b" ] || bad "$rel: '$pat' appears $a times in English and $b in Spanish"
  done
  links="$(grep -oE '\]\(/[^)]*\)|href="/[^"]*"' "$es" | grep -vE '\]\(/es/|href="/es/' || true)"
  [ -z "$links" ] || bad "es/$rel links to English pages: $(echo "$links" | tr '\n' ' ')"
done

if command -v jq >/dev/null 2>&1; then
  k_en="$(jq -r 'keys[]' "$ROOT/docs-site/src/content/i18n/en.json" | sort)"
  k_es="$(jq -r 'keys[]' "$ROOT/docs-site/src/content/i18n/es.json" | sort)"
  diff_keys="$(diff <(echo "$k_en") <(echo "$k_es") | grep -E '^[<>]' || true)"
  [ -z "$diff_keys" ] || bad "en.json and es.json keys differ: $(echo "$diff_keys" | tr '\n' ' ')"
else
  echo "SKIP: jq not available — UI string keys not compared"
fi

echo "pages checked: $checked"
[ "$fail" = 0 ] && echo "ALL OK (i18n parity)"
exit "$fail"

#!/usr/bin/env bash
# desk-wait.sh <card_id> [--max-seconds N] - waits for a person to answer a review desk card.
# Needs bash, curl, DESK_URL (the desk's address) and DESK_TOKEN (an agent token or an ID token).
# Exit: 0 answered (prints the card and its answers as JSON), 1 the desk refused, 2 usage,
#       3 the card was closed without an answer, 4 --max-seconds passed, 5 the desk is down.
set -uo pipefail

usage() {
  echo "usage: DESK_URL=... DESK_TOKEN=... desk-wait.sh <card_id> [--max-seconds N]" >&2
  exit 2
}

card=""
max=""
while [ $# -gt 0 ]; do
  case "$1" in
    --max-seconds) [ $# -ge 2 ] || usage; max="$2"; shift 2 ;;
    -*) usage ;;
    *) [ -z "$card" ] || usage; card="$1"; shift ;;
  esac
done
[[ "$card" =~ ^[A-Za-z0-9-]+$ ]] || usage
[ -z "$max" ] || [[ "$max" =~ ^[1-9][0-9]*$ ]] || usage
[ -n "${DESK_URL:-}" ] || usage
[ -n "${DESK_TOKEN:-}" ] || usage

url="${DESK_URL%/}/api/cards/$card/wait"
out="$(mktemp)"
trap 'rm -f "$out"' EXIT
backoff=1
failures=0
SECONDS=0

# Exits 5 unless GET /api/health (no token) says ok within 5 seconds.
check_health() {
  local code
  : >"$out"
  code="$(curl -sS -o "$out" -w '%{http_code}' --max-time 5 "${DESK_URL%/}/api/health" 2>/dev/null)" || code=000
  if [ "$code" != 200 ] || ! grep -q '"ok":true' "$out"; then
    echo "desk-wait: the desk is down (health answered $code); try again later" >&2
    exit 5
  fi
}

check_health

while :; do
  wait=25
  if [ -n "$max" ]; then
    left=$((max - SECONDS))
    [ "$left" -gt 0 ] || exit 4
    [ "$left" -ge "$wait" ] || wait="$left"
  fi
  : >"$out"
  # The token goes in on stdin, so it never shows in the process list.
  status="$(printf 'header = "Authorization: Bearer %s"\n' "$DESK_TOKEN" |
    curl -sS -K - -o "$out" -w '%{http_code}' --max-time "$((wait + 10))" "$url?timeout=$wait" 2>/dev/null)" || status=000
  case "$status" in
    200)
      cat "$out"
      echo
      # Quotes inside a JSON string are escaped, so this matches only the card's own empty list.
      grep -q '"answers":\[\]' "$out" && exit 3
      exit 0
      ;;
    204)
      backoff=1
      failures=0
      ;;
    000 | 429 | 5??)
      # A 429 comes from a desk that is up, so it does not count.
      [ "$status" = 429 ] || failures=$((failures + 1))
      if [ "$failures" -ge 3 ]; then
        check_health
        failures=0
      fi
      pause="$backoff"
      if [ -n "$max" ]; then
        left=$((max - SECONDS))
        [ "$left" -gt 0 ] || exit 4
        [ "$left" -ge "$pause" ] || pause="$left"
      fi
      sleep "$pause"
      backoff=$((backoff * 2))
      [ "$backoff" -le 30 ] || backoff=30
      ;;
    *)
      echo "desk-wait: the desk answered $status: $(cat "$out")" >&2
      exit 1
      ;;
  esac
done

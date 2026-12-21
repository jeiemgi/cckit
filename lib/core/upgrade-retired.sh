#!/usr/bin/env bash
# shellcheck shell=bash
# upgrade-retired.sh — find, list and (after a yes) retire the installed copies a cckit version
# removed or merged (#737). The rows live in ONE manifest, kit/upgrade.json (`upgrade.retired`), so
# a later cleanup adds a row there, not code here.
#
#   upgrade_retired_scan <target> <kit-root> [install-manifest]
#     one TSV line per row that applies to <target>:
#       <state> <index> <kind> <path> <replacedBy> <detail>
#     state  clean   an unmodified kit copy (or a permission line): retired on a yes
#            edited  the project changed the file: listed, kept unless the person picks it
#   upgrade_retired_apply <target> <kit-root> <index>      apply one row
#   upgrade_retired_run <target> <kit-root> <install-manifest> <yes 0|1> <tty 0|1>
#     the upgrade step: list every row, then apply the clean ones after one confirmation on a
#     terminal (or with yes=1), and ask once per edited file on a terminal. With neither, it only
#     lists. Prints nothing when no row applies.
#
# Whether a copy is unmodified is hook_refresh_state's verdict (lib/core/hook-refresh.sh): the hash
# the install manifest recorded, or an earlier version of the row's `template` in the kit's history.
# errors: best-effort — a row that cannot be applied is reported and left as it was; rc 0
# Requires jq and perl. bash 3.2 + zsh compatible.

_ur_self="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd)"
command -v hook_refresh_state >/dev/null 2>&1 || . "$_ur_self/hook-refresh.sh"
unset _ur_self

_ur_manifest() { printf '%s/kit/upgrade.json' "$1"; }

# _ur_row <kit-root> <index> <field> — one field of one row ("" when absent).
_ur_row() { jq -r --argjson i "$2" --arg f "$3" '.retired[$i][$f] // ""' "$(_ur_manifest "$1")" 2>/dev/null; }

# _ur_state <target> <kit-root> <index> <install-manifest> — clean | edited for a file row.
_ur_state() {
  local rel tpl st
  rel="$(_ur_row "$2" "$3" path)"; tpl="$(_ur_row "$2" "$3" template)"
  [ -n "$tpl" ] && tpl="$2/$tpl" || tpl="/dev/null"
  st="$(hook_refresh_state "$1/$rel" "$tpl" "$2" "${4:-}" "$rel")"
  case "$st" in current|refresh) echo clean ;; *) echo edited ;; esac
}

upgrade_retired_scan() {  # <target> <kit-root> [install-manifest]
  local target="$1" root="$2" mf="${3:-}" man n i kind rel f re hits
  man="$(_ur_manifest "$root")"
  [ -f "$man" ] && command -v jq >/dev/null 2>&1 || return 0
  n="$(jq '.retired | length' "$man" 2>/dev/null || echo 0)"
  i=0
  while [ "$i" -lt "$n" ]; do
    kind="$(_ur_row "$root" "$i" kind)"; rel="$(_ur_row "$root" "$i" path)"; f="$target/$rel"
    if [ -f "$f" ]; then
      case "$kind" in
        file)
          printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$(_ur_state "$target" "$root" "$i" "$mf")" "$i" file "$rel" \
            "$(_ur_row "$root" "$i" replacedBy)" "remove the file" ;;
        text)
          if grep -qF -- "$(_ur_row "$root" "$i" from)" "$f" 2>/dev/null; then
            printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$(_ur_state "$target" "$root" "$i" "$mf")" "$i" text "$rel" \
              "$(_ur_row "$root" "$i" replacedBy)" "$(_ur_row "$root" "$i" from) -> $(_ur_row "$root" "$i" to)"
          fi ;;
        permission)
          re="$(_ur_row "$root" "$i" match)"
          hits="$(jq -r --arg re "$re" '[.permissions.allow[]? | strings | select(test($re))] | join(", ")' "$f" 2>/dev/null)"
          if [ -n "$hits" ]; then
            printf '%s\t%s\t%s\t%s\t%s\t%s\n' clean "$i" permission "$rel" \
              "$(_ur_row "$root" "$i" replacedBy)" "$hits -> $(_ur_row "$root" "$i" to | sed 's/^$/(removed)/')"
          fi ;;
      esac
    fi
    i=$((i + 1))
  done
}

upgrade_retired_apply() {  # <target> <kit-root> <index>
  local target="$1" root="$2" i="$3" kind rel f tmp d
  kind="$(_ur_row "$root" "$i" kind)"; rel="$(_ur_row "$root" "$i" path)"; f="$target/$rel"
  [ -f "$f" ] || return 0
  case "$kind" in
    file)
      rm -f "$f" || return 1
      # A skill or agent folder left empty goes too (#742); a folder that still holds a file stays.
      d="$(dirname "$f")"
      while [ "$d" != "$target" ] && rmdir "$d" 2>/dev/null; do d="$(dirname "$d")"; done ;;
    text)
      FROM="$(_ur_row "$root" "$i" from)" TO="$(_ur_row "$root" "$i" to)" \
        perl -pi -e 's/\Q$ENV{FROM}\E/$ENV{TO}/g' "$f" ;;
    permission)
      tmp="$(mktemp)" || return 1
      if jq --arg re "$(_ur_row "$root" "$i" match)" --arg to "$(_ur_row "$root" "$i" to)" '
          (.permissions.allow // []) as $a
          | [$a[] | select((type == "string" and test($re)) | not)] as $kept
          | .permissions.allow = ($kept + (if $to != "" and ($kept | index($to)) == null then [$to] else [] end))
        ' "$f" > "$tmp" 2>/dev/null; then
        cat "$tmp" > "$f"; rm -f "$tmp"
      else
        rm -f "$tmp"; return 1
      fi ;;
    *) return 1 ;;
  esac
}

upgrade_retired_run() {  # <target> <kit-root> <install-manifest> <yes> <tty>
  local target="$1" root="$2" mf="$3" yes="${4:-0}" tty="${5:-0}" rows st i kind rel by det nclean=0 ans
  rows="$(upgrade_retired_scan "$target" "$root" "$mf")"
  [ -n "$rows" ] || return 0
  echo ""
  echo "  Retired by this kit version — each with what replaces it:"
  while IFS="$(printf '\t')" read -r st i kind rel by det <&3; do
    [ -n "$st" ] || continue
    printf '    - %s  (%s: %s) -> %s%s\n' "$rel" "$kind" "$det" "$by" \
      "$([ "$st" = edited ] && echo '  · edited by the project: kept unless you pick it')"
    [ "$st" = clean ] && nclean=$((nclean + 1))
  done 3<<EOF
$rows
EOF
  if [ "$nclean" -gt 0 ]; then
    ans=n
    if [ "$yes" = 1 ]; then ans=y
    elif [ "$tty" = 1 ]; then
      printf '  Apply the %s unmodified item(s) above? [y/N] ' "$nclean"; IFS= read -r ans || ans=n
    fi
    case "$ans" in
      y|Y|yes|YES)
        while IFS="$(printf '\t')" read -r st i kind rel by det <&3; do
          [ "$st" = clean ] || continue
          if upgrade_retired_apply "$target" "$root" "$i"; then echo "    ✓ retired: $rel ($kind)"
          else echo "    ! could not retire $rel ($kind) — left as it was"; fi
        done 3<<EOF
$rows
EOF
        ;;
      *) echo "  Nothing retired: confirm on a terminal, or run again with --yes." ;;
    esac
  fi
  while IFS="$(printf '\t')" read -r st i kind rel by det <&3; do
    [ "$st" = edited ] || continue
    ans=n
    if [ "$tty" = 1 ]; then
      printf '  %s was edited by the project. Apply "%s" anyway? [y/N] ' "$rel" "$det"; IFS= read -r ans || ans=n
    fi
    case "$ans" in
      y|Y|yes|YES) upgrade_retired_apply "$target" "$root" "$i" && echo "    ✓ retired: $rel ($kind, picked)" ;;
      *) echo "    = kept: $rel (edited by the project)" ;;
    esac
  done 3<<EOF
$rows
EOF
  return 0
}

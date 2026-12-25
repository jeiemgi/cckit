#!/usr/bin/env bash
# shellcheck shell=bash
# forge-target.sh — the repository a forge-writing verb may act on (#703).
# The target comes from the project config. The working folder must exist; a write may proceed
# when any remote of the folder resolves to the target repository (names compare without case).
# A missing folder, or a folder whose remotes all name other repositories, is refused, naming
# both when both are known. One function, so a new write verb inherits the check from the dispatcher.
#
#   kit_cwd_present                 rc 0 iff the working folder still exists
#   kit_config_repo [cfg]           github.repo from a config file
#   kit_folder_repo [dir]           owner/name of the folder: origin, else another remote, else its project config
#   kit_folder_matches_target <repo> [dir]
#                                   rc 0 when no remote is a repository identity, or any remote matches repo
#   kit_forge_writes <verb> [args]  rc 0 when this invocation writes to the forge
#   kit_forge_write_verbs           one forge-writing verb per line (the table-driven test reads this)
#   kit_forge_target_check <verb>   rc 0 when the write may proceed; rc 1 with one line on stderr
# errors: strict — a refused write is rc 1 with its one line on stderr
# bash 3.2 + zsh compatible.

if ! command -v kit_config_find >/dev/null 2>&1; then
  if [ -n "${BASH_SOURCE:-}" ]; then _ft_self="${BASH_SOURCE[0]}"
  elif [ -n "${ZSH_VERSION:-}" ]; then eval '_ft_self="${(%):-%x}"'
  else _ft_self="$0"; fi
  # shellcheck source=/dev/null
  . "$(cd "$(dirname "$_ft_self")" && pwd)/config-path.sh"
  unset _ft_self
fi

kit_cwd_present() {
  [ -d . ] || return 1
  pwd >/dev/null 2>&1 || return 1
  return 0
}

kit_config_repo() {
  local cfg="${1:-${KIT_CONFIG:-}}" repo
  [ -n "$cfg" ] && [ -f "$cfg" ] || return 1
  command -v jq >/dev/null 2>&1 || return 1
  repo="$(jq -r '.github.repo // empty' "$cfg" 2>/dev/null || true)"
  [ -n "$repo" ] && [ "$repo" != null ] || return 1
  printf '%s' "$repo"
}

# owner/name from a remote URL, or empty. A local path remote is not a repository identity.
_ft_slug_from_url() {
  local url="$1" slug
  [ -n "$url" ] || return 1
  url="${url%.git}"; url="${url%/}"
  case "$url" in
    git@*:*) slug="${url#*:}" ;;
    *://*)   slug="${url#*://}"; slug="${slug#*/}" ;;
    *) return 1 ;;
  esac
  case "$slug" in
    */*/*|""|/*) return 1 ;;
    */*) printf '%s' "$slug"; return 0 ;;
  esac
  return 1
}

# GitHub owner and repo names are case-insensitive.
_ft_repo_eq() {
  local a b
  a="$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')"
  b="$(printf '%s' "$2" | tr '[:upper:]' '[:lower:]')"
  [ -n "$a" ] && [ "$a" = "$b" ]
}

# owner/name of each remote that resolves to a repository, one per line.
_ft_folder_remotes() {
  local dir="${1:-.}" name url slug
  git -C "$dir" rev-parse --is-inside-work-tree >/dev/null 2>&1 || return 1
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    url="$(git -C "$dir" remote get-url "$name" 2>/dev/null || true)"
    if slug="$(_ft_slug_from_url "$url")"; then
      printf '%s\n' "$slug"
    fi
  done <<EOF
$(git -C "$dir" remote 2>/dev/null || true)
EOF
}

kit_folder_repo() {
  local dir="${1:-.}" url slug cfg
  url="$(git -C "$dir" remote get-url origin 2>/dev/null || true)"
  if slug="$(_ft_slug_from_url "$url")"; then
    printf '%s' "$slug"
    return 0
  fi
  while IFS= read -r slug; do
    [ -n "$slug" ] || continue
    printf '%s' "$slug"
    return 0
  done <<EOF
$(_ft_folder_remotes "$dir")
EOF
  cfg="$(kit_config_find "$dir" 2>/dev/null || true)"
  [ -n "$cfg" ] || return 1
  kit_config_repo "$cfg"
}

# rc 0 when the folder has no repository remote, or when any remote matches target.
# rc 1 when the folder has at least one repository remote and none of them is the target.
kit_folder_matches_target() {
  local target="$1" dir="${2:-.}" slug found=0
  [ -n "$target" ] || return 1
  while IFS= read -r slug; do
    [ -n "$slug" ] || continue
    found=1
    if _ft_repo_eq "$slug" "$target"; then
      return 0
    fi
  done <<EOF
$(_ft_folder_remotes "$dir")
EOF
  [ "$found" -eq 0 ]
}

# Verbs whose job is a forge write: issues, pull requests, merges, closes, comments, labels, board,
# milestones. `task` writes only on share/finish; `agent` writes only on receipt; `watch` writes
# only with --merge; `plan` writes only on sprint open/close; `page` writes only on answer.
# `start --detach` opens a read-only worktree and writes nothing to GitHub (#812).
kit_forge_writes() {
  local verb="${1:-}"
  shift || true
  case "$verb" in
    new|pr|merge|close|hotfix) return 0 ;;
    start)
      case " $* " in *" --detach "*) return 1 ;; esac
      return 0 ;;
    task)
      case "${1:-}" in share|finish) return 0 ;; esac
      return 1 ;;
    agent)
      [ "${1:-}" = receipt ] && return 0
      return 1 ;;
    watch)
      case " $* " in *" --merge "*) return 0 ;; esac
      return 1 ;;
    plan)
      [ "${1:-}" = sprint ] || return 1
      case "${2:-}" in open|close) return 0 ;; esac
      return 1 ;;
    page)
      [ "${1:-}" = answer ] && return 0
      return 1 ;;
  esac
  return 1
}

kit_forge_write_verbs() {
  printf '%s\n' new pr merge close hotfix start task agent watch plan page
}

kit_forge_target_check() {
  local verb="${1:-${CCKIT_VERB:-cckit}}"
  local target folder here
  here="${PWD:-unknown}"

  if ! kit_cwd_present; then
    target="$(kit_config_repo "${KIT_CONFIG:-}" 2>/dev/null || true)"
    if [ -n "$target" ]; then
      printf 'cckit %s: working folder is missing (%s); refusing to write to %s\n' "$verb" "$here" "$target" >&2
    else
      printf 'cckit %s: working folder is missing (%s)\n' "$verb" "$here" >&2
    fi
    return 1
  fi

  target="$(kit_config_repo "${KIT_CONFIG:-}" 2>/dev/null || true)"
  folder="$(kit_folder_repo . 2>/dev/null || true)"

  # The dispatcher fell back to cckit's own config: this folder is not a kit project.
  if [ "${KIT_CONFIG_FALLBACK:-}" = 1 ]; then
    if [ -n "$folder" ] && [ -n "$target" ] && ! _ft_repo_eq "$folder" "$target"; then
      printf 'cckit %s: working folder belongs to %s, project config is %s\n' "$verb" "$folder" "$target" >&2
    elif [ -n "$target" ]; then
      printf 'cckit %s: no project config in this folder; refusing to write to %s\n' "$verb" "$target" >&2
    else
      printf 'cckit %s: no project config in this folder\n' "$verb" >&2
    fi
    return 1
  fi

  if [ -z "$target" ]; then
    printf 'cckit %s: project config names no repository\n' "$verb" >&2
    return 1
  fi

  if ! kit_folder_matches_target "$target" .; then
    printf 'cckit %s: working folder belongs to %s, project config is %s\n' "$verb" "$folder" "$target" >&2
    return 1
  fi
  return 0
}

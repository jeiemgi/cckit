#!/usr/bin/env bash
# worktree-start.sh — the canonical "start a worktree for an issue" git-mechanic.
#
# Family 1 of kit-engine-boundary.md (rule #1/#2): one bash home for the op, consumed by the
# kit-task-start skill, scripts/orchestrate.sh, and `kit task start`. No second implementation.
#
#   wt_start [--force] <issue-number|E<n>|E<n>.<step>> [slug-override]
#     A token resolves first: E<n> is issue n, E<n>.<step> the effort's sub at that step.
#     Refuses (rc 1, before any fetch / branch / worktree) when another LIVE session already holds
#     the issue's claim in <git-common-dir>/kit-sessions (session-registry.sh). `--force` or
#     KIT_FORCE=1 starts anyway and takes the claim over.
#     stdout: "<worktree-path>|<branch>|<issue-number>"   (one line, machine-readable)
#     stderr: human progress
#     returns: 0 on success (created or reused), 1 on failure before the worktree exists.
#     A board or GraphQL step after the worktree exists prints one notice and still returns 0 (#813).
#   wt_start --detach <ref>
#     A detached, bootstrapped worktree at <ref>, with no branch, no claim and no board change
#     (#700). stdout: "<worktree-path>|-|<ref>"
#
# Requires: gh, jq, git, scripts/lib/gh-project.sh (board update). bash 3.2 compatible.
# errors: strict — rc 1 on failure; a half-made worktree is never reported as ready

# The GitHub transport switch (#396): rest mode routes the gh calls below through gh-rest.sh.
# The forge port (E537): every GitHub call goes through forge_* / gh_rest_* (scripts/lib/gh-rest.sh).
if ! command -v gh_rest_issue_json >/dev/null 2>&1; then
  # shellcheck source=/dev/null
  . "$(_d="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"; [ -f "$_d/gh-rest.sh" ] || _d="$_d/../forge"; printf %s "$_d/gh-rest.sh")"
fi

if ! command -v cckit_gh_rest >/dev/null 2>&1; then
  _ghr_lib="$(_d="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd)"; [ -f "$_d/gh-rest.sh" ] || _d="$_d/../forge"; printf %s "$_d/gh-rest.sh")"
  # shellcheck source=/dev/null
  [ -f "$_ghr_lib" ] && . "$_ghr_lib"
  unset _ghr_lib
fi
command -v cckit_gh_rest >/dev/null 2>&1 || cckit_gh_rest() { return 1; }

# The claims registry (#384). Guarded: a project scaffolded before session-registry.sh shipped has
# worktree-start.sh without it, and there wt_start runs with no claim check rather than failing.
if ! command -v sreg_claim >/dev/null 2>&1; then
  _sr_lib="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd)/session-registry.sh"
  # shellcheck source=/dev/null
  [ -f "$_sr_lib" ] && . "$_sr_lib"
  unset _sr_lib
fi

# The closed kind: vocabulary (kinds.sh). The issue's `kind:` label becomes the branch prefix, so it
# is mapped through the set: a label outside it (kind:bug, kind:docs, a typo) would otherwise produce
# a branch the hygiene hook rejects as non-conventional.
if ! command -v kit_kind_branch >/dev/null 2>&1; then
  _wtk_lib="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd)/kinds.sh"
  # shellcheck source=/dev/null
  [ -f "$_wtk_lib" ] && . "$_wtk_lib"
  unset _wtk_lib
fi
# _wt_kind_prefix <kind> — the branch prefix for a kind label value. With kinds.sh loaded: the value
# itself when it is in the closed set, else `task` plus a warning on stderr. Without kinds.sh (a
# project scaffolded before it shipped) the value passes through unchanged, as it always did.
_wt_kind_prefix() {
  if command -v kit_kind_branch >/dev/null 2>&1; then kit_kind_branch "${1:-}"; else printf '%s\n' "${1:-task}"; fi
}

WT_START_REPO="${WT_START_REPO:-${KIT_REPO:-}}"

# The token parser (naming.sh, E546.1): `start E545` / `start E545.1` name an effort or a sub.
if ! command -v naming_token_parse >/dev/null 2>&1; then
  _wt_naming="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd)/naming.sh"
  # shellcheck source=/dev/null
  [ -f "$_wt_naming" ] && . "$_wt_naming"
  unset _wt_naming
fi

# _wt_resolve_token <token> — the issue number a token names (rules/naming-and-ids.md). E<n> is
# issue n. E<n>.<step> reads effort n's native sub-issues and takes the one titled [E<n>.<step>]
# (or the legacy [Effort <n>] <step> · ), else the sub at position <step>. rc 1, with the reason on
# stderr, when no sub matches or the sub-issues cannot be read.
_wt_resolve_token() {
  local tok="$1" parsed n s subs hit
  parsed="$(naming_token_parse "$tok")" || { echo "wt_start: '$tok' is not an E<n> or E<n>.<step> token" >&2; return 1; }
  n="${parsed%% *}"; s=""
  case "$parsed" in *" "*) s="${parsed#* }" ;; esac
  if [ -z "$s" ]; then printf '%s' "$n"; return 0; fi
  if ! forge_available; then
    echo "wt_start: $tok is step $s of effort $n; resolving it reads the effort's sub-issues and no forge is configured — pass the sub's issue number" >&2
    return 1
  fi
  subs="$(forge_rest "repos/$WT_START_REPO/issues/$n/sub_issues" -X GET -f per_page=100 \
    --jq '.[] | "\(.number)\t\(.title // "")"' 2>/dev/null)" \
    || { echo "wt_start: could not read the sub-issues of effort $n" >&2; return 1; }
  hit="$(printf '%s\n' "$subs" | awk -F'\t' -v t="[E$n.$s] " -v l="[Effort $n] $s " \
    'index($2, t) == 1 || index($2, l) == 1 { print $1; exit }')"
  [ -n "$hit" ] || hit="$(printf '%s\n' "$subs" | awk -F'\t' -v s="$s" 'NF && ++i == s { print $1; exit }')"
  if [ -z "$hit" ]; then
    echo "wt_start: $tok not found — effort $n has no sub titled [E$n.$s] and fewer than $s sub-issues" >&2
    return 1
  fi
  echo "[$tok] → #$hit" >&2
  printf '%s' "$hit"
}

# _wt_set_port <app-env-file> <port> <issue-num> — append a per-worktree dev PORT to an app's
# .env.local, but only where one exists (i.e. the app is locally runnable). Idempotent: an existing
# PORT= line wins.
#
# BEST-EFFORT, NOT A GUARANTEE. This write only takes effect for an app that actually reads the
# file. A script like `next dev -p ${PORT:-3003}` is expanded by the npm-script shell, which never
# reads .env.local, so the value is INERT for it and every worktree falls back to the same default.
# Treat the .env.local write as a convenience for apps that do read it — and if you start a dev
# server by hand in a worktree, check which port you actually got.
_wt_set_port() {
  local file="$1" port="$2" num="$3"
  [[ -f "$file" ]] || return 0
  grep -q '^PORT=' "$file" 2>/dev/null && return 0
  printf '\n# kit worktree #%s — per-worktree dev port (#773)\nPORT=%s\n' "$num" "$port" >> "$file"
  echo "[#$num] PORT=$port -> $file" >&2
}

# wt_assign_ports <worktree> <issue-num> <root> — assign a per-worktree dev PORT to each app whose
# env file is listed in `.worktree.devPorts` of <root>/.claude/kit.config.json. Each entry is
# {path, base}; the port = base + (issue % 40) * <stride> so lanes stay disjoint within and across
# worktrees (stride = `worktree.devPortStride`, default 10 — never the service count, see below). Config-driven (no hardcoded app paths) so the kit stays portable: a project with no
# `.worktree.devPorts` (or no kit.config.json) is a silent no-op. bash 3.2.
# ── port SLOTS: an allocation, not a hash (two worktrees must never collide) ─────────────────
# `issue % 40` is a hash: two issues 40 apart get byte-identical ports, and a repo whose numbers are
# in the thousands hits that constantly (#1700 and #1740 in the same wave is unremarkable). A slot is
# RECORDED instead, so uniqueness is by construction rather than by hoping about issue numbers.
#
# State lives beside the event log under the git-common-dir, so it is worktree-durable and shared by
# every checkout. Each line: <issue>\t<slot>\t<worktree-path>. A slot whose worktree is gone is
# reclaimed on the next call, which is what keeps the 40 slots from leaking away over a long project.
# _wt_num_hash <key> — <key> itself when it is a number, else a number derived from it. The slot
# ledger is keyed by issue number; a light task (#450) is keyed by its id (`t3f9a`), and the hashed
# fallbacks below do arithmetic on the key.
_wt_num_hash() {
  case "$1" in
    ''|*[!0-9]*) printf '%s' "$1" | cksum | cut -d' ' -f1 ;;
    *) printf '%s' "$1" ;;
  esac
}

_wt_slots_file() {
  local gcd
  gcd="$(git -C "${1:-.}" rev-parse --git-common-dir 2>/dev/null)" || return 1
  case "$gcd" in /*) : ;; *) gcd="$(cd "${1:-.}" && cd "$gcd" 2>/dev/null && pwd)" || return 1 ;; esac
  printf '%s/kit-portslots.tsv' "$gcd"
}

# ── the ledger LOCK: allocation is a read-modify-write, so it has to be serialized ────────────
# Two `cckit start` processes racing through _wt_slot_alloc both read the same `held` set, both
# pick the same lowest free slot, and both append it — two worktrees, one port block, which is the
# very defect the slot ledger exists to remove. The reclaim rewrite races worse than the append:
# it `mv`s a snapshot over the ledger, silently dropping any row another process added in between.
#
# The lock primitive is the shell's own noclobber redirection: `set -C; : > file` opens with
# O_CREAT|O_EXCL, which the kernel makes exclusive, and no external tool is involved. A stock macOS
# has no flock(1) and this file targets bash 3.2.
#
# It was `mkdir` until #449. `mkdir` is exclusive only when the binary makes ONE mkdir(2) call and
# reports its EEXIST. uutils coreutils 0.10.0 (the `mkdir` of Ubuntu 26.04, and of GitHub's
# `ubuntu-latest` runner) calls statx first and exits 0 for the loser of a race: 8 processes running
# `mkdir <same path>` at once all "succeeded" in 183 of 200 rounds. Two `cckit start` runs then held
# this lock together and were given the same slot.
_WT_LOCK_WAIT="${_WT_LOCK_WAIT:-10}"   # seconds to wait for a held lock before giving up

# _wt_lock_try <lockfile> — ONE attempt: 0 when this call created the lock, 1 when it exists. The
# subshell keeps noclobber out of the caller's shell. Never replace this with an external command
# without racing it first (lib/core/worktree-ports-test.sh section 7 does).
_wt_lock_try() { ( set -C; : > "$1" ) 2>/dev/null; }

# _wt_lock <lockfile> — 0 when the lock is held, 1 when it is not. A caller that fails to lock
# proceeds ANYWAY: an unserialized allocation can collide, but a `cckit start` that refuses to run
# cannot be worked around. Degrade, don't block.
#
# A lock older than a minute is treated as abandoned and broken, so a process killed
# mid-allocation cannot wedge every future start. The age floor is well above _WT_LOCK_WAIT, so a
# slow-but-live holder is never stolen from. `rm -rf` because a cckit from before #449 leaves a
# lock DIRECTORY at the same path; either kind blocks the other, so mixed versions still exclude.
_wt_lock() {
  local d="$1" tries=0 max
  max=$(( _WT_LOCK_WAIT * 10 ))
  while [[ "$tries" -lt "$max" ]]; do
    _wt_lock_try "$d" && return 0
    sleep 0.1 2>/dev/null || sleep 1
    tries=$(( tries + 1 ))
  done
  if [[ -n "$(find "$d" -maxdepth 0 -mmin +1 2>/dev/null)" ]]; then
    rm -rf "$d" 2>/dev/null
    _wt_lock_try "$d" && { echo "warn: broke an abandoned port-slot lock ($d)" >&2; return 0; }
  fi
  return 1
}

_wt_unlock() { rm -rf "$1" 2>/dev/null; }

# _wt_slot_alloc <ledger> <issue-num> <worktree> — the ledger transaction: reclaim dead rows,
# return the issue's existing allocation if it has one, else take the lowest free slot and append
# it. Every step reads and writes <ledger>, so the CALLER must hold the lock around the whole
# function — splitting any step out of it reopens the race.
_wt_slot_alloc() {
  local f="$1" num="$2" wt="$3" i held mine tmp i_num i_slot i_path

  # Reclaim: keep only rows whose worktree still exists (or that have no path recorded).
  tmp="$(mktemp 2>/dev/null)" || tmp=""
  if [[ -n "$tmp" ]]; then
    while IFS="$(printf '\t')" read -r i_num i_slot i_path; do
      [[ -n "$i_num" ]] || continue
      if [[ -z "$i_path" || -d "$i_path" ]]; then printf '%s\t%s\t%s\n' "$i_num" "$i_slot" "$i_path" >> "$tmp"; fi
    done < "$f"
    mv "$tmp" "$f" 2>/dev/null || rm -f "$tmp"
  fi

  # Already allocated? Keep it.
  mine="$(awk -F"\t" -v n="$num" '$1==n {print $2; exit}' "$f" 2>/dev/null)"
  if [[ "$mine" =~ ^[0-9]+$ ]]; then printf '%s' "$mine"; return 0; fi

  held="$(cut -f2 "$f" 2>/dev/null | tr '\n' ' ')"
  i=0
  while [[ "$i" -lt 40 ]]; do
    case " $held " in *" $i "*) : ;; *) printf '%s\t%s\t%s\n' "$num" "$i" "$wt" >> "$f" 2>/dev/null; printf '%s' "$i"; return 0 ;; esac
    i=$(( i + 1 ))
  done
  echo "[#$num] warn: all 40 dev-port slots are held — falling back to a hashed port (collisions possible); run cckit gc" >&2
  printf '%s' $(( $(_wt_num_hash "$num") % 40 ))
}

# _wt_slot_for <root> <issue-num> <worktree> — echo this issue's slot (0-39), allocating on first
# call under the ledger lock. IDEMPOTENT: an issue keeps its slot for as long as its worktree
# exists, so re-running `cckit start` never renumbers a live lane. Falls back to the old hash (with
# a warning) only when every slot is genuinely held.
_wt_slot_for() {
  local root="$1" num="$2" wt="$3" f lock out locked=0
  f="$(_wt_slots_file "$root")" || { printf '%s' $(( $(_wt_num_hash "$num") % 40 )); return 0; }
  # `>>`, not `>`: this line runs BEFORE the lock, so a truncating create could empty a ledger that
  # another process created and wrote to between the test and the redirection.
  [[ -f "$f" ]] || : >> "$f" 2>/dev/null || { printf '%s' $(( $(_wt_num_hash "$num") % 40 )); return 0; }

  lock="$f.lock"
  if _wt_lock "$lock"; then locked=1; else
    echo "[#$num] warn: the port-slot ledger stayed locked — allocating unserialized, so two lanes can land on one slot" >&2
  fi
  out="$(_wt_slot_alloc "$f" "$num" "$wt")"
  [[ "$locked" = 1 ]] && _wt_unlock "$lock"
  printf '%s' "$out"
}

# wt_port_stride <config-file> — the distance between one slot's port block and the next:
# `worktree.devPortStride`, default 10.
wt_port_stride() {
  local stride=""
  stride="$(jq -r '.worktree.devPortStride // empty' "${1:-}" 2>/dev/null)"
  [[ "$stride" =~ ^[0-9]+$ && "$stride" -gt 0 ]] || stride=10
  printf '%s' "$stride"
}

wt_assign_ports() {
  # `apppath`, not `path`: under zsh `path` is tied to PATH (special array); a bare `path` local
  # would clobber the command search path on assignment. A namespaced name is inert.
  local wt="$1" num="$2" root="$3" cfg ports n offset i apppath base stride spread
  # Both supported layouts (self-host root cckit.config.json · scaffolded
  # .claude/kit.config.json) via the same resolver used below. Hardcoding the scaffolded
  # path made this a silent no-op in every self-hosting repo: ports read as "assigned"
  # and nothing was ever written.
  cfg="$(_wt_cfg "$root")" || return 0
  # jq is a stated requirement of this file (see header) — don't pre-check `command -v jq` here: the
  # `command -v … || return` idiom mis-fires under zsh, and the jq read below already no-ops on a
  # missing config / missing jq. Guard only on the config file existing.
  [[ -f "$cfg" ]] || return 0
  ports="$(jq -c '.worktree.devPorts // []' "$cfg" 2>/dev/null)" || return 0
  [[ -n "$ports" && "$ports" != "[]" ]] || return 0
  n="$(jq 'length' <<<"$ports" 2>/dev/null)"; [[ "$n" =~ ^[0-9]+$ && "$n" -gt 0 ]] || return 0

  # STRIDE — the distance between one worktree's port block and the next. It must NOT be the
  # service count: with stride == n, two bases that are congruent mod n hand the same port to two
  # different worktrees. Real example (bases 3001/3003/3004, n=3): worktree offset k+1's admin port
  # (3004+3k) IS worktree offset k's api port. Configurable as `worktree.devPortStride`; the default
  # leaves room for up to 10 services per project.
  stride="$(wt_port_stride "$cfg")"

  # The invariant that keeps blocks disjoint: every base must sit inside ONE stride-wide window.
  # Warn rather than fail — the ports still work, they just stop being collision-proof, and a
  # config the owner can fix should not break `cckit start`.
  spread="$(jq -r '[.[].base] | (max - min)' <<<"$ports" 2>/dev/null)"
  if [[ "$spread" =~ ^[0-9]+$ && "$spread" -ge "$stride" ]]; then
    echo "[#$num] warn: worktree.devPorts bases span $spread >= stride $stride — port blocks can overlap across worktrees; widen worktree.devPortStride" >&2
  fi

  offset="$(_wt_slot_for "$root" "$num" "$wt")"
  [[ "$offset" =~ ^[0-9]+$ ]] || offset=$(( $(_wt_num_hash "$num") % 40 ))
  i=0
  while [[ "$i" -lt "$n" ]]; do
    apppath="$(jq -r ".[$i].path // empty" <<<"$ports")"
    base="$(jq -r ".[$i].base // empty" <<<"$ports")"
    [[ -n "$apppath" && "$base" =~ ^[0-9]+$ ]] && _wt_set_port "$wt/$apppath" $(( base + offset * stride )) "$num"
    i=$(( i + 1 ))
  done
}

# ── Where does `pnpm install` actually have work to do? (#255) ────────────────────────────────
# The bootstrap install used to run unconditionally at the worktree ROOT. In a repo whose root
# manifest declares no dependencies (a published CLI, a docs-only repo, a shell toolkit), pnpm has
# nothing to resolve — but it still WRITES a 9-line `pnpm-lock.yaml` with an empty `.: {}` importer.
# That stray lockfile then trips the captain's own policy floor (captain.sh, lockfile/dependency-
# graph paths) and HOLDS the PR for human review. The helpers below answer "is there anything to
# install, and where?" from the project's ACTUAL manifest — never from a hardcoded layout.

# _wt_cfg <dir> — path to <dir>'s project config, or nothing. Mirrors config-path.sh's two supported
# layouts (self-host root `cckit.config.json`, scaffolded `.claude/kit.config.json`) without taking
# a source-time dependency on it — worktree-start.sh may be sourced standalone.
_wt_cfg() {
  [[ -f "$1/cckit.config.json" ]]       && { printf '%s\n' "$1/cckit.config.json"; return 0; }
  [[ -f "$1/.claude/kit.config.json" ]] && { printf '%s\n' "$1/.claude/kit.config.json"; return 0; }
  return 1
}

# _wt_json_has <file> <jq-filter> <fallback-regex> — true when <file> satisfies <jq-filter>. jq is
# the stated dependency of this lib, but the install decision must stay correct without it, so a
# whitespace-stripped regex over the raw JSON is the fallback. Never fails the caller.
_wt_json_has() {
  local file="$1" filter="$2" re="$3"
  [[ -f "$file" ]] || return 1
  if command -v jq >/dev/null 2>&1; then
    jq -e "$filter" "$file" >/dev/null 2>&1
  else
    grep -qE "$re" <<<"$(tr -d ' \n\t' < "$file" 2>/dev/null)"
  fi
}

# _wt_manifest_has_deps <dir> — true when <dir>/package.json declares at least ONE dependency in any
# of the four dependency blocks. An empty block (`"dependencies": {}`) counts as none: pnpm would
# resolve nothing and write only the empty-importer lockfile.
_wt_manifest_has_deps() {
  _wt_json_has "$1/package.json" \
    '[(.dependencies,.devDependencies,.optionalDependencies,.peerDependencies)
      | select(type=="object") | length] | add // 0 | . > 0' \
    '"(dependencies|devDependencies|optionalDependencies|peerDependencies)":\{"'
}

# _wt_yaml_has_members <file> — true when a pnpm-workspace.yaml declares at least one ACTUAL member
# pattern under `packages:`. The KEY alone is not enough: `packages: []` and a `packages:` with an
# empty block below it declare no members, so pnpm resolves nothing and writes only the empty-
# importer lockfile — the exact #255 symptom. Handles both YAML sequence forms:
#   packages: ["apps/*"]     (inline flow)        packages:            (block)
#                                                   - "apps/*"
# Comments are stripped first so `packages: []  # later` and `- # nothing` can't fake a member.
_wt_yaml_has_members() {
  [[ -f "$1" ]] || return 1
  awk '
    { line = $0; sub(/^[[:space:]]*#.*$/, "", line); sub(/[[:space:]]+#.*$/, "", line) }
    inblock {
      if (line ~ /^[[:space:]]*$/) next
      # a member entry: "- " followed by something real
      if (line ~ /^[[:space:]]*-[[:space:]]*[^[:space:]]/) { found = 1; exit }
      inblock = 0   # any other content ends the block without a member
    }
    !inblock {
      if (line ~ /^[[:space:]]*packages:[[:space:]]*\[/) {
        rest = line; sub(/^[^[]*\[/, "", rest); gsub(/[[:space:]]/, "", rest)
        if (rest !~ /^\]/) { found = 1; exit }   # non-empty inline flow sequence
      } else if (line ~ /^[[:space:]]*packages:[[:space:]]*$/) {
        inblock = 1
      }
    }
    END { exit(found ? 0 : 1) }
  ' "$1" 2>/dev/null
}

# _wt_is_workspace_root <dir> — true when <dir> is the root of a package-manager workspace WITH AT
# LEAST ONE MEMBER. Such a root legitimately declares no dependencies of its own (the members hold
# them) and its root lockfile is the real one, so `pnpm install` there IS genuine work.
#
# A declaration with no members is NOT a workspace root, and this distinction is the whole point:
# `packages: []`, `"workspaces": []`, `"workspaces": {}` and `"workspaces": {"packages": []}` all
# leave pnpm with nothing to resolve, so treating them as workspace roots would re-create #255.
# Likewise a `pnpm-workspace.yaml` carrying only settings (pnpm 10 `overrides:` /
# `onlyBuiltDependencies:`) with no `packages:` key at all.
_wt_is_workspace_root() {
  local d="$1" f
  for f in "$d/pnpm-workspace.yaml" "$d/pnpm-workspace.yml"; do
    _wt_yaml_has_members "$f" && return 0
  done
  # package.json `workspaces`: the array form IS the member list; the object form (npm/yarn) keeps
  # it under `.packages` alongside `nohoist`. Either way, count real non-empty patterns.
  _wt_json_has "$d/package.json" \
    'def members: if type=="array" then . elif type=="object" then (.packages // []) else [] end;
     ((.workspaces // null) | members | map(select(type=="string" and length > 0)) | length) > 0' \
    '"workspaces":(\["|\{[^}]*"packages":\[")'
}

# _wt_safe_target <worktree> <target> — echo the normalized, worktree-relative form of <target> when
# it is SAFE to install in; nothing + rc 1 otherwise. A target MUST stay inside the worktree.
#
# This is not hypothetical: a worktree lives at `<root>/.claude/worktrees/<kind>+<N>-<slug>`, three
# levels under the primary checkout, so an installPaths entry of `../../..` would run `pnpm install`
# in the SHARED main checkout — writing node_modules and a pnpm-lock.yaml into whatever another
# session has parked there. Config is project-controlled input, so it gets validated like input.
#
# Two gates, because they catch different escapes:
#   • lexical — reject an absolute path, and resolve `.`/`..` segments, failing if they climb above
#     the worktree. Pure parameter expansion (no `set --`, which zsh does not word-split), so it
#     works on a path that does not exist yet and behaves identically in bash and zsh.
#   • physical — when the directory does exist, compare `pwd -P` against the worktree's, which is
#     the only thing that catches a symlink pointing out of the tree.
_wt_safe_target() {
  local wt="$1" t="$2" rest seg out="" base abs
  [[ -n "$t" ]] || return 1
  case "$t" in /*) return 1 ;; esac   # absolute — never a worktree-relative target
  rest="$t"
  while [[ -n "$rest" ]]; do
    seg="${rest%%/*}"
    if [[ "$seg" == "$rest" ]]; then rest=""; else rest="${rest#*/}"; fi
    case "$seg" in
      ''|'.') continue ;;
      '..')
        [[ -n "$out" ]] || return 1                       # climbing above the worktree root
        case "$out" in */*) out="${out%/*}" ;; *) out="" ;; esac ;;
      *) out="${out:+$out/}$seg" ;;
    esac
  done
  out="${out:-.}"
  base="$(cd -P "$wt" 2>/dev/null && pwd -P)" || return 1
  if [[ -d "$wt/$out" ]]; then
    abs="$(cd -P "$wt/$out" 2>/dev/null && pwd -P)" || return 1
    case "$abs" in "$base"|"$base"/*) : ;; *) return 1 ;; esac
  fi
  printf '%s\n' "$out"
}

# wt_install_targets <worktree> — emit one worktree-relative directory per line that the bootstrap
# should run `pnpm install` in. Every emitted target is validated to live INSIDE the worktree
# (_wt_safe_target). Empty output means "nothing to install" — the correct answer for a
# dependency-free root. Decision order:
#   1. `.worktree.installPaths` in the project config wins outright — explicit project intent for
#      repos whose Node projects live in subdirectories (e.g. ["docs-site"]). `[]` means install
#      nothing. This is the generic escape hatch; the kit hardcodes no project's layout.
#   2. Otherwise the worktree root ".", but ONLY when its manifest declares dependencies or it is a
#      workspace root.
#   3. Otherwise nothing.
wt_install_targets() {
  local wt="$1" cfg paths n i p safe
  if cfg="$(_wt_cfg "$wt")" && command -v jq >/dev/null 2>&1; then
    paths="$(jq -c '.worktree.installPaths // empty' "$cfg" 2>/dev/null)"
    if [[ -n "$paths" && "$paths" != "null" ]]; then
      n="$(jq 'length' <<<"$paths" 2>/dev/null)"; [[ "$n" =~ ^[0-9]+$ ]] || return 0
      i=0
      while [[ "$i" -lt "$n" ]]; do
        p="$(jq -r ".[$i] // empty" <<<"$paths")"
        if [[ -n "$p" ]]; then
          if safe="$(_wt_safe_target "$wt" "$p")"; then
            printf '%s\n' "$safe"
          else
            echo "wt_install_targets: refusing installPaths entry '$p' — outside the worktree" >&2
          fi
        fi
        i=$(( i + 1 ))
      done
      return 0
    fi
  fi
  _wt_manifest_has_deps "$wt" || _wt_is_workspace_root "$wt" || return 0
  printf '.\n'
}

# wt_bootstrap <root> <worktree> <issue-num> — make a fresh worktree runnable for local dev.
# A new worktree inherits no .gitignored local config and no node_modules, and parallel worktrees
# collide on the hardcoded dev port. This copies the local env, assigns a per-worktree dev port, and
# installs deps WHERE THERE ARE ANY (wt_install_targets — #255). Every step is best-effort +
# idempotent — never fail the start (#773).
wt_bootstrap() {
  local root="$1" wt="$2" num="$3" rel src dst offset target where ran
  [[ -d "$wt" ]] || return 0

  # 1. Copy gitignored local config the worktree can't inherit: every .env.local* + project ids.
  while IFS= read -r rel; do
    [[ -n "$rel" ]] || continue
    src="$root/$rel"; dst="$wt/$rel"
    [[ -f "$src" ]] || continue
    [[ -f "$dst" ]] && continue   # idempotent: never clobber edits already made in the worktree
    mkdir -p "$(dirname "$dst")"
    cp "$src" "$dst" && echo "[#$num] copied $rel" >&2
  done < <(cd "$root" && {
    find . -name '.env.local*' \
      -not -path './node_modules/*' -not -path './.git/*' -not -path './.claude/worktrees/*' 2>/dev/null
    [[ -f scripts/.project-ids.env ]] && echo './scripts/.project-ids.env'
  } | sed 's|^\./||' | sort -u)

  # 2. Assign a per-worktree dev PORT per app (base + offset*lanes from the issue number) so two
  #    worktrees never fight for the same port. The app→base map is config-driven
  #    (`.worktree.devPorts` in kit.config.json) so the kit carries no hardcoded app paths.
  wt_assign_ports "$wt" "$num" "$root"

  # 3. Install deps — node_modules is per-worktree, not shared. Opt out with KIT_WT_INSTALL=0.
  #    Runs ONLY where wt_install_targets says there is genuinely something to install. A root
  #    manifest with no dependencies is skipped: pnpm would resolve nothing and leave behind an
  #    empty `pnpm-lock.yaml` that the captain's lockfile policy floor then holds the PR on (#255).
  if [[ "${KIT_WT_INSTALL:-1}" != "0" ]] && command -v pnpm >/dev/null 2>&1; then
    ran=0
    while IFS= read -r target; do
      [[ -n "$target" ]] || continue
      # Re-validate containment at the point of USE, not just where the target was produced: this
      # is the line that actually `cd`s and runs pnpm, so it is the one that must never be talked
      # into stepping outside the worktree (a `../../..` would land in the shared main checkout).
      target="$(_wt_safe_target "$wt" "$target")" || continue
      [[ -d "$wt/$target" && -f "$wt/$target/package.json" ]] || continue
      ran=1
      [[ "$target" == "." ]] && where="" || where=" in $target"
      echo "[#$num] pnpm install$where (set KIT_WT_INSTALL=0 to skip)..." >&2
      ( cd "$wt/$target" && pnpm install --prefer-offline >/dev/null 2>&1 ) \
        && echo "[#$num] deps installed$where" >&2 \
        || echo "[#$num] pnpm install$where failed — run 'pnpm install' there manually" >&2
    done < <(wt_install_targets "$wt")
    [[ "$ran" == "0" ]] \
      && echo "[#$num] no dependencies declared — skipping pnpm install" >&2
  fi
  return 0
}

# ── Idle-worktree pool (OPT-IN, KIT_WT_POOL=1) ──────────────────────────────────────────────
# Treehouse-style reuse: instead of always creating a fresh worktree, recycle an IDLE one whose
# work already landed — saving the `git worktree add` + env copy + dependency install. OFF by
# default: with KIT_WT_POOL unset/0, wt_start takes the exact same create path as before and none
# of these helpers run. A worktree is REUSABLE only when ALL of these hold (conservative — if
# unsure, don't reuse; fall through to create):
#   • it lives under .claude/worktrees/ (a pooled tree — never the main checkout or the target)
#   • it is not locked
#   • its branch is already merged into origin/${KIT_BASE_BRANCH:-main} (the committed work landed — recycling it
#     destroys nothing; the old branch ref survives in the object store regardless)
#   • its working tree is clean (no staged/unstaged/untracked changes — recover-before-prune)
#   • no LIVE session owns it (kit-sessions registry: no live pid sitting in that dir)

# _wt_mtime <path> — file mtime as epoch seconds (BSD stat, then GNU stat). Picks the oldest tree.
_wt_mtime() { stat -c %Y "$1" 2>/dev/null || stat -f %m "$1" 2>/dev/null; }

# _wt_list <root> — emit one "<path>\t<branch-or-->\t<locked:0|1>" line per worktree (porcelain).
_wt_list() {
  local root="$1" line wt_path="" branch="" locked="0"
  while IFS= read -r line; do
    case "$line" in
      "worktree "*) wt_path="${line#worktree }" ;;
      "branch refs/heads/"*) branch="${line#branch refs/heads/}" ;;
      "detached") branch="-" ;;
      "locked"*) locked="1" ;;
      "") [[ -n "$wt_path" ]] && printf '%s\t%s\t%s\n' "$wt_path" "${branch:--}" "$locked"
          wt_path=""; branch=""; locked="0" ;;
    esac
  done < <(git -C "$root" worktree list --porcelain 2>/dev/null)
  [[ -n "$wt_path" ]] && printf '%s\t%s\t%s\n' "$wt_path" "${branch:--}" "$locked"
}

# _wt_branch_merged <root> <branch> — true when <branch> is an ancestor of origin/${KIT_BASE_BRANCH:-main} (landed).
_wt_branch_merged() {
  local root="$1" branch="$2"
  [[ -n "$branch" && "$branch" != "-" ]] || return 1
  git -C "$root" merge-base --is-ancestor "refs/heads/$branch" origin/${KIT_BASE_BRANCH:-main} 2>/dev/null
}

# _wt_is_clean <path> — true only when the worktree exists AND has no staged/unstaged/untracked
# changes. A missing/zombie dir (git -C fails) is reported NOT clean, so it can never be recycled.
_wt_is_clean() {
  local out
  out="$(git -C "$1" status --porcelain 2>/dev/null)" || return 1
  [[ -z "$out" ]]
}

# _wt_session_owns <root> <path> — true when a LIVE Claude session sits in <path> (or a subdir),
# per the kit-sessions registry (.git/kit-sessions/*.json — wt_start writes one claim per issue
# through session-registry.sh, with `cwd` set to the worktree). A dead
# pid is not an owner. No registry → no known live owner (returns false).
_wt_session_owns() {
  local root="$1" wt_path="$2" common reg f opid ocwd
  common="$(git -C "$root" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" || return 1
  reg="$common/kit-sessions"
  [[ -d "$reg" ]] || return 1
  for f in "$reg"/*.json; do
    [[ -e "$f" ]] || continue
    case "$f" in "$reg"/cache-*) continue ;; esac
    opid="$(jq -r '.pid // 0' "$f" 2>/dev/null)"
    [[ "$opid" =~ ^[1-9][0-9]*$ ]] || continue
    kill -0 "$opid" 2>/dev/null || continue
    ocwd="$(jq -r '.cwd // empty' "$f" 2>/dev/null)"
    case "$ocwd" in "$wt_path"|"$wt_path"/*) return 0 ;; esac
  done
  return 1
}

# _wt_pool_find <root> <target> — path of the OLDEST reusable pooled worktree, or nothing. Applies
# the full eligibility gate above; <target> (the path wt_start is about to use) is always excluded.
_wt_pool_find() {
  local root="$1" target="$2" wtdir best="" best_mt="" wt_path branch locked mt
  wtdir="$root/.claude/worktrees/"
  while IFS=$'\t' read -r wt_path branch locked; do
    [[ -n "$wt_path" ]] || continue
    case "$wt_path" in "$wtdir"*) : ;; *) continue ;; esac
    [[ "$wt_path" == "$target" ]] && continue
    [[ -d "$wt_path" ]] || continue
    [[ "$locked" == "1" ]] && continue
    _wt_branch_merged "$root" "$branch" || continue
    _wt_is_clean "$wt_path" || continue
    _wt_session_owns "$root" "$wt_path" && continue
    mt="$(_wt_mtime "$wt_path")"; [[ "$mt" =~ ^[0-9]+$ ]] || mt=0
    if [[ -z "$best" || "$mt" -lt "$best_mt" ]]; then best="$wt_path"; best_mt="$mt"; fi
  done < <(_wt_list "$root")
  [[ -n "$best" ]] && printf '%s\n' "$best"
}

# wt_pool_status — diagnostic listing of pooled worktrees + their reuse signals (read-only; never
# mutates). Shows branch / merged-into-develop? / clean? / live-session? / overall reusable?.
wt_pool_status() {
  local root wtdir wt_path branch locked merged clean owned reusable any=0
  root="$(git worktree list --porcelain | awk '/^worktree / && !hit {print $2; hit=1}')"
  [[ -n "$root" ]] || { echo "wt_pool_status: not in a git repo" >&2; return 1; }
  wtdir="$root/.claude/worktrees/"
  git -C "$root" fetch origin "${KIT_BASE_BRANCH:-main}" --quiet 2>/dev/null || true
  printf '%-44s %-26s %-7s %-6s %-8s %s\n' "WORKTREE" "BRANCH" "MERGED" "CLEAN" "SESSION" "REUSABLE"
  while IFS=$'\t' read -r wt_path branch locked; do
    [[ -n "$wt_path" ]] || continue
    case "$wt_path" in "$wtdir"*) : ;; *) continue ;; esac
    any=1
    _wt_branch_merged "$root" "$branch" && merged="yes" || merged="no"
    _wt_is_clean "$wt_path" && clean="yes" || clean="no"
    _wt_session_owns "$root" "$wt_path" && owned="live" || owned="-"
    if [[ "$locked" != "1" && "$merged" == "yes" && "$clean" == "yes" && "$owned" == "-" ]]; then
      reusable="yes"
    else
      reusable="no"
    fi
    printf '%-44s %-26s %-7s %-6s %-8s %s\n' "${wt_path#"$wtdir"}" "$branch" "$merged" "$clean" "$owned" "$reusable"
  done < <(_wt_list "$root")
  [[ "$any" == "1" ]] || echo "(no pooled worktrees under $wtdir)"
}

# _wt_claim_desc <tsv-row> — one human line for a claim row from sreg_issue_claim.
_wt_claim_desc() {
  local c_issue c_branch c_wt c_pid c_host c_started
  IFS=$'\t' read -r c_issue c_branch c_wt c_pid c_host c_started <<EOF
$1
EOF
  printf 'pid %s on %s, worktree %s' "$c_pid" "$c_host" "$c_wt"
}

# _wt_detach_slug <ref> — a filesystem-safe name for the inspection worktree of <ref>.
_wt_detach_slug() {
  local slug
  slug="$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]' \
    | sed -E 's/[^a-z0-9]+/-/g; s/^-+|-+$//g' | cut -c1-40)"
  [[ -n "$slug" ]] || slug="ref"
  printf '%s' "$slug"
}

# _wt_resolve_commit <root> <ref> — the commit id <ref> names, or rc 1. Tries the local refs
# first; on a miss, fetches origin once and tries again so `origin/<branch>` works on a fresh clone.
_wt_resolve_commit() {
  local root="$1" ref="$2" sha
  sha="$(git -C "$root" rev-parse --verify --quiet "${ref}^{commit}" 2>/dev/null)" && {
    printf '%s' "$sha"; return 0
  }
  git -C "$root" fetch origin --quiet 2>/dev/null || true
  sha="$(git -C "$root" rev-parse --verify --quiet "${ref}^{commit}" 2>/dev/null)" || return 1
  printf '%s' "$sha"
}

# wt_start_detach <ref> — a detached worktree at <ref> for reading or verifying (#700). No branch
# is created, no session claim is written, the board is not touched. Bootstrapped like an issue
# worktree. Re-running on the same ref reuses the folder and moves HEAD to the ref's current commit
# when that commit changed. rc 1 when the ref cannot be resolved or the worktree cannot be added.
wt_start_detach() {
  local ref="$1" root sha slug wt cur
  [[ -n "$ref" ]] || { echo "wt_start: --detach needs a ref (usage: start --detach <ref>)" >&2; return 1; }

  root="$(git worktree list --porcelain | awk '/^worktree / && !hit {print $2; hit=1}')"
  [[ -n "$root" ]] || { echo "wt_start: not in a git repo" >&2; return 1; }

  sha="$(_wt_resolve_commit "$root" "$ref")" \
    || { echo "wt_start: ref '$ref' not found" >&2; return 1; }
  slug="$(_wt_detach_slug "$ref")"
  wt="$root/.claude/worktrees/detach+${slug}"

  if grep -q "/detach+${slug}$" <<<"$(git -C "$root" worktree list --porcelain)"; then
    echo "[detach] reusing worktree $wt" >&2
    cur="$(git -C "$wt" rev-parse HEAD 2>/dev/null || true)"
    if [[ "$cur" != "$sha" ]]; then
      git -C "$wt" checkout --detach "$sha" >/dev/null 2>&1 \
        || { echo "[detach] could not move $wt to $ref ($sha)" >&2; return 1; }
    fi
  else
    git -C "$root" worktree add --detach "$wt" "$sha" >/dev/null 2>&1 \
      || { echo "[detach] worktree add failed for $ref" >&2; return 1; }
    echo "[detach] created worktree $wt at $ref" >&2
  fi

  # Same bootstrap as an issue worktree. The port key is the slug: there is no issue number.
  wt_bootstrap "$root" "$wt" "detach-${slug}" || true
  command -v zoxide >/dev/null && zoxide add "$wt" >/dev/null 2>&1 || true

  echo "$wt|-|$ref"
}

# _wt_board_in_progress <root> <num> — mark the issue In Progress. Always rc 0.
# Runs only after the worktree exists. A skipped or failed board step prints one notice
# on stderr and never changes wt_start's exit code (#813).
_wt_board_in_progress() {
  local root="$1" num="$2" item="" content_id="" _prev_status=""
  [[ "${KIT_PROJECTS_V2:-true}" != "false" ]] || return 0

  if command -v cckit_board_skipped >/dev/null 2>&1 && cckit_board_skipped; then
    return 0
  fi

  if ! source "$root/scripts/lib/gh-project.sh" 2>/dev/null \
     && ! source "$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." 2>/dev/null && pwd)/forge/gh-project.sh" 2>/dev/null; then
    echo "[#$num] board step skipped (board helpers unavailable)" >&2
    return 0
  fi

  [[ -n "${STATUS_FIELD_ID:-}" ]] || load_project_ids >/dev/null || true

  # Board precheck (#124, #384): warn only. The live claim is the refusal, checked at the top.
  if command -v project_issue_status >/dev/null 2>&1; then
    _prev_status="$(project_issue_status "$num" 2>/dev/null || true)"
    if [[ "$_prev_status" == "In Progress" || "$_prev_status" == "In Review" ]]; then
      echo "[#$num] ⚠ already $_prev_status on the board — another session may own this issue; continuing." >&2
    fi
  fi

  item="$(project_find_item_by_issue "$num" 2>/dev/null || true)"
  if [[ -z "$item" ]]; then
    content_id="$(forge_rest graphql -f query='query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){issue(number:$n){id}}}' \
      -F o="${WT_START_REPO%/*}" -F r="${WT_START_REPO#*/}" -F n="$num" --jq '.data.repository.issue.id' 2>/dev/null || true)"
    if [[ -n "$content_id" ]]; then
      item="$(project_add_item "$content_id" "$WT_START_REPO" "$num" Issue 2>/dev/null || true)"
    fi
  fi

  if [[ -n "$item" && -n "${STATUS_FIELD_ID:-}" && -n "${STATUS_OPT_IN_PROGRESS:-}" ]] \
     && project_set_single_select "$item" "$STATUS_FIELD_ID" "$STATUS_OPT_IN_PROGRESS" >/dev/null 2>&1; then
    echo "[#$num] board → In Progress" >&2
    return 0
  fi

  if command -v cckit_graphql_off >/dev/null 2>&1 && cckit_graphql_off; then
    command -v cckit_board_graphql_notice >/dev/null 2>&1 && cckit_board_graphql_notice
  else
    echo "[#$num] board step skipped (could not mark In Progress)" >&2
  fi
  return 0
}

wt_start() {
  local num="" slug_override="" root meta title kind slug branch wt reused cand
  local force="${KIT_FORCE:-0}" detach=0 _arg _claim _claimed="" _crc
  for _arg in "$@"; do
    case "$_arg" in
      --force) force=1 ;;
      --detach) detach=1 ;;
      -*) echo "wt_start: unknown flag '$_arg' (usage: start [--force] <issue> [slug] | start --detach <ref>)" >&2; return 1 ;;
      *) if [[ -z "$num" ]]; then num="$_arg"; elif [[ -z "$slug_override" ]]; then slug_override="$_arg"; fi ;;
    esac
  done
  if [[ "$detach" = 1 ]]; then
    [[ -z "$slug_override" ]] || { echo "wt_start: --detach takes one ref, not a slug" >&2; return 1; }
    wt_start_detach "$num"
    return $?
  fi
  [[ -n "$num" ]] || { echo "wt_start: issue number required" >&2; return 1; }
  # An E<n> / E<n>.<step> token resolves to its issue number before anything else runs.
  case "$num" in
    [Ee][0-9]*) num="$(_wt_resolve_token "$num")" || return 1 ;;
  esac

  root="$(git worktree list --porcelain | awk '/^worktree / && !hit {print $2; hit=1}')"
  [[ -n "$root" ]] || { echo "wt_start: not in a git repo" >&2; return 1; }

  # Claim check (#384) — BEFORE the issue read, the fetch and `git worktree add`, so a refusal
  # makes no network call, no branch and no worktree. A claim this session already holds (same
  # session pid, or the caller stands inside the claimed worktree) is not a collision: re-running
  # start stays the no-op it always was.
  if command -v sreg_issue_claim >/dev/null 2>&1 && _claim="$(sreg_issue_claim "$root" "$num")" \
     && ! sreg_claim_mine "$root" "$num"; then
    if [[ "$force" != "1" ]]; then
      echo "[#$num] refused: a live session already claims this issue — $(_wt_claim_desc "$_claim")" >&2
      echo "[#$num] see 'cckit claims'; 'cckit start --force $num' (or KIT_FORCE=1) starts anyway and takes the claim." >&2
      return 1
    fi
    echo "[#$num] ⚠ --force: taking over the claim of a live session — $(_wt_claim_desc "$_claim")" >&2
  fi

  # The board helpers load lazily, further down: Status is otherwise set server-side by built-in
  # automations (Item closed→Done, PR merged→Done), and In Progress is the one write wt_start owns.

  # Without a forge the issue is not read: the branch is task/<N>-<slug> with the slug given on the
  # command line, else issue-<N>. Said once, never silent.
  if forge_available; then
    meta="$(gh_rest_issue_json "$WT_START_REPO" "$num" 2>/dev/null)" || { echo "[#$num] issue not found" >&2; return 1; }
    title="$(echo "$meta" | jq -r '.title')"
    kind="$(echo "$meta" | jq -r '([.labels[].name | select(startswith("kind:"))][0] // "kind:task") | sub("^kind:";"")')"
  else
    forge_note_none start "issue #$num is not read; the branch is task/$num-${slug_override:-issue-$num} (pass a slug to name it)"
    title=""; kind="task"
    [[ -n "$slug_override" ]] || slug_override="issue-$num"
  fi
  kind="$(_wt_kind_prefix "$kind")"
  if [[ -n "$slug_override" ]]; then
    slug="$slug_override"
  else
    slug="$(echo "$title" \
      | sed -E 's/^\[[^]]+\][[:space:]]*//' \
      | tr '[:upper:]' '[:lower:]' \
      | sed -E 's/[^a-z0-9]+/-/g; s/^-+|-+$//g' \
      | cut -c1-40)"
  fi
  branch="$kind/$num-$slug"
  wt="$root/.claude/worktrees/${kind}+${num}-${slug}"

  # Take the claim now that the worktree path is known, still before the fetch. rc 3 = another
  # session claimed the issue between the check above and here. An unwritable registry only warns:
  # the registry is a guard, not a precondition for working.
  if command -v sreg_claim >/dev/null 2>&1; then
    # _claimed marks a claim THIS call writes (none before, or one taken over by force), so a
    # failed `worktree add` below releases only that — never a claim the session already held.
    sreg_claim_mine "$root" "$num" || _claimed="1"
    # `&& … ||` so a caller running under `set -e` (bin/cckit) reaches the refusal message.
    sreg_claim "$root" "$num" "$branch" "$wt" "$force" && _crc=0 || _crc=$?
    if [[ "$_crc" -eq 3 ]]; then
      echo "[#$num] refused: another session claimed this issue just now — see 'cckit claims'." >&2
      return 1
    elif [[ "$_crc" -ne 0 ]]; then
      _claimed=""
      echo "[#$num] ⚠ could not record the session claim; continuing without one." >&2
    fi
  fi

  git -C "$root" fetch origin "${KIT_BASE_BRANCH:-main}" --quiet
  if grep -q "/${kind}+${num}-${slug}$" <<<"$(git -C "$root" worktree list --porcelain)"; then
    echo "[#$num] reusing worktree $wt" >&2
  else
    reused=""
    # OPT-IN (KIT_WT_POOL=1): recycle an idle, already-landed worktree instead of creating one.
    # Safe by construction: _wt_pool_find only returns a clean, merged, session-free tree, and we
    # only attempt it when the new branch does not yet exist — so re-pointing can't collide with a
    # branch checked out elsewhere. Any hiccup leaves `reused` empty and falls through to the
    # unchanged create path below; with the flag off this whole block is skipped.
    if [[ "${KIT_WT_POOL:-0}" == "1" ]] && ! git -C "$root" show-ref --verify --quiet "refs/heads/$branch"; then
      cand="$(_wt_pool_find "$root" "$wt")"
      if [[ -n "$cand" ]] && git -C "$root" worktree move "$cand" "$wt" >/dev/null 2>&1; then
        # The recycled tree is now at the conventional path with its env + dependencies intact
        # (they moved with the dir — the pool's whole payoff). Re-point it to a fresh branch off
        # the latest develop; the clean+merged+branch-absent preconditions make -B reliable.
        git -C "$wt" checkout -B "$branch" origin/${KIT_BASE_BRANCH:-main} >/dev/null 2>&1 || true
        reused="1"
        echo "[#$num] reused idle worktree $wt" >&2
      fi
    fi
    if [[ -z "$reused" ]]; then
      git -C "$root" worktree add -B "$branch" "$wt" origin/${KIT_BASE_BRANCH:-main} >/dev/null 2>&1 \
        || { if [[ -n "$_claimed" ]]; then sreg_release "$root" "$num" 2>/dev/null || true; fi
             echo "[#$num] worktree add failed (branch $branch may exist elsewhere)" >&2; return 1; }
      echo "[#$num] created worktree $wt (branch $branch)" >&2
    fi
  fi

  # Bootstrap the worktree for local dev: copy local env, install deps, assign a dev port (#773).
  # Best-effort — a bootstrap hiccup never fails the start.
  wt_bootstrap "$root" "$wt" "$num" || true

  # Register with zoxide so `kit cd <issue|slug>` can jump here (no-op when zoxide is absent).
  command -v zoxide >/dev/null && zoxide add "$wt" >/dev/null 2>&1 || true

  # Mark the issue In Progress on the board. The board's built-in automations own the other
  # transitions server-side (Item added→Todo, PR linked→In Review, closed/merged→Done) — but GitHub
  # has no "branch started" trigger, so the kit owns In Progress. Best-effort: a board or GraphQL
  # failure after the worktree exists prints one notice and never fails the start (#813).
  _wt_board_in_progress "$root" "$num" || true

  echo "$wt|$branch|$num"
  return 0
}

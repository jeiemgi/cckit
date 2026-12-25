#!/bin/sh
# kit-task-ops-test.sh — self-test for kit-task-ops.sh pure helpers under bash AND zsh.
# Network-free: the parsers + body composers, and kto_task_pr against a bare origin with no forge.
# Run:  bash lib/verbs/kit-task-ops-test.sh
# errors: strict — a test runner: rc 1 on any failed assertion

dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)

if [ -n "${KTO_TEST_INNER:-}" ]; then
  . "$dir/kit-task-ops.sh"
  fail=0

  eq() { # <label> <got> <want>
    if [ "$2" != "$3" ]; then
      echo "FAIL($KTO_TEST_INNER): $1 -> '[$2]', want '[$3]'"
      fail=1
    fi
  }

  # kto_branch_issue_number
  eq "branch feat/173-x"   "$(kto_branch_issue_number 'feat/173-admin-clerk')" "173"
  eq "branch fix/46-y"     "$(kto_branch_issue_number 'fix/46-roadmap')"       "46"
  eq "branch develop"      "$(kto_branch_issue_number 'develop')"              ""
  eq "branch effort/851-z" "$(kto_branch_issue_number 'effort/851-tail')"      "851"

  # kto_base_branch / kto_board_enabled (portability toggles)
  eq "base default"        "$(unset KIT_BASE_BRANCH; kto_base_branch)"      "main"
  eq "base override"       "$(KIT_BASE_BRANCH=main; kto_base_branch)"       "main"
  eq "base explicit wins"  "$(KIT_BASE_BRANCH=develop; kto_base_branch release)" "release"
  eq "base explicit empty" "$(KIT_BASE_BRANCH=develop; kto_base_branch '')"  "develop"
  # The board is on by default — given a forge (it is GraphQL on GitHub): with none it is skipped.
  if ( unset KIT_PROJECTS_V2; CCKIT_FORGE=github kto_board_enabled ); then eq "board default on" "on" "on"; else eq "board default on" "off" "on"; fi
  if ( unset KIT_PROJECTS_V2; CCKIT_FORGE=none kto_board_enabled 2>/dev/null ); then eq "board off with no forge" "on" "off"; else eq "board off with no forge" "off" "off"; fi
  ( KIT_PROJECTS_V2=false; if kto_board_enabled; then exit 0; else exit 1; fi ) \
    && eq "board off" "on" "off" || eq "board off" "off" "off"
  # GraphQL unavailable and REST cannot name the board: skip with one notice, never a crash (#813).
  board_err="$(mktemp)"
  if ( unset KIT_PROJECTS_V2 KIT_OWNER KIT_PROJECT_NUMBER; CCKIT_FORGE=github CCKIT_GRAPHQL=0 kto_board_enabled 2>"$board_err" ); then
    eq "board skipped when GraphQL is unavailable" "on" "off"
  else
    eq "board skipped when GraphQL is unavailable" "off" "off"
  fi
  case "$(cat "$board_err")" in
    *"board step skipped (GraphQL unavailable"*) eq "GraphQL-unavailable skip prints one notice" "yes" "yes" ;;
    *) eq "GraphQL-unavailable skip prints one notice" "no" "yes" ;;
  esac
  rm -f "$board_err"

  # kto_labels_kind
  eq "kind from labels"  "$(kto_labels_kind 'kind:feat,priority:p2')" "feat"

  # kto_pr_title — Conventional Commit PR titles (the squash-merge subject the commit gate reads)
  . "$dir/../core/commitlint.sh"   # the shared validator kto_pr_title reuses to honor a conventional summary
  eq "task→feat + effort prefix stripped" \
     "$(kto_pr_title '[Effort 182] 1 · Enforce Conventional Commits' '' 'kind:task,priority:p1')" \
     "feat: Enforce Conventional Commits"
  eq "double prefix [Effort] N · [Tag]" \
     "$(kto_pr_title '[Effort] 86 · [Core] Plan future work' '' 'kind:task')" \
     "feat: Plan future work"
  eq "plain bug label → fix" \
     "$(kto_pr_title 'mail hook goes silent' '' 'bug')" \
     "fix: mail hook goes silent"
  eq "kind:chore → chore" \
     "$(kto_pr_title '[Effort 75] 7 · rich rendering' '' 'kind:chore')" \
     "chore: rich rendering"
  eq "kind:post (content kind) → docs, never feat" \
     "$(kto_pr_title 'Write the spring newsletter' '' 'kind:post')" \
     "docs: Write the spring newsletter"
  eq "kind:research (content kind) → docs" \
     "$(kto_pr_title 'Competitor pricing pages' '' 'kind:research')" \
     "docs: Competitor pricing pages"
  eq "kind:fix → fix" \
     "$(kto_pr_title 'broken link' '' 'kind:fix')" \
     "fix: broken link"
  eq "conventional summary wins over derivation" \
     "$(kto_pr_title '[Effort 182] 2 · Publish to npm' 'ci: publish via OIDC' 'kind:task')" \
     "ci: publish via OIDC"
  eq "titleStyle issue-title → the issue title verbatim" \
     "$(KIT_PR_TITLE_STYLE=issue-title kto_pr_title '[Effort 182] 1 · Enforce it' 'ci: x' 'kind:task')" \
     "[Effort 182] 1 · Enforce it"
  # The trailing token (E546.1), when the issue number is given
  eq "standalone issue → [#N]" \
     "$(kto_pr_title 'mail hook goes silent' '' 'bug' 209)" \
     "fix: mail hook goes silent [#209]"
  eq "new sub title → [E<n>.<s>]" \
     "$(kto_pr_title '[E546.1] One naming convention' '' 'kind:feat' 567)" \
     "feat: One naming convention [E546.1]"
  eq "legacy sub title → [E<n>.<s>]" \
     "$(kto_pr_title '[Effort 182] 2 · Publish to npm' 'ci: publish via OIDC' 'kind:task' 184)" \
     "ci: publish via OIDC [E182.2]"
  eq "a summary that carries a token keeps it" \
     "$(kto_pr_title 'x' 'fix(start): keep it [#12]' 'kind:task' 12)" \
     "fix(start): keep it [#12]"
  eq "issue-title style appends nothing" \
     "$(KIT_PR_TITLE_STYLE=issue-title kto_pr_title 'Enforce it' '' 'kind:task' 12)" \
     "Enforce it"
  if naming_title_lint pr "$(kto_pr_title '[E546.1] One naming convention' '' 'kind:feat' 567)" 2>/dev/null; then :; else eq "generated PR title passes the naming lint" "no" "yes"; fi
  eq "titleStyle conventional (explicit) → derive" \
     "$(KIT_PR_TITLE_STYLE=conventional kto_pr_title 'mail hook goes silent' '' 'bug')" \
     "fix: mail hook goes silent"
  eq "non-conventional summary ignored → derive" \
     "$(kto_pr_title 'Benchmark harness' 'ported a harness' 'kind:feat')" \
     "feat: Benchmark harness"

  # pr.orchestratorSection: off by default, a 2-line section first when on
  ob="$(kto_compose_pr_body 42 'S.' 'Fix the thing')"
  case "$ob" in *"For the orchestrator"*) echo "FAIL($KTO_TEST_INNER): orchestrator section present by default"; fail=1 ;; *) ;; esac
  ob="$(KIT_PR_ORCHESTRATOR_SECTION=true kto_compose_pr_body 42 'S.' 'Fix the thing')"
  eq "orchestrator section opens the body" "$(printf '%s\n' "$ob" | sed -n 1p)" "## For the orchestrator"
  eq "orchestrator line 1 = id + title"   "$(printf '%s\n' "$ob" | sed -n 3p)" "#42 · Fix the thing"
  eq "orchestrator line 2 = what to review" "$(printf '%s\n' "$ob" | sed -n 4p)" "Review: the summary below and the diff."
  case "$ob" in *"Closes #42"*) ;; *) echo "FAIL($KTO_TEST_INNER): Closes line lost with the section on"; fail=1 ;; esac
  # A summary that already holds the section (an agent's own body) gets no second copy.
  own=$'## For the orchestrator\n\n#42 · Fix the thing\nReview: the parser change.\n\nDid the thing.'
  ob="$(KIT_PR_ORCHESTRATOR_SECTION=true kto_compose_pr_body 42 "$own" 'Fix the thing')"
  eq "orchestrator section printed once when the summary has it" \
     "$(printf '%s\n' "$ob" | grep -c '^## For the orchestrator$')" "1"
  case "$ob" in *"Review: the parser change."*) ;; *) echo "FAIL($KTO_TEST_INNER): the summary's own section was dropped"; fail=1 ;; esac

  # kto_compose_pr_body must carry Closes #N and the Summary
  body="$(kto_compose_pr_body 42 'Did the thing.')"
  case "$body" in *"Closes #42"*) ;; *) echo "FAIL($KTO_TEST_INNER): pr body missing Closes #42"; fail=1 ;; esac
  case "$body" in *"Did the thing."*) ;; *) echo "FAIL($KTO_TEST_INNER): pr body missing summary"; fail=1 ;; esac

  # pr.bodyStyle = content (#418): draft-and-review wording, none of the code wording
  eq "body style defaults to code" "$(kto_pr_body_style)" "code"
  eq "body style content"          "$(KIT_PR_BODY_STYLE=content kto_pr_body_style)" "content"
  eq "an unknown body style is code" "$(KIT_PR_BODY_STYLE=fancy kto_pr_body_style)" "code"
  case "$body" in *"Reproduced manually"*"in the diff"*) ;; *) echo "FAIL($KTO_TEST_INNER): the code body lost its Verification wording"; fail=1 ;; esac
  cb="$(KIT_PR_BODY_STYLE=content kto_compose_pr_body 42 'Drafted the post.')"
  case "$cb" in *"Closes #42"*) ;; *) echo "FAIL($KTO_TEST_INNER): content body missing Closes #42"; fail=1 ;; esac
  case "$cb" in *"Drafted the post."*) ;; *) echo "FAIL($KTO_TEST_INNER): content body missing summary"; fail=1 ;; esac
  case "$cb" in *"## Review"*"Read the draft from start to finish"*"The voice matches the brand guide"*) ;; *) echo "FAIL($KTO_TEST_INNER): content body missing the review checklist"; fail=1 ;; esac
  for w in "diff" "Reproduced manually" "## Verification" "styles render"; do
    case "$cb" in *"$w"*) echo "FAIL($KTO_TEST_INNER): content body still says '$w'"; fail=1 ;; esac
  done
  cb="$(KIT_PR_BODY_STYLE=content KIT_PR_ORCHESTRATOR_SECTION=true kto_compose_pr_body 42 'S.' 'Spring post')"
  eq "content orchestrator line 2" "$(printf '%s\n' "$cb" | sed -n 4p)" "Review: the summary below and the changed files."

  # pr.bodyStyle = report: the author's five sections, checked; the body is Closes + the author's text
  eq "body style report" "$(KIT_PR_BODY_STYLE=report kto_pr_body_style)" "report"
  rb=$'## Done\n\n- Changed the parser.\n\n## Verified\n\n- `bash t.sh` -> ok\n\n## Assumed\n\nnone\n\n## Not tested\n\nnone\n\n## Your decision\n\nnone'
  kto_report_body_check "$rb" 2>/dev/null || { echo "FAIL($KTO_TEST_INNER): a full report body was refused"; fail=1; }
  if kto_report_body_check 'Did the thing.' 2>/dev/null; then echo "FAIL($KTO_TEST_INNER): a plain summary passed the report check"; fail=1; fi
  rmiss="$(kto_report_body_check $'## Done\n\nx\n\n## Verified\n\nx' 2>&1 >/dev/null)"
  case "$rmiss" in *"missing section: ## Assumed"*"missing section: ## Your decision"*) ;; *) echo "FAIL($KTO_TEST_INNER): the report check did not name the missing sections: $rmiss"; fail=1 ;; esac
  rempty="$(kto_report_body_check "${rb%none}" 2>&1 >/dev/null)"
  case "$rempty" in *"## Your decision is empty"*) ;; *) echo "FAIL($KTO_TEST_INNER): an empty section passed: $rempty"; fail=1 ;; esac
  rord=$'## Verified\n\nx\n\n## Done\n\nx\n\n## Assumed\n\nx\n\n## Not tested\n\nx\n\n## Your decision\n\nx'
  if kto_report_body_check "$rord" 2>/dev/null; then echo "FAIL($KTO_TEST_INNER): sections out of order passed"; fail=1; fi
  rpb="$(KIT_PR_BODY_STYLE=report kto_compose_pr_body 42 "$rb")"
  case "$rpb" in *"Closes #42"*"## Done"*"## Your decision"*) ;; *) echo "FAIL($KTO_TEST_INNER): report body lost Closes or the author's sections"; fail=1 ;; esac
  for w in "## Summary" "## Verification" "Reproduced manually"; do
    case "$rpb" in *"$w"*) echo "FAIL($KTO_TEST_INNER): report body still carries '$w'"; fail=1 ;; esac
  done

  # pr.titleScopesFile: the title's scope must be listed; unset means no check
  scd="$(mktemp -d)"; printf '# areas\nstore\napi\n' > "$scd/areas"
  kto_pr_title_scope_check 'feat: anything' || { echo "FAIL($KTO_TEST_INNER): scope check ran with no file set"; fail=1; }
  KIT_PR_TITLE_SCOPES_FILE="$scd/areas" kto_pr_title_scope_check 'fix(store): cart keeps the code [#7]' 2>/dev/null \
    || { echo "FAIL($KTO_TEST_INNER): a listed scope was refused"; fail=1; }
  if KIT_PR_TITLE_SCOPES_FILE="$scd/areas" kto_pr_title_scope_check 'fix(cart): x [#7]' 2>/dev/null; then echo "FAIL($KTO_TEST_INNER): an unlisted scope passed"; fail=1; fi
  if KIT_PR_TITLE_SCOPES_FILE="$scd/areas" kto_pr_title_scope_check 'fix: x [#7]' 2>/dev/null; then echo "FAIL($KTO_TEST_INNER): a title with no scope passed"; fail=1; fi
  if KIT_PR_TITLE_SCOPES_FILE="$scd/nope" kto_pr_title_scope_check 'fix(store): x' 2>/dev/null; then echo "FAIL($KTO_TEST_INNER): a missing scopes file passed"; fail=1; fi
  rm -rf "$scd"

  # kto_compose_issue_body must include the user body, and the Plan + Blocked lines when given
  ib="$(kto_compose_issue_body 'Context here' 'apps/admin/p.mdx' '#9')"
  case "$ib" in *"Context here"*) ;; *) echo "FAIL($KTO_TEST_INNER): issue body missing user body"; fail=1 ;; esac
  case "$ib" in *"**Plan:**"*) ;; *) echo "FAIL($KTO_TEST_INNER): issue body missing Plan line"; fail=1 ;; esac
  case "$ib" in *"**Blocked by:** #9"*) ;; *) echo "FAIL($KTO_TEST_INNER): issue body missing Blocked line"; fail=1 ;; esac
  ib2="$(kto_compose_issue_body 'Only body' '' '')"
  case "$ib2" in *"**Plan:**"*) echo "FAIL($KTO_TEST_INNER): issue body has Plan line when none given"; fail=1 ;; *) ;; esac

  # kto_task_pr commits every file the gate saw (#649): a NEW file that is not ignored lands in the
  # commit beside the tracked edit; a file .gitignore lists (the copied .env.local) never does.
  # Fixture: a bare origin + a clone on a <kind>/<N>-<slug> branch, no forge (commit + push only).
  prt="$(mktemp -d)"
  git init -q --bare "$prt/origin.git"
  git clone -q "$prt/origin.git" "$prt/work" 2>/dev/null
  git -C "$prt/work" -c user.name=t -c user.email=t@t checkout -q -b main 2>/dev/null
  printf 'base\n' > "$prt/work/tracked.txt"
  printf '.env.local\n' > "$prt/work/.gitignore"
  git -C "$prt/work" add tracked.txt .gitignore
  git -C "$prt/work" -c user.name=t -c user.email=t@t -c commit.gpgsign=false commit -q -m base
  git -C "$prt/work" push -q origin main 2>/dev/null
  git -C "$prt/work" checkout -q -b fix/7-new-file
  printf 'edited\n' > "$prt/work/tracked.txt"
  printf 'new\n' > "$prt/work/brand-new.txt"
  printf 'SECRET=1\n' > "$prt/work/.env.local"
  git -C "$prt/work" config commit.gpgsign false
  git -C "$prt/work" config user.name t
  git -C "$prt/work" config user.email t@t
  prout="$(cd "$prt/work" && CCKIT_FORGE=none KIT_BASE_BRANCH=main kto_task_pr 7 "fix: add the new file" 2>&1)"; prrc=$?
  eq "pr (no forge): rc 0" "$prrc" "0"
  prfiles="$(git -C "$prt/work" show --name-only --format= HEAD | sort | tr '\n' ' ')"
  eq "pr commits the tracked edit and the new file" "$prfiles" "brand-new.txt tracked.txt "
  case "$prout" in *"brand-new.txt"*) ;; *) echo "FAIL($KTO_TEST_INNER): pr output does not name the new file it committed"; fail=1 ;; esac
  eq "pr leaves the ignored .env.local out of the commit" "$(git -C "$prt/work" ls-files --error-unmatch .env.local 2>/dev/null)" ""
  eq "pr leaves nothing uncommitted" "$(git -C "$prt/work" status --porcelain)" ""
  eq "pr pushed the branch" "$(git -C "$prt/origin.git" rev-parse --verify -q refs/heads/fix/7-new-file | wc -c | tr -d ' ')" "41"

  # --title + --body-file under pr.bodyStyle = report: a body without the sections is refused before
  # any commit; a full body and a scoped title go through, and the title keeps the author's scope.
  printf 'api\n' > "$prt/work/.areas"
  printf 'more\n' >> "$prt/work/tracked.txt"
  printf 'Did the thing.\n' > "$prt/thin.md"
  printf '%s\n' "$rb" > "$prt/full.md"
  head0="$(git -C "$prt/work" rev-parse HEAD)"
  rout="$(cd "$prt/work" && CCKIT_FORGE=none KIT_BASE_BRANCH=main KIT_PR_BODY_STYLE=report KIT_PR_TITLE_SCOPES_FILE=.areas \
    kto_task_pr 7 --title 'fix(api): parser keeps the token' --body-file "$prt/thin.md" 2>&1)"; rrc=$?
  eq "report pr: a thin body is refused" "$rrc" "1"
  eq "report pr: nothing committed on refusal" "$(git -C "$prt/work" rev-parse HEAD)" "$head0"
  case "$rout" in *"missing section: ## Done"*) ;; *) echo "FAIL($KTO_TEST_INNER): refusal did not name the section: $rout"; fail=1 ;; esac
  rout="$(cd "$prt/work" && CCKIT_FORGE=none KIT_BASE_BRANCH=main KIT_PR_BODY_STYLE=report KIT_PR_TITLE_SCOPES_FILE=.areas \
    kto_task_pr 7 --title 'fix(store): parser keeps the token' --body-file "$prt/full.md" 2>&1)"; rrc=$?
  eq "report pr: an unlisted scope is refused" "$rrc" "1"
  rout="$(cd "$prt/work" && CCKIT_FORGE=none KIT_BASE_BRANCH=main KIT_PR_BODY_STYLE=report KIT_PR_TITLE_SCOPES_FILE=.areas \
    kto_task_pr 7 --title 'fix(api): parser keeps the token' --body-file "$prt/full.md" 2>&1)"; rrc=$?
  eq "report pr: full body + scoped title, rc 0" "$rrc" "0"
  eq "report pr: commit subject is the title with its token" "$(git -C "$prt/work" log -1 --format=%s)" "fix(api): parser keeps the token [#7]"
  rout="$(cd "$prt/work" && CCKIT_FORGE=none KIT_BASE_BRANCH=main kto_task_pr 7 --title 'Parser keeps the token' 'S.' 2>&1)"; rrc=$?
  eq "pr: a non-conventional --title is refused" "$rrc" "1"
  rm -rf "$prt"

  if [ "$fail" -eq 0 ]; then echo "PASS($KTO_TEST_INNER): kit-task-ops helpers"; fi
  exit "$fail"
fi

# Outer: re-run under each available shell.
rc=0
for sh in bash zsh; do
  command -v "$sh" >/dev/null 2>&1 || continue
  KTO_TEST_INNER="$sh" "$sh" "$0" || rc=1
done
exit "$rc"

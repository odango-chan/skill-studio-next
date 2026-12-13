#!/usr/bin/env bash
# ci-step.sh — run one report-only governance check/test command and ALWAYS
# append a verdict to $GITHUB_STEP_SUMMARY, including the FAIL path.
#
# Why this exists (P2-04): GitHub runs `shell: bash` steps as
#   bash --noprofile --norc -e -o pipefail {0}
# Under `set -e` + `pipefail`, the old inline `node ... | tee file` lines
# aborted the step as soon as a check exited nonzero, so `status=${PIPESTATUS[0]}`,
# `cat stderr` and `>> "$GITHUB_STEP_SUMMARY"` were dead code on FAIL and no
# Step Summary was written. This helper disables errexit around the pipeline,
# captures the command's own status from ${PIPESTATUS[0]}, writes the summary,
# and only then exits with that status.
#
# Report-only contract: this helper never turns a FAIL into a PASS. The caller
# keeps `continue-on-error: true` and no required checks / branch protection
# are configured.
#
# Usage:
#   bash scripts/governance/ci-step.sh --title 'check-agent-entry.mjs' \
#     [--label 'Agent entry check (report-only)'] [--format json|text] \
#     [--note '<extra summary line>'] [--require-matches '<glob>'] \
#     [--tail-lines 40] -- node scripts/governance/check-agent-entry.mjs --json
#
# Local reproduction with the same shell flags as the GitHub runner:
#   GITHUB_STEP_SUMMARY=/tmp/summary.md \
#     bash --noprofile --norc -e -o pipefail scripts/governance/ci-step.sh \
#     --title 'check-agent-entry.mjs' --format json \
#     -- node scripts/governance/check-agent-entry.mjs --json
#
# The helper is read-only with respect to the repository: captured stdout and
# stderr live in `mktemp -d` and are removed on exit. It echoes only the given
# command plus that command's own output; it never prints the environment, so
# no secret is copied into logs or the Step Summary.

set +e
set -u -o pipefail

usage() {
  cat <<'USAGE'
Usage:
  bash scripts/governance/ci-step.sh --title <heading> [options] -- <command...>

Options:
  --title <text>            Step Summary heading. Required.
  --label <text>            Human label used in console logs (default: title).
  --format <json|text>      Fence language for the captured output on PASS
                            (default: text).
  --note <text>             Extra blockquote line appended to the summary.
                            May be repeated.
  --require-matches <glob>  If the glob matches no files, write a PASS summary
                            ("nothing to run") and exit 0 without running.
  --tail-lines <n>          Lines of captured stdout shown under Diagnostics
                            on FAIL (default: 40).
  --                        End of helper options; the real command follows.

Environment:
  GITHUB_STEP_SUMMARY       Appended to. If unset (plain local run) the helper
                            warns and skips the summary, still propagating the
                            captured exit status.

Exit status:
  The captured command's own exit status: 0 = PASS, 1 = check/test FAIL,
  2 = usage or internal error. Report-only CI relies on
  `continue-on-error: true` at the workflow step, not on hiding this status.
USAGE
}

fail_usage() {
  printf 'ci-step: ERROR: %s\n' "$1" >&2
  usage >&2
  exit 2
}

title=''
label=''
format='text'
require_matches=''
tail_lines='40'
notes=()

while [ "$#" -gt 0 ]; do
  case "$1" in
    --)
      shift
      break
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    --title|--label|--format|--note|--require-matches|--tail-lines)
      opt="$1"
      shift
      if [ "$#" -eq 0 ]; then
        fail_usage "missing value for $opt"
      fi
      value="$1"
      shift
      case "$opt" in
        --title) title="$value" ;;
        --label) label="$value" ;;
        --format) format="$value" ;;
        --note) notes+=("$value") ;;
        --require-matches) require_matches="$value" ;;
        --tail-lines) tail_lines="$value" ;;
      esac
      ;;
    *)
      fail_usage "unknown argument: $1"
      ;;
  esac
done

[ -n "$title" ] || fail_usage '--title is required'
[ "$#" -gt 0 ] || fail_usage 'missing command after --'
[ -n "$label" ] || label="$title"

case "$format" in
  json|text) ;;
  *) fail_usage "--format must be json or text (got: $format)" ;;
esac

case "$tail_lines" in
  ''|*[!0-9]*) fail_usage "--tail-lines must be a non-negative integer (got: $tail_lines)" ;;
esac

# Human-readable command for the summary/logs; %q keeps arguments quotable.
command_display=''
for arg in "$@"; do
  if [ -z "$command_display" ]; then
    command_display=$(printf '%q' "$arg")
  else
    command_display="${command_display} $(printf '%q' "$arg")"
  fi
done

tmpdir=$(mktemp -d "${TMPDIR:-/tmp}/ci-step.XXXXXX") || {
  printf 'ci-step: ERROR: cannot create a temp directory\n' >&2
  exit 2
}
cleanup() { rm -rf "$tmpdir"; }
trap cleanup EXIT HUP INT TERM

stdout_file="$tmpdir/stdout"
stderr_file="$tmpdir/stderr"
: > "$stdout_file"
: > "$stderr_file"

summary_path="${GITHUB_STEP_SUMMARY:-}"
if [ -n "$summary_path" ] && [ ! -e "$summary_path" ]; then
  : > "$summary_path" 2>/dev/null || {
    printf 'ci-step: WARNING: cannot create $GITHUB_STEP_SUMMARY at %s\n' "$summary_path" >&2
    summary_path=''
  }
fi

# Optional guard preserved from the old test step: if the glob matches nothing,
# report PASS with "nothing to run" instead of invoking node --test with a
# literal pattern. The glob is expanded here, not by the caller's shell.
if [ -n "$require_matches" ]; then
  shopt -s nullglob
  matches=( $require_matches )
  shopt -u nullglob
  if [ "${#matches[@]}" -eq 0 ]; then
    printf 'ci-step: %s: PASS (nothing matched %s)\n' "$label" "$require_matches"
    if [ -n "$summary_path" ]; then
      {
        printf '### %s\n\n' "$title"
        printf '**Result: PASS** (exit code `0`)\n\n'
        printf 'No files matched `%s`; nothing to run.\n' "$require_matches"
      } >> "$summary_path"
    fi
    exit 0
  fi
fi

printf 'ci-step: %s: running: %s\n' "$label" "$command_display"

# The critical part: errexit is off, the pipeline is allowed to fail, and the
# raw command status is read from the first pipeline element immediately.
set +e
"$@" 2>"$stderr_file" | tee "$stdout_file"
status=${PIPESTATUS[0]}
set +e

if [ -s "$stderr_file" ]; then
  cat "$stderr_file" >&2
fi

if [ "$status" -eq 0 ]; then
  verdict='PASS'
else
  verdict='FAIL'
fi

if [ -z "$summary_path" ]; then
  printf 'ci-step: WARNING: GITHUB_STEP_SUMMARY is not set; summary skipped (local run)\n' >&2
else
  {
    printf '### %s\n\n' "$title"
    if [ "$label" != "$title" ]; then
      printf '%s\n\n' "$label"
    fi
    if [ "$status" -eq 0 ]; then
      printf '**Result: PASS** (exit code `0`)\n\n'
    else
      printf '**Result: FAIL** (exit code `%s`)\n\n' "$status"
    fi
    printf '**Command:** `%s`\n\n' "$command_display"

    for note in ${notes[@]+"${notes[@]}"}; do
      printf '> %s\n\n' "$note"
    done

    if [ "$status" -eq 0 ]; then
      printf '#### Output\n\n```%s\n' "$format"
      if [ -s "$stdout_file" ]; then
        cat "$stdout_file"
      else
        printf '(empty)\n'
      fi
      printf '```\n'
    else
      printf '#### Diagnostics\n\n'
      printf 'stderr:\n\n```text\n'
      if [ -s "$stderr_file" ]; then
        cat "$stderr_file"
      else
        printf '(empty)\n'
      fi
      printf '```\n\n'
      printf 'Failing output (tail -n %s):\n\n```text\n' "$tail_lines"
      if [ -s "$stdout_file" ]; then
        tail -n "$tail_lines" "$stdout_file"
      else
        printf '(empty)\n'
      fi
      printf '```\n'
    fi
  } >> "$summary_path"
fi

printf 'ci-step: %s: %s (exit %s)\n' "$label" "$verdict" "$status"
exit "$status"

#!/usr/bin/env bash
#
# Prints one line per change in the deploy run of a tag, then a RESULT line.
# Exit codes: 0 deployed, 1 the run did not succeed, 2 outcome unknown.
# Everything goes to stdout, because only stdout is reported while it runs.

set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: $0 <tag>"
  exit 2
fi

TAG="$1"
WORKFLOW="build-containers.yml"
POLL_SECONDS="${POLL_SECONDS:-30}"
HEARTBEAT_SECONDS=180
FIND_ATTEMPTS=12
MAX_FAILURES=20

cd "$(dirname "${BASH_SOURCE[0]}")"

RUN=""
FIND_ERROR=""
for ((i = 0; i < FIND_ATTEMPTS; i++)); do
  if RUN="$(gh run list --workflow "$WORKFLOW" --branch "$TAG" --limit 1 \
    --json databaseId,url --jq '.[] | "\(.databaseId) \(.url)"' 2>&1)"; then
    FIND_ERROR=""
    [[ -n "$RUN" ]] && break
  else
    FIND_ERROR=" (${RUN%%$'\n'*})"
    RUN=""
  fi
  sleep $((POLL_SECONDS / 3))
done

if [[ -z "$RUN" ]]; then
  echo "RESULT ${TAG}: no ${WORKFLOW} run found, outcome unknown${FIND_ERROR}"
  exit 2
fi

read -r RUN_ID URL <<<"$RUN"
echo "Watching ${TAG}, run ${RUN_ID}: ${URL}"

# First line: status, conclusion and run time. Then one line per job.
JQ='
  def took(from; to): (to - from | floor) | "\(. / 60 | floor)m\(. % 60)s";
  "\(.status) \(if .conclusion == "" then "none" else .conclusion end) \(took(.startedAt | fromdate; if .status == "completed" then ([.jobs[].completedAt | fromdate] | max // now) else now end))",
  (.jobs[] |
    if .status == "completed" then
      ([.steps[] | select(.conclusion == "failure") | .name] | join(", ")) as $failed |
      "\(.name): \(.conclusion)" +
      (if .conclusion == "skipped" then "" else " in " + took(.startedAt | fromdate; .completedAt | fromdate) end) +
      (if $failed == "" then "" else ", failed step: \($failed)" end)
    elif .status == "in_progress" then
      "\(.name): \([.steps[] | select(.status == "in_progress") | .name][0] // "running")"
    else
      "\(.name): \(.status)"
    end)
'

SEEN=$'\n'
FAILURES=0
LAST_OUTPUT=$SECONDS

while true; do
  if ! STATE="$(gh run view "$RUN_ID" --json status,conclusion,startedAt,jobs --jq "$JQ" 2>&1)"; then
    FAILURES=$((FAILURES + 1))
    if [[ $FAILURES -eq 5 ]]; then
      echo "GitHub has not answered ${FAILURES} times in a row, still trying: ${STATE%%$'\n'*}"
    elif [[ $FAILURES -ge $MAX_FAILURES ]]; then
      echo "RESULT ${TAG}: lost contact with GitHub, outcome unknown: ${URL}"
      exit 2
    fi
    sleep "$POLL_SECONDS"
    continue
  fi
  FAILURES=0

  { read -r STATUS CONCLUSION ELAPSED; JOBS="$(cat)"; } <<<"$STATE"

  while IFS= read -r LINE; do
    if [[ -n "$LINE" && "$SEEN" != *$'\n'"$LINE"$'\n'* ]]; then
      echo "$LINE"
      SEEN+="$LINE"$'\n'
      LAST_OUTPUT=$SECONDS
    fi
  done <<<"$JOBS"

  if [[ "$STATUS" == "completed" ]]; then
    echo "RESULT ${TAG}: ${CONCLUSION} after ${ELAPSED}, run ${RUN_ID}: ${URL}"
    [[ "$CONCLUSION" == "success" ]] && exit 0
    exit 1
  fi

  if ((SECONDS - LAST_OUTPUT >= HEARTBEAT_SECONDS)); then
    echo "Still running after ${ELAPSED}: ${JOBS##*$'\n'}"
    LAST_OUTPUT=$SECONDS
  fi

  sleep "$POLL_SECONDS"
done

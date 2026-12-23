#!/usr/bin/env bash
#
# Bumps the highest vX.Y.Z tag and pushes the new tag, which triggers the deploy.
# Exit codes: 0 released, 1 error, 3 needs confirmation (rerun with --yes),
# 4 push outcome unknown.

set -euo pipefail

usage() {
  echo "Usage: $0 <major|minor|patch> [--yes] [--dry-run]" >&2
  exit 1
}

if [[ $# -lt 1 ]]; then
  usage
fi

TYPE="$1"
shift
case "$TYPE" in
  major|minor|patch) ;;
  *)
    echo "Error: invalid bump type '$TYPE'. Expected major, minor, or patch." >&2
    usage
    ;;
esac

YES=false
DRY_RUN=false
for ARG in "$@"; do
  case "$ARG" in
    --yes) YES=true ;;
    --dry-run) DRY_RUN=true ;;
    *)
      echo "Error: unknown option '$ARG'" >&2
      usage
      ;;
  esac
done

cd "$(git rev-parse --show-toplevel)"

BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [[ "$BRANCH" != "main" ]]; then
  echo "Error: deploys run from main, but the current branch is '$BRANCH'" >&2
  exit 1
fi

if ! git fetch --quiet --tags origin main; then
  echo "Error: could not fetch main and tags from origin" >&2
  exit 1
fi

if ! git merge-base --is-ancestor origin/main HEAD; then
  echo "Error: main is behind or has diverged from origin/main. Pull first." >&2
  exit 1
fi

CURRENT="$(git tag --list 'v*' --sort=version:refname | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | tail -n 1 || true)"
if [[ -z "$CURRENT" ]]; then
  echo "Error: no vX.Y.Z tag found to bump" >&2
  exit 1
fi

IFS='.' read -r MAJOR MINOR PATCH <<<"${CURRENT#v}"

case "$TYPE" in
  major)
    MAJOR=$((MAJOR + 1))
    MINOR=0
    PATCH=0
    ;;
  minor)
    MINOR=$((MINOR + 1))
    PATCH=0
    ;;
  patch)
    PATCH=$((PATCH + 1))
    ;;
esac

TAG="v${MAJOR}.${MINOR}.${PATCH}"

DIRTY="$(git status --porcelain)"
COMMITS="$(git log --oneline "${CURRENT}..HEAD")"
UNPUSHED="$(git rev-list --count origin/main..HEAD)"

echo "Version: ${CURRENT} -> ${TAG} (${TYPE})"
echo "Commits since ${CURRENT}:"
echo "${COMMITS:-(none)}"
if [[ "$UNPUSHED" -gt 0 ]]; then
  echo "Commits on main to push along with the tag: ${UNPUSHED}"
fi

if [[ "$YES" == false && ( -n "$DIRTY" || -z "$COMMITS" ) ]]; then
  echo
  echo "Needs confirmation:"
  if [[ -z "$COMMITS" ]]; then
    echo "- There are no new commits since ${CURRENT}."
  fi
  if [[ -n "$DIRTY" ]]; then
    echo "- These uncommitted changes will not be in the release:"
    echo "$DIRTY"
  fi
  exit 3
fi

if [[ "$DRY_RUN" == true ]]; then
  echo "Dry run: nothing was tagged or pushed"
  exit 0
fi

git tag "$TAG"

# Only this tag is pushed, because every pushed tag starts a deploy.
if ! git push --atomic origin HEAD:refs/heads/main "refs/tags/${TAG}"; then
  # The push can land even when the reply is lost, so ask origin.
  REMOTE_STATUS=0
  git ls-remote --exit-code --tags origin "refs/tags/${TAG}" >/dev/null || REMOTE_STATUS=$?
  if [[ $REMOTE_STATUS -eq 2 ]]; then
    git tag -d "$TAG" >/dev/null
    echo "Error: push failed, so nothing was deployed and the local tag ${TAG} was removed" >&2
    exit 1
  elif [[ $REMOTE_STATUS -ne 0 ]]; then
    echo "Error: push failed and origin cannot be reached, so ${TAG} may or may not be deploying" >&2
    exit 4
  fi
  echo "The push reported an error, but origin has ${TAG}"
fi

echo "Pushed ${TAG}"

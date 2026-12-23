---
name: deploy-ppp
description: Deploy Post++ to production. Bumps the version, pushes the git tag that triggers the deploy workflow, then reports progress until it finishes.
argument-hint: '[patch|minor|major]'
disable-model-invocation: true
allowed-tools:
  - Bash("${CLAUDE_SKILL_DIR}/scripts/release.sh" *)
  - Bash("${CLAUDE_SKILL_DIR}/scripts/watch.sh" *)
  - Bash(gh run view *)
  - Bash(gh api repos/headzoo/postplusplus/actions/jobs/*/logs)
---

# Deploy Post++

Requested segment: `$ARGUMENTS`

The segment must be exactly `patch`, `minor` or `major`. If it is missing or anything else, tell the user the usage, `/deploy-ppp <patch|minor|major>`, and stop. Never guess it.

The current version is the highest `vX.Y.Z` git tag, not the version in `package.json`. Pushing a new tag runs `.github/workflows/build-containers.yml`, which builds the image and then deploys it. It usually takes about 13 minutes.

## 1. Release

```bash
"${CLAUDE_SKILL_DIR}/scripts/release.sh" <segment>
```

- **Exit 0**: the tag is pushed. Tell the user the old and new version and which commits are included, then go to step 2.
- **Exit 3**: nothing was pushed and the user has to decide. Show the reasons that the script printed, including the file list, and ask with AskUserQuestion whether to deploy anyway. Only if they say yes, run the same command again with `--yes`. Do not commit, stash or discard anything to get past the check.
- **Exit 4**: the push failed and origin could not be reached, so the tag may have landed. Say that the outcome is unknown, and do not release again until origin has been checked.
- **Any other exit**: nothing was deployed. Report the error and stop. Do not work around it by tagging or pushing by hand.

## 2. Watch

Start this with the Monitor tool (load it with ToolSearch if it is deferred), with `timeout_ms: 1800000` and a description such as "v2.9.25 deploy":

```bash
"${CLAUDE_SKILL_DIR}/scripts/watch.sh" <new tag>
```

Each output line is a progress event. The first one has the link to the run, so pass that on. Relay each later event in one short line. The script keeps no state: if the monitor expires before a `RESULT` line, start it again.

## 3. Report the result

The last line starts with `RESULT`.

- **Success**: give the version and the total time. Say that the workflow finished, which does not prove that the site is healthy.
- **Failure**: get the failed job's id from `gh run view <run id> --json jobs`, then read the end of `gh api repos/headzoo/postplusplus/actions/jobs/<job id>/logs`. Do not use `--log-failed`, which prints nothing for the deploy job. Report which step failed, the lines that show it and the likely cause. Say whether the failure came before or during the deploy job. Migrations run in the deploy job, so a failure there can leave production partly updated.
- **Cancelled**: say so, and which job it was in. There is no failed step to look for, but a cancelled deploy job can also leave production partly updated.
- **Lost contact or no run found**: say that the outcome is unknown and give the link if there is one.

Never rerun the workflow, push another tag, delete a tag or roll back unless the user asks for it.

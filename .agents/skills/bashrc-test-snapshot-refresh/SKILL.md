---
name: bashrc-test-snapshot-refresh
description: Manually trigger the test-snapshot refresh workflow and verify its run. Use when the user asks to refresh test snapshots now.
---

## Purpose

Manually dispatch the repository's test-snapshot refresh workflow. The workflow can commit and push snapshot changes to its shared automation branch and create or update its pull request.

## Steps

1. Read `.github/workflows/reset-test-snapshots-pr.yml`. Confirm it still supports manual dispatch, restricts runs to the default branch, and publishes through the expected shared branch and pull request.
2. Resolve the current repository identity and default branch from verified repository metadata. Do not infer either value from the folder name.
3. Check recent runs for this workflow. If a run is queued or in progress, report its URL and status instead of dispatching a duplicate.
4. If no run is active, manually dispatch `.github/workflows/reset-test-snapshots-pr.yml` on the default branch through an available workflow-dispatch capability. Supply inputs only if the current workflow requires them.
5. Verify that the dispatch created a run. Report its URL and observed status. If it completed, inspect the result and report whether it created or updated the shared pull request, or found no snapshot changes.

## Safety

Never:

- Dispatch from a repository or environment whose instructions prohibit the workflow's remote writes. This workflow commits and pushes to a shared branch.
- Dispatch from a non-default branch or a repository whose identity does not match the current checkout.
- Dispatch a duplicate while this workflow has a queued or in-progress run.
- Run a local snapshot reset or manually edit the shared branch or pull request as part of this skill.
- Claim that snapshots or a pull request changed before the completed run confirms the result.
- If repository identity, default branch, workflow behavior, dispatch capability, or permission to perform remote writes is unclear, stop and ask.

## Verification

Quote the workflow run URL and exact observed status from the workflow-dispatch or run-status response. For a completed run, quote the result that confirms snapshot changes, pull-request publication, or no changes. If no run can be verified, report the dispatch as unconfirmed.

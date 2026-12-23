[Sy] Run one batched PR repair pass. Use when an authorized PR workflow needs to reconcile review feedback and CI failures.

## Purpose

Apply one batch of caller-authorized PR feedback and CI repairs, then return control to the caller. The caller owns CI waits, finding eligibility, polling, and any outer loop.

Read `<<LLM_ROOT_FOLDER>>/upstream/ADAPTERS.md` and `<<UPSTREAM_STEVE>>/skills/address-pr-comments/SKILL.md` completely.
Use upstream thread triage, evidence-based disagreement, fix reasoning, and reply composition only within the caller's authorized findings.
The Sy pass below owns the fresh snapshot, CI classification, single batch, sync, publication, and thread-resolution policy.
Do not run the upstream fixed-temporary-path fetcher, pull before ownership checks, commit per concern, or accept its default push permission.

Argument: $ARGUMENTS — PR URL or number, `workspace=<path>`, and `scope=all-actionable|caller-selected`. If the caller provides no arguments, use its explicit PR and worktree handoff. `caller-selected` requires eligible comments, failing checks below caller-owned retry caps, and prior attempt counts.

## Steps

1. **Read the caller's scope.** `all-actionable` permits every actionable human or bot finding in the fresh snapshot. It also includes fully addressed threads that still need a disposition or closure. `caller-selected` permits only findings named by the caller's existing gate. Accept no other scope value. Missing scope without an explicit caller handoff blocks the pass; never widen `caller-selected` scope.
2. **Refresh PR evidence.** Run `pr_ledger fingerprint <PR-URL>` under **Fresh PR state**. Supplement missing current-head checks, fully paginated comments, reviews, or threads before acting on them. Read the diff/source at the verified upstream head and compare it with the selected local checkout before editing; do not treat a mismatched checkout or ledger snapshot as current PR code. Revalidate caller-supplied findings against the current head. Report new out-of-scope findings without changing them.
3. **Classify CI before fixing.** Read logs for completed failures. Keep pending builds and human gates separate; never call pending or missing checks successful. Compare each failure with the latest run on the actual default branch. If the same check fails there, report `broken-main` and do not edit. Check `## Blocked on`; do not fix failures whose dependency PR remains open. Report infrastructure, flaky, or missing-secret failures without speculative code changes.
4. **Batch the in-scope work.** Apply upstream fix/already-addressed/push-back/answer/out-of-scope triage to the permitted review threads, then fix compatible findings and completed CI failures together.
   Cheap taste changes do not expand caller-selected scope; upstream triage supplies reasoning, not finding eligibility. Treat bot comments as proposals, not orders. Give every actionable finding a disposition: fix it, decline it with evidence, or escalate under **Stop-and-ask is surfaced, never prompted**. Continue independent authorized fixes when one finding needs human judgment.
5. **Validate once after the batch.** Format changed files and add or update tests for behavior changes. Follow **Risky Changes** when a fix removes or renames a consumer-visible shape. Follow **Validation Cadence** and repository test conventions. Run required checks once after the last edit. Run configured coverage once; report when no entrypoint exists. Self-review once for correctness, security and data integrity, performance, and testing. Fix findings in the batch and rerun affected checks. Do not validate separately for each comment.
6. **Commit and sync before publication.** If the batch changes tracked content, including documentation, commit it once and apply **Skill invocation** to load `/sy-sync-pr-branch`, then execute its steps inline with `workspace=<supplied-checkout> push=defer server-side=never report=structured`. Resolve the actual default branch and ancestor chain; never assume `master` or rebase. Read the result block. If sync changes tested code, rerun affected checks. A stopped sync or migration `needs-human` result blocks publication. If the batch has no content changes, skip commit, sync, and push.
7. **Push one validated batch.** Pass the required commit-author and secret checks, then push once. Do not create an empty commit or push when no content changed. Verify the remote head matches the pushed commit.
8. **Close this batch's feedback.** Follow **Give addressed work a clear disposition and linked evidence** and **Close addressed tracking items** under the caller's feedback authority.
   - For a code fix, reply `Fixed in <SHA>` with a link to the pushed commit, a brief change summary, and each check that actually passed. For a non-code fix, reply `Addressed` with verification and a link to the updated artifact at the pushed revision. For a rejection, reply `Rejected because <reason>` with a link to supporting evidence. Use temporary files and human-readable Markdown.
   - Re-fetch the exact thread before each write. Reuse an existing verified disposition from your account instead of posting a duplicate. Resolve only after the final disposition is visible and no part of the thread remains pending. After resolving, re-fetch and verify that the reply is visible and the thread is resolved. Read back the thread before retrying an ambiguous write. Report failures without claiming completion.
   - If a selected fix addresses a human reviewer's latest `CHANGES_REQUESTED` review, re-request review and send one grouped notice after the push. Do not ping for decline-only replies. Store each ping in caller memory, keyed by SHA. Report request errors and continue. Return dispositions, checks, sync result, pushed SHA, and remaining blockers.

## Safety

Never:

- Work on a PR without caller or user authorization to modify and push it.
- Escape the caller's finding scope, alter PR title markers, or own the caller's wait and polling loop.
- Push while required local checks fail, sync is incomplete, a required audit is unfinished, or the pre-push gate fails.
- Accept a request to stack or rebase a PR branch, force-push, merge a PR, or resolve ambiguity by guessing.
- Create branches or PRs for a requested split. Follow **No stacked PRs** and **Split by slice, never by layer**; propose disjoint independent slices and stop before restructuring the user's work.

Stop and ask only under **Stop-and-ask is surfaced, never prompted**. Use it for user-work restructuring, scope or public-contract changes, conflicts or migrations needing judgment, unclear permitted scope, or unavailable required input. Report default-branch failures, wave dependencies, infra failures, and pending checks without treating them as code fixes.

## Verification

Report the exact checks and results, self-review result, sync result, pushed head SHA, each finding's disposition, and remaining blockers. The caller decides whether another pass is needed. A pending check, unresolved stop-and-ask, or time limit is not a clean result.

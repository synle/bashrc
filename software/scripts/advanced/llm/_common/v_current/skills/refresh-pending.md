[Sy] Refresh, retry, or poll pending PRs in a known project scope and route new or changed targets to review or babysit.

Arguments: optional `mode=babysit|review`, `scope=<context-file|repo-list|pwd>`, and `parallel=on|off`; defaults are `babysit`, inferred scope, and `on`. `refresh`, `retry`, and `poll` all request one fresh discovery and reconciliation pass. Accept the existing review dry-run aliases and pass them through. Reject duplicate or invalid values before dispatch. Never schedule another pass.

Invoke this skill directly for a refresh request. Project shell wrappers should call it with their known mode and scope rather than performing one-time discovery themselves.

## Scope resolution

1. Use explicit PR URLs or an explicit repository scope when supplied. Explicit PR URLs fix the target set; never add other targets.
2. Otherwise, use a recognized project context or the selected TDE/TalentHub alias inventory. Those inventories define complete project scope and override PWD fallback.
3. If no project scope is clear or loaded, discover Git repositories at or below the current working directory and query only those repositories. Never fall back to a global GitHub search. If PWD contains no resolvable repositories, stop and ask for scope.
4. Apply the selected mode's author and eligibility rules: babysit means current-user PRs; review means other authors' non-draft, non-WIP PRs. Keep review and babysit results separate.

## Steps

1. **Refresh the target list.** Invoke `sy-pr-list-pending` with the selected mode and resolved scope. Extract full PR URLs; `pr<N>` handles are temporary ranking labels, never identities. Preserve the list's eligibility and order.
2. **Build current fingerprints.** For every URL, fetch current-head state. Fingerprint stable PR identity, head SHA, base identity/revision, title/body, review decision, full review/thread state, latest issue/review/thread comments, latest check attempts/outcomes, mergeability, draft state, and approval evidence. Use `sy-pr-list` activity fields as a change hint, not a complete fingerprint. Read matching per-PR memory and ledger snapshots as historical comparison data. Revalidate claims from their source.
3. **Classify each target.** New PR or changed fingerprint means current work is new. Unchanged completed work needs no dispatch unless the user explicitly says `retry`. Unchanged incomplete, failed, or terminated work is eligible for retry. A changed PR is eligible even when its previous worker terminated. A PR that left the pending filter is re-fetched before being marked complete or ineligible.
4. **Check active worker ownership.** Reuse only a worker whose live host state, exact PR URL, mode, and fingerprint match. If an exact active worker has changed evidence, request its checkpoint before reusing or replacing it. Never cancel or duplicate a worker when its ownership or liveness is uncertain; report the uncertainty and stop dispatch for that PR.
5. **Dispatch through the individual skill.** Send exactly one full PR URL to `sy-pr-review` for other authors or `sy-pr-babysit` for the current user's PRs. Pass `parallel=off`, project scope, review dry-run controls, fingerprint, and existing authority. Per-PR skills own their review or watch workflow. The refresh dispatcher does not create another review/babysit session, duplicate a watch loop, or broaden publication authority.
6. **Respect capacity and report.** Dispatch within the harness limit and keep overflow queued in rank order. Do not wait for long-running babysit workers. Report every candidate as `started`, `retried`, `active-unchanged`, `completed-unchanged`, `queued`, `ineligible`, or `blocked`, with its URL and changed fingerprint fields.

## Rules

- This skill runs one refresh pass; it does not schedule another poll. The user can say `refresh`, `retry`, or `poll` again to run a new pass.
- Current-head GitHub evidence determines the fingerprint. Per-PR memories and `pr_ledger` provide comparison history only. Never create a second dispatcher ledger.
- Never search globally when project scope is unknown. Use repositories under PWD as the fallback; stop when that scope is empty or unresolved.
- Stop only workers whose exact ownership and PR target are verified. Never stop all workers or unrelated tasks.
- Keep each worker within the existing review or babysit authority. Never grant merge, automerge, or publication authority that the caller did not grant.
- If worker state is unavailable, do not claim reuse or safe cancellation. Avoid duplicate dispatch and report the limitation.
- If delegation is unavailable and no conflicting worker exists, process eligible targets sequentially and report reduced parallelism.

## Verification

Before dispatch, verify each PR still matches the pending list and current fingerprint. Before replacing a worker, verify its safe checkpoint or terminal state. Before returning, account for every listed URL and worker this invocation managed.

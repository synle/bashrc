[Sy] Refresh scoped pending PR evidence. Dispatch review or repair only when explicitly requested.

Arguments: optional explicit PR URLs, `mode=babysit|review`, `scope=<context-file|repo-list|pwd>`, `parallel=on|off`, `dispatch`, and one action token from `refresh|retry|poll`. Defaults are inferred mode and scope, and `parallel=on`. A repo list is comma-separated `owner/repo` entries. Accept existing review preview aliases, `post`, and `watch` as review controls. Reject duplicate or conflicting controls before dispatch. Never schedule another pass.

A request to show, list, refresh, or poll the queue is report-only unless the caller explicitly requests starting or retrying review or repair work. The `dispatch` token selects launch mode. A mode, PR URL, or `refresh|retry|poll` token alone does not grant dispatch or write authority. Project shell wrappers pass known mode and scope; they do not launch separate workers.

## Scope resolution

1. Use explicit PR URLs or an explicit repository scope when supplied. Explicit PR URLs fix the target set; never add other targets.
2. Otherwise, use a recognized project context or inventory supplied by a project wrapper. Those inventories define complete project scope and override PWD fallback.
3. If no project scope is clear or loaded, discover Git repositories at or below the current working directory and query only those repositories. Never fall back to a global GitHub search. If PWD contains no resolvable repositories, stop and ask for scope.
4. Apply the selected mode's author and eligibility rules: babysit means current-user PRs; review means other authors' non-draft, non-WIP PRs. Keep review and babysit results separate.

## Steps

1. **Refresh the target list.** Invoke `sy-pr-list-pending` with the selected mode and resolved scope. For explicit URLs, fetch only those PRs and apply the mode's author/eligibility filters. Extract full PR URLs; `pr<N>` handles are temporary ranking labels, never identities. Preserve the list's eligibility and order.
2. **Build current fingerprints.** For every URL, fetch current-head state. Fingerprint stable PR identity, head SHA, base identity/revision, title/body, review decision, full review/thread state, latest issue/review/thread comments, latest check attempts/outcomes, mergeability, draft state, and approval evidence. Use `sy-pr-list` activity fields as a change hint, not a complete fingerprint. Read matching per-PR memory and ledger snapshots as historical comparison data. Revalidate claims from their source.
   - Use existing `ranked` runs as historical hints. Never overwrite another active run or infer that a worker is alive from a ledger row.
3. **Classify each target.** New PR or changed fingerprint means current work is new. In authorized dispatch mode, unchanged completed work needs no dispatch unless the caller also selects `retry`. Unchanged incomplete, failed, or terminated work is eligible for retry. A changed PR is eligible even when its previous worker terminated. A PR that left the pending filter is re-fetched before being marked complete or ineligible.
4. **Stop after reporting unless dispatch is authorized.** Show the ranked candidates and changed evidence. In report-only mode, do not write GitHub or workflow state, start or cancel workers, or start a watch.
5. **Check active worker ownership.** Reuse only a worker whose live host state, exact PR URL, mode, and fingerprint match. If an exact active worker has changed evidence, request its checkpoint before reusing or replacing it. Never cancel or duplicate a worker when its ownership or liveness is uncertain; report the uncertainty and stop dispatch for that PR.
6. **Dispatch through the individual skill.** Send exactly one full PR URL to `sy-pr-review` or `sy-pr-babysit` according to ownership. Pass `parallel=off`, scope, fingerprint, and only the authorized review, repair, publication, and watch controls. The individual skill owns any workflow state and watch. Refresh never creates a second session or broadens authority.
7. **Respect capacity and report.** Dispatch within the harness limit and keep overflow queued in rank order. Do not wait for long-running babysit workers. Report every candidate as `started`, `retried`, `active-unchanged`, `completed-unchanged`, `queued`, `ineligible`, or `blocked`, with its URL and changed fingerprint fields.

## Rules

- This skill runs one pass; it does not schedule another poll. `refresh`, `retry`, and `poll` each cause fresh discovery. `retry` also allows retrying unchanged incomplete or failed targets.
- Current-head GitHub evidence determines the fingerprint. Per-PR memories and `pr_ledger` provide comparison history only. Never create a second dispatcher ledger.
- Listing creates no ranked runs. The selected per-PR workflow owns run creation and updates, including reuse of any eligible existing ranked run.
- Never search globally when project scope is unknown. Use repositories under PWD as the fallback; stop when that scope is empty or unresolved.
- Stop only workers whose exact ownership and PR target are verified. Never stop all workers or unrelated tasks.
- Keep each worker within the existing review or babysit authority. Never grant merge, automerge, or publication authority that the caller did not grant.
- If worker state is unavailable, do not claim reuse or safe cancellation. Avoid duplicate dispatch and report the limitation.
- If delegation is unavailable and no conflicting worker exists, process eligible targets sequentially and report reduced parallelism.

## Verification

Before dispatch, verify each PR still matches the pending list and current fingerprint. Before replacing a worker, verify its safe checkpoint or terminal state. Before returning, account for every listed URL and worker this invocation managed.

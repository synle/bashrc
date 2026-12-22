[Sy] Refresh pending PR targets and reuse or replace their assigned workers without duplicating work.

Argument: optional `mode=babysit|review`; default `babysit`. In review mode, accept the existing dry-run aliases and pass them to review workers. Reject duplicate or invalid mode values. This command runs one refresh pass and never schedules another. Record one start time and absolute deadline for all dispatched watch workers.

## Steps

1. **Refresh the target list.** Invoke `sy-pr-list-pending` with the selected mode. Extract each full PR URL from the output. Ignore `pr<N>` handles because they change on every render. Do not discover targets outside this list.
2. **Build current fingerprints.** For each URL, fetch current GitHub state and complete relevant reviews, comments, threads, and checks. Include the full head SHA, base identity and revision, title and body, latest check attempts and outcomes, mergeability, and approval evidence. Read the current diff/source at that head and compare it with the selected local checkout; never treat a mismatched checkout as current PR code. Compare all relevant fields, not only the rendered status. Read matching per-PR memory as history and revalidate every saved claim.
3. **Reconcile existing workers.** Read `pr_ledger get` for each URL with the selected workflow only after building the live fingerprint. Use its run ID and prior status as workflow history, not current PR truth. Treat a stored fingerprint as a comparison hint, not proof that upstream is unchanged. Inspect host-managed run state before claiming that a worker is alive or reusing it. Match a worker only when its assigned full PR URL and workflow mode are verified. Do not identify workers by title, handle, or skill name alone.
   - Reuse an active worker when its verified target and fingerprint match. Do not launch a duplicate.
   - When the fingerprint changed, ask the assigned worker to checkpoint and revalidate its evidence. Reuse it if it can continue safely. Otherwise, stop or replace it only after its task reaches a safe checkpoint and no side effect remains in flight.
   - Resume a paused or completed worker only when the host confirms that it is resumable and its assigned target matches. Reuse a completed worker's result when its fingerprint is unchanged and its workflow completed successfully.
   - For incomplete or failed work, resume from verified state when possible. Otherwise, start a replacement only after the previous worker is terminal.
   - If a PR left the pending list, re-fetch it before closing an assigned worker. A babysit worker may finish when the PR is fully clear. Never cancel it only because the list filter removed the PR.
   - If target ownership or worker state is uncertain, do not stop or duplicate work. Report the exact uncertainty and ask how to proceed.
4. **Dispatch only new or changed work.** Assign exactly one PR to each worker. Apply the review or babysit workflow inline, with `parallel=off` to prevent nested fan-out. Pass the verified PR URL, current fingerprint, authority boundary, and required output. In review mode, preserve dry-run controls. Pass the same absolute deadline to every worker; replacements use only the remaining time.
5. **Respect capacity.** Launch within the host's concurrency limit. Keep excess eligible targets queued in ranked order for the next refresh. Do not wait for long-running babysit workers or poll them in a loop.
6. **Report the reconciliation.** List each target as reused, resumed, started, unchanged, queued, safely closed, or blocked. Include its current fingerprint summary and any worker that could not be matched or stopped safely.

## Rules

- This is a one-shot refresh, not a scheduled monitor. The user runs it again to refresh the list.
- Use per-PR memory and `pr_ledger` for history and coordination, and host-managed run state for worker liveness. Neither ledger rows nor memories establish current PR state. Never create a second dispatcher ledger.
- Stop only workers whose exact ownership and PR target are verified. Never stop all subagents or unrelated workers.
- Keep every worker within the existing review or babysit authority. Never grant merge, automerge, or publication authority that the caller did not grant.
- If the host cannot expose reliable worker state, do not claim reuse or safe cancellation. Report the limitation and avoid duplicate dispatch.
- If delegation is unavailable and no conflicting worker exists, process targets sequentially in the parent and report reduced parallelism.

## Verification

Before dispatch, verify each PR still matches the pending list and its current fingerprint. Before closing a worker, verify its checkpoint and terminal state. Before returning, account for every listed URL and every worker this invocation managed.

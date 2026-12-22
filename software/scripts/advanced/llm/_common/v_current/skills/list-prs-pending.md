[Sy] Pull pending pull requests into the foreground for babysitting or review, grouped by feature and numbered `pr1`, `pr2`, ….

Arguments: optional `mode=babysit|review` and `scope=<context-file|repo-list|pwd>`; default mode is `babysit`. Use a recognized project inventory when present; otherwise scope to Git repositories at or below PWD. Never do a global search. Reject duplicate or invalid values before listing. Format is always `clusters`. Babysit lists current-user PRs; review lists other authors' PRs.

**Pending = still needs something.** Keep open PRs except fully clear ones (passing CI, approved, no conflicts, zero unresolved threads) and placeholder drafts (`isDraft == true`, title contains `Placeholder`). Babysitting still enrolls fully clear PRs for watching; this pending view deliberately filters them. Review mode also excludes every draft and WIP PR because the review workflow skips them.

## Steps

1. Resolve scope first. For `scope=<context-file>`, read its repository inventory and pass every repository to `sy-pr-list`. For `scope=<repo-list>`, parse comma-separated `owner/repo` entries and pass each explicitly. Otherwise use `pwd`; never run globally. Babysit uses `clusters pending`; review uses `clusters pending reviewable scope=other`. Project inventories take precedence over PWD fallback.

2. Keep `READY TO MERGE (with comments)` because unresolved threads still need attention. Apply filters before clustering, so cluster rank and repo lists describe only work that remains.

3. Before printing, query existing runs for each candidate URL and workflow. Reuse an active `pr<N>` ranked run instead of starting another. Use current GitHub results for eligibility; ledger rows and snapshots are historical hints only.
   - For each PR line, call `pr_ledger start --workflow <review|babysit> --pr-url <URL> --title <title> --author <author> --pr-state OPEN --status ranked --rank <rank> --rank-reason <status> --description <description>`. The PR URL supplies the repository identity.
   - Capture the returned JSON `runId` for later updates. If any ledger write fails, report the failed URL and do not claim the inventory was saved.
   - Use the `pr<N>` handle only as rank. Never store it as PR identity.
4. **Print the `clusters` render and nothing else** — feature clusters first (most urgent cluster on top), each with its repo list, then the standalone block, numbered `pr1`…`pr<N>` straight through. Every line carries the same fields in the same order: URL, handle, author, title, what the PR does, status.

   ```text
   ### oauth-migration (2) — owner/repo-a, owner/repo-b
   - https://github.com/owner/repo-a/pull/123 — pr1 — @alice — Retry token refresh — issue refresh tokens on the token endpoint — 🔴 CI FAILED — unit-tests
   - https://github.com/owner/repo-b/pull/456 — pr2 — @bob — Replace login form — swap the login form to the new flow — 🟡 AWAITING REVIEW

   ### Standalone (1)
   - https://github.com/owner/repo-c/pull/789 — pr3 — @carol — Cache org lookup — cache the org lookup in the sync job — 🟡 BUILD IN PROGRESS (2 running)
   ```

   No summary line, no counts beyond the heading's, no code fence. `<title>` is the actual PR title. `<description>` is ≤8 words of what the PR does, never the title pasted in, and inside a cluster it names that PR's contribution. Zero pending PRs → print nothing.

## Rules

- **Thin wrapper — `sy-pr-list` owns listing** (fetch, classification, filters, clustering, sort, and `clusters` layout). This command adds mode and scope resolution. Layout and clustering-signal changes go in `sy-pr-list`.
- **Never re-implement repo discovery here.** Copy the resulting URLs into the review or babysit workflow as explicit targets.
- **Grouping is the value; ranking is the order.** The same feature landing in three repos is three PRs one merge order applies to, so they print together with their repo list, and the cluster carrying the most urgent PR prints first. Never re-sort by repo after clustering.
- **`pr<N>` handles are per-render pointers, not identifiers.** They exist so the next message can say "babysit pr2 and pr4"; they change on every run and are never stored, quoted back later, or written into a PR body.
- **Output stays paste-clean** — `###` headings and the `—` annotation tail are the only decoration. Every PR appears on its own bullet and starts with one full URL, so it remains clickable and greppable.

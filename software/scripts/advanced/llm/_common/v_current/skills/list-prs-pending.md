[Sy] List pending pull requests for babysitting or review, grouped by feature and numbered `pr1`, `pr2`, …; exclude fully clear PRs and placeholder drafts.

Argument: optional `mode=babysit|review`; default is `babysit`. Reject duplicate or invalid mode values before listing. Format is always `clusters`. Use mode `babysit` for the current user's PRs, or mode `review` for other authors' PRs.

**Pending = still needs something.** Keep open PRs except fully clear ones (passing CI, approved, no conflicts, zero unresolved threads) and placeholder drafts (`isDraft == true`, title contains `Placeholder`). Babysitting still enrolls fully clear PRs for watching; this pending view deliberately filters them. Review mode also excludes every draft and WIP PR because the review workflow skips them.

## Steps

1. For `mode=babysit`, use `sy-pr-list` with `clusters pending pwd`. For `mode=review`, use `sy-pr-list` with `clusters pending reviewable scope=other`. The shared listing operation owns discovery, classification, filtering, and clustering.

2. Keep `READY TO MERGE (with comments)` because unresolved threads still need attention. Apply filters before clustering, so cluster rank and repo lists describe only work that remains.

3. **Print the `clusters` render and nothing else** — feature clusters first (most urgent cluster on top), each with its repo list, then the standalone block, numbered `pr1`…`pr<N>` straight through. Every line carries the same four fields in the same order: URL, handle, what the PR does, status.

   ```
   ### oauth-migration (2) — owner/repo-a, owner/repo-b
   - https://github.com/owner/repo-a/pull/123 — pr1 — issue refresh tokens on the token endpoint — 🔴 CI FAILED — unit-tests
   - https://github.com/owner/repo-b/pull/456 — pr2 — swap the login form to the new flow — 🟡 AWAITING REVIEW

   ### Standalone (1)
   - https://github.com/owner/repo-c/pull/789 — pr3 — cache the org lookup in the sync job — 🟡 BUILD IN PROGRESS (2 running)
   ```

   No summary line, no counts beyond the heading's, no code fence. `<description>` is ≤8 words of what the PR does — never the PR title pasted in, and inside a cluster it is what that PR contributes rather than a repeat of the heading. Zero pending PRs → print nothing.

## Rules

- **Thin wrapper — `sy-pr-list` owns everything** (discovery, fetch, classification, filters, clustering, sort, and `clusters` layout). This command adds only the mode selection and output contract. Layout and clustering-signal changes go in `sy-pr-list`.
- **Never re-implement repo discovery here.** Copy the resulting URLs into the review or babysit workflow as explicit targets.
- **Grouping is the value; ranking is the order.** The same feature landing in three repos is three PRs one merge order applies to, so they print together with their repo list, and the cluster carrying the most urgent PR prints first. Never re-sort by repo after clustering.
- **`pr<N>` handles are per-render pointers, not identifiers.** They exist so the next message can say "babysit pr2 and pr4"; they change on every run and are never stored, quoted back later, or written into a PR body.
- **Output stays paste-clean** — `###` headings and the `—` annotation tail are the only decoration, and every PR line leads with the full URL as its first field after `- `, so a line stays clickable and greppable wherever it lands.

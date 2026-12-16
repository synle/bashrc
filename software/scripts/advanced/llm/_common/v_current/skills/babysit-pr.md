[Sy] Repair and monitor explicitly selected PRs you authored within one bounded foreground invocation.

## Scope and deadline

Argument: `$ARGUMENTS` accepts one or more explicit PR references and the optional `parallel=on|off` token. Parallel mode defaults to `on`. Remove the token before resolving PR references, and reject duplicate or invalid values before any PR mutation. With no references, use the current branch's PR. Follow **Explicit PR lists** in the shared PR workflow. Verify ownership and publication authority before modifying any PR. Skip closed, merged, and placeholder-draft PRs.

Record the invocation start and one deadline of <<SY_PR_BABYSIT_BUDGET_MINUTES>> minutes before dispatch. If the refresh dispatcher assigns an earlier shared deadline, use it for this PR. Pushes, worker restarts, and moving between PRs never reset the deadline. Do not resume a previous clock.

## PR ledger

When this workflow takes ownership of a selected PR, reuse its active `babysit` run from `pr_ledger get`; start one only when no active run exists. Update that run after every status change, including `babysitting`, `waiting_ci`, `needs_user`, `paused`, `complete`, or `failed`. Keep the `runId` in the per-PR memory. Add only concise, durable notes with `pr_ledger note add`; the Markdown memory remains the detailed journal. If a ledger write fails, report it and do not claim that status was saved.

Before the first ledger write in a checkout, register its Git root with `pr_ledger register --path "$(git rev-parse --show-toplevel)" --repo <owner/repo>`. Registration verifies the origin and stores the path locally. After complete current-head evidence is collected, save a `snapshot` with the head SHA, review decision, CI state, mergeability, draft state, unresolved-thread count, and check time. Store no comment bodies.

## Dispatch mode

With `parallel=on`, dispatch one subagent per eligible PR, up to the harness concurrency limit. Dispatch ranked batches when the list exceeds that limit. Each subagent handles only its assigned PR, follows this complete skill, and does not delegate further. Pass the same invocation deadline and only the publication authority already granted by the caller. Use isolated worktrees for concurrent branch changes.

Preserve the initial-visit barrier: every eligible PR must complete its initial visit before any worker waits on CI. Collect an initial-pass checkpoint from every worker, then continue unfinished PRs in parallel using the same deadline and per-PR memory. If the harness cannot delegate or coordinate this barrier, process PRs sequentially and report reduced parallelism.

With `parallel=off`, the parent babysits eligible PRs sequentially in ranked order. The parent remains in the foreground, owns the shared deadline, and reports every target's disposition.

Each worker returns a concise completion brief at the initial-visit checkpoint and after meaningful changes. Include `Status`, `Changes`, `Checks`, `Evidence`, `Summary`, and `Follow-up` fields. `Status` uses `complete`, `need_attention`, `blocked`, `ineligible`, or `paused`. `Changes` lists repairs and feedback dispositions, or `none`. `Checks` lists verified pass/fail/pending/skipped results. `Evidence` gives the current head SHA, any push or commit, and open-thread/approval state. `Summary` states the current conclusion. `Follow-up` names the owner and action, or `None`. Do not treat `complete` as approved or merged. Report writes and checks only after verifying their results.

## Repair and CI

1. Visit each eligible PR in the announced order before waiting on any build. Revalidate saved human blockers and recover only verified task-owned local work. Read its latest ledger state, but treat the ledger as historical status, not proof that a worker is alive. Apply the workspace rules below if repairs or synchronization are needed.
2. Fetch all relevant threads and current-head checks. Classify each thread as fixed, rejected with evidence, pending without an open decision, or needing action. Do not resolve pending work. Repair actionable comments and completed CI failures. Apply **Skill invocation** to load `/sy-pr-reconciliation-pass` with `scope=all-actionable`. Follow **Give addressed work a clear disposition and linked evidence**. For a verified base or migration blocker, use shared sync independently of comment repair. Apply workspace safety and publication authority. Preserve approval by avoiding unnecessary changes, not by ignoring actionable feedback.
3. Identify the latest required check attempts for the exact current PR head, including the latest relevant build-main task when applicable. A default-branch build is diagnostic evidence, not proof of PR CI success. Inspect matching default-branch failures and dependency blockers before attempting repairs. Do not treat pending CI or missing evidence as green.
4. After the initial visits, revisit only unfinished PRs. Wait in the foreground for up to the shared CI interval (<<SY_CI_WAIT_MINUTES>> minutes), shortened to the remaining budget. Refresh current heads, checks, and threads before acting. Batch new actionable findings and completed failures; do not retry an identical failed repair without new evidence.
5. Finish a PR when all threads are accounted for and required CI passes on its latest head. Leave human approval separate. Park any PR that needs an external decision or dependency, report the exact blocker, and continue others. Stop when no eligible work or CI wait remains. Do not merge or newly enable automerge.

## Deadline checkpoint

At the deadline, stop repair work at a safe checkpoint, optional validation, and CI waiting. Cancel only local optional test processes owned by this invocation. Do not cancel remote builds. For each touched PR with verified task-owned work, checkpoint completed and in-progress fixes on its existing branch. Keep unrelated work out.

- Mark unfinished PR work WIP within existing authority. Before publishing, verify the PR is marked WIP and will not automerge. If that cannot be ensured within existing authority, preserve the work locally.
- Commit with a WIP subject and explicit Completed, In progress, and Validation sections. State which checks passed, failed, were interrupted, were skipped, or remain pending.
- Use /sy-sync-pr-branch to fetch and merge the actual latest default branch or verified ancestor chain when applicable. Do not force-push. Push only when authorized; never bypass required hooks, secret checks, or repository-mandated gates. Preserve local work if sync or publication is blocked.
- Account for every open thread. Reply `Fixed in <SHA>` with a linked pushed commit only for a verified fix; then resolve it. Reply with evidence for rejections and resolve them if no question remains. For incomplete work, post the status, link the checkpoint when relevant, and leave the thread open. Do not repeat an unchanged reply.
- Report each PR's disposition, pushed SHA, latest known CI status, open threads, and any unpushed workspace. Name any target not started. Format the final report under `instructions-pr-workflow.md` → **Final pass reports**. Do not wait for CI after the final push.

## Workspace safety

- Use shared **Worktrees** and **Existing-checkout safety**. Resolve the real repository and head branch. Reuse an eligible checkout or call `worktree_create`; never invent a workspace path or modify the user's primary checkout.
- Before syncing, inspect pending Git operations, staged and unstaged changes, untracked files, and unpushed commits. Recover verified task work only. Stop for ambiguous ownership or inseparable changes. Preserve dirty work and never force cleanup.
- Compare the local and remote heads. Do not fast-forward over task-owned commits or push from detached HEAD without an explicit verified destination. Use **Skill invocation** to load `/sy-sync-pr-branch`. Pass `<PR-URL> workspace=<resolved-checkout> server-side=never report=structured` as workflow input, not a shell command. Also set `push=defer` so the caller owns final publication. Apply pre-push checks and verify the resulting remote head. A conflict or migration requiring human input blocks publication.
- Do not cancel existing automerge without authority. Do not publish a WIP checkpoint while it could automerge. When a verified, mechanical migration re-parent invalidates prior approvals, re-request affected reviewers once per pushed SHA under existing authority.
- Update a drifting PR body after a push under the shared **Body drift** rule. Retain the workspace path, verified repair evidence, and unresolved decisions in per-PR memory. Never create a dispatcher ledger.

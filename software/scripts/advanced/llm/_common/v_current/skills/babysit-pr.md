[Sy] Repair and watch explicitly selected PRs you own. Report status only when repair is not authorized.

## Scope and deadline

Argument: `$ARGUMENTS` accepts optional PR references, `scope=<context-file>`, `parallel=on|off`, and `max-hours=<N>`. A trailing `condition=<text>` is supported under **Explicit PR lists**. Parallel mode defaults to `on`. Parse controls before references. Reject empty, duplicate, or invalid values before PR mutations. Follow **Explicit PR lists** for each combination. Verify ownership and publication authority before modifying a PR. Skip closed, merged, and placeholder-draft PRs.

At invocation start, resolve `max-hours=<N>` as a cap that cannot exceed the configured budget. Follow `instructions-pr-workflow.md` → **PR watch loop**. Record and propagate one absolute deadline. Pushes, retries, and moving between PRs never reset it.

Before any session creation, ledger write, worker dispatch, or repair, announce the verified fixed target list, absolute deadline, and authorized actions. State separately whether local repairs, commits, pushes, and GitHub feedback actions are authorized. Verify each permission against the request and repository rules. Ownership, skill selection, and a PR URL grant none of these permissions by themselves.

For status, preview, or unspecified repair authority, run one foreground read-only pass. Report current heads, checks, threads, and proposed next actions. Do not create worktrees, edit, commit, push, write GitHub or workflow state, dispatch, or start a watch. Request only the missing authority needed for a proposed action.

After resolving and deduplicating the fixed target list, create or attach to one activity session before worker dispatch or PR actions. Follow `instructions-pr-workflow.md` → **Activity sessions**. If the command returns `attached: true`, act only as an observer. Do not dispatch workers or write to GitHub, per-PR ledger rows, or the attached activity session.

## PR ledger

Before relying on prior ledger or memory state, follow `instructions-pr-workflow.md` → **Fresh PR state**. The ledger records history and coordination; it does not establish the current PR state.

When this workflow takes ownership of a selected PR, reuse its active `babysit` run from `pr_ledger get`; start one only when no active run exists. Update that run after every status change, including `babysitting`, `waiting_ci`, `needs_user`, `paused`, `complete`, or `failed`. Keep the `runId` in the per-PR memory. Add only concise, durable notes with `pr_ledger note add`; the Markdown memory remains the detailed journal. If a ledger write fails, report it and do not claim that status was saved.

Before the first ledger write in a checkout, register its Git root with `pr_ledger register --path "$(git rev-parse --show-toplevel)" --repo <owner/repo>`. Registration verifies the origin and stores the path locally. After complete current-head evidence is collected, save a `snapshot` with the head SHA, review decision, CI state, mergeability, draft state, unresolved-thread count, and check time. Store no comment bodies.

## Dispatch mode

With `parallel=on`, dispatch one subagent per eligible PR, up to the harness concurrency limit. Dispatch ranked batches when the list exceeds that limit. Each subagent handles only its assigned PR, follows this complete skill, and does not delegate further. Pass the same absolute deadline and only the publication authority already granted by the caller. Use isolated worktrees for concurrent branch changes.

Complete the initial visit for every eligible PR before any worker polls. Collect an initial-pass checkpoint from every worker, then continue unfinished PRs under the same deadline and per-PR memory. If the harness cannot coordinate this barrier, process PRs sequentially and report reduced parallelism.

With `parallel=off`, the parent babysits eligible PRs sequentially in ranked order, completes every initial visit before polling, and owns the shared deadline. The parent reports every target's disposition.

Each worker returns a concise checkpoint at the initial visit and after meaningful changes. Include `Status`, `Changes`, `Checks`, `Evidence`, `Summary`, and `Follow-up` fields. `Status` uses `complete`, `need_attention`, `blocked`, `ineligible`, or `paused`. `Changes` lists repairs and feedback dispositions, or `none`. `Checks` lists verified pass/fail/pending/skipped results. `Evidence` gives the current head SHA, any push or commit, and open-thread/approval state. `Summary` states the current conclusion. `Follow-up` names the owner and action, or `None`. A worker checkpoint or `complete` status ends only that worker's visit; it does not complete the target or parent invocation. Do not treat `complete` as approved or merged. Report writes and checks only after verifying their results.

## Repair and CI

1. Visit each eligible PR in the announced order before waiting on any build. Follow **Fresh PR state** before acting: fetch current GitHub state and compare the latest upstream head with the selected local checkout and its changes. Revalidate saved human blockers and recover only verified task-owned local work. Read ledger state for history and coordination, never as current truth or proof that a worker is alive. Apply the workspace rules below if repairs or synchronization are needed.
2. Fetch all relevant current-head threads, comments, reviews, and checks. Read the code at the verified upstream head and confirm whether the local checkout matches it before editing. Classify each thread as fixed, rejected with evidence, pending without an open decision, or needing action. Do not resolve pending work. Repair actionable comments and completed CI failures. Apply **Skill invocation** to load `/sy-pr-reconciliation-pass` with `scope=all-actionable`. Follow **Give addressed work a clear disposition and linked evidence**. For a verified base or migration blocker, use shared sync independently of comment repair. Apply workspace safety and publication authority. Preserve approval by avoiding unnecessary changes, not by ignoring actionable feedback.
3. Identify the latest required check attempts for the exact current PR head, including the latest relevant build-main task when applicable. A default-branch build is diagnostic evidence, not proof of PR CI success. Inspect matching default-branch failures and dependency blockers before attempting repairs. Do not treat pending CI or missing evidence as green.
4. After the initial visits, revisit every unfinished PR using the shared poll cadence. Refresh current heads, checks, threads, and the full ancestor chain before acting. Batch new actionable findings and completed failures; do not retry an identical failed repair without new evidence.
5. Read `instructions-pr-workflow.md` → **PR watch loop** for the activity-session lifecycle, shared readiness, and quiet-interval conditions. The session owner updates pass, status, next poll, and reason before each sweep or wait. Babysit also requires its head to include the floor/default branch and every open ancestor. Resolve drift only through `/sy-sync-pr-branch` and within existing authority. Park a PR that needs an external decision, report the exact blocker, and continue others. A parked `needs_user` target remains in the poll set; revalidate its blocker at each poll and do not repeat the blocked action. A no-change pass or worker checkpoint is not completion. Keep watching until every eligible PR is complete or ineligible, the shared deadline expires, or the user cancels. Leave human approval separate. Do not merge or newly enable automerge.

## Shared deadline checkpoint

Before the shared deadline, request safe checkpoints and record each worker's latest verified state. Do not signal completion or return a final report while any worker remains active or any target still needs watch-loop checks. The session owner records the terminal activity status; an observer never changes an attached session. At the deadline, follow `instructions-pr-workflow.md` → **PR watch loop** and stop all PR work. Do not wait beyond the deadline. Terminate only workers owned by this invocation when the host supports safe cancellation. Never cancel remote builds. Preserve verified task-owned local work and keep unrelated changes out. If the user cancels early, mark unfinished targets `paused`; if the host ends the session early, report incomplete and state that no automatic resume is scheduled unless verified.

- Do not commit, push, mark WIP, resolve threads, or post checkpoint comments after the deadline. Preserve unpublished work in its existing workspace.
- Record each PR's disposition, latest known head and CI status, open threads, and any unpushed workspace before the deadline. Mark unfinished PRs `paused`; never report them as complete.
- Name every target not started. Format the final report under `instructions-pr-workflow.md` → **Final pass reports**.

## Workspace safety

- Use shared **Worktrees** and **Existing-checkout safety**. Resolve the real repository and head branch. Reuse an eligible checkout or call `worktree_create`; never invent a workspace path or modify the user's primary checkout.
- Before syncing, inspect pending Git operations, staged and unstaged changes, untracked files, and unpushed commits. Recover verified task work only. Stop for ambiguous ownership or inseparable changes. Preserve dirty work and never force cleanup.
- Compare the local and remote heads. Do not fast-forward over task-owned commits or push from detached HEAD without an explicit verified destination. Use **Skill invocation** to load `/sy-sync-pr-branch`. Pass `<PR-URL> workspace=<resolved-checkout> server-side=never report=structured` as workflow input, not a shell command. Also set `push=defer` so the caller owns final publication. Apply pre-push checks and verify the resulting remote head. A conflict or migration requiring human input blocks publication.
- Do not cancel existing automerge without authority. Do not publish a WIP checkpoint while it could automerge. When a verified, mechanical migration re-parent invalidates prior approvals, re-request affected reviewers once per pushed SHA under existing authority.
- Update a drifting PR body after a push under the shared **Body drift** rule. Retain the workspace path, verified repair evidence, and unresolved decisions in per-PR memory. Never create a dispatcher ledger.

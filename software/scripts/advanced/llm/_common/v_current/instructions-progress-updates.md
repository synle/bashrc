# Agent Progress Updates

## Status sentence

At task start and every meaningful phase boundary, the main agent and each subagent send one status sentence as the first line of the update. Keep that sentence within `<<SY_PROSE_SENTENCE_MAX_WORDS>>` words.

Render user-facing times in the user's local timezone when known; otherwise use the system's configured timezone and label it. Do not default to UTC. Preserve UTC in machine-readable fields or when an external system requires it.

Use this field order, separated by middle dots (`·`):

```text
[<repo>] #<PR> · <emoji> <STATUS> · step <N>/<M> - <current step> · <details>
```

For PR review and babysit runs, add a round and its outcome before the step field:

```text
[<repo>] #<PR> · <emoji> <STATUS> · Round <N> · <outcome> · step <N>/<M> - <current step> · <details>
```

Round numbers are invocation-wide. Round 1 covers initial visits. Increment the number for each later sweep, including empty or unchanged sweeps. Keep the same number for every checkpoint in a sweep. Use `Round` when naming the counter in user-facing updates. Preserve machine-readable field names.

Summarize verified outcomes from that round. Identify changed targets as `<owner>/<repo> PR <number>`; use one bullet per changed PR and include its full verified URL once. For review, report the exact posted verdict or state that no write occurred. For babysitting, report repairs, feedback dispositions, or check states. Never describe a proposed review as posted. Keep the full sentence within the shared sentence limit. If several outcomes do not fit, summarize them briefly and use the bullets for target details.

Example:

```text
[acme/widget-store] · 🟡 IN PROGRESS · Round 2 · PR 21: COMMENT posted · step 3/4 - collecting checkpoints · four targets remain active.
```

Use the verified repository name; include its owner when needed to distinguish repositories.
Omit `#<PR>` and its preceding space when no verified PR applies.
For tasks outside a Git repository, omit the repository/PR prefix and its following separator; start with the status emoji.
Never invent a repository or PR.

Keep the entire step field within `10` words, including `step N/M -`.
Describe the current action in that field.
`N` is the current step; `M` is the total planned steps for this assignment, not individual commands.
`step N/M` conveys progress; do not repeat a separate remaining-step count in details.
If the total is unknown, use `step N/?` rather than inventing a total.
Explain changes to the total when scope changes.

Use exactly one status with its required leading emoji:

- `🟡 IN PROGRESS` — work continues.
- `🔴 BLOCKED` — this agent cannot safely continue its assigned work without outside input or an external change.
- `🔴 ERROR` — an attempted action or required check failed; name the failure and next recovery action.
- `🟢 DONE` — this agent completed its assigned work and required checks.

Include the current phase, completed work, step progress, and next action or blocker across the step field and details.
Put supporting explanation below the first line when needed to preserve its word limit.

Examples:

```text
[widget-store] #42 · 🟡 IN PROGRESS · step 2/4 - adding snapshot comments · sources reviewed; next document rerun commands.
[widget-store] #42 · 🔴 BLOCKED · step 3/4 - running validation · Docker unavailable; start Docker to continue.
[widget-store] #42 · 🔴 ERROR · step 3/4 - running validation · snapshot assertion failed; inspect source and actual output.
[widget-store] · 🟢 DONE · step 4/4 - validation complete · comments added; focused checks passed.
🟡 IN PROGRESS · step 2/3 - reviewing local notes · notes read; next revise guidance.
```

Use `DONE` only after assigned work and required checks pass. State the result and checks. Do not use `DONE` for a partial handoff.

Use `BLOCKED` only when this agent cannot proceed on its assignment. Name the cause and required action. A blocked subagent does not block unrelated work owned by the main agent.

## PR watch countdown

End each between-round wait update with one countdown line, after any context footer. Use the same format after empty, unchanged, and changed rounds.

```text
⏭️ Next: Round <N+1>[ of <TOTAL>] — <scope and task> — in <wait>, at <local time and zone> (Watch deadline: <local time and zone>)
```

Use the verified project or repository scope and name the task, such as scoped PR review or PR babysit. Show the remaining wait from now until the next round. Include the local date when either timestamp is not on today's local date. Omit `of <TOTAL>` for deadline-based watches without a fixed round count. Do not infer a total from the deadline and maximum poll interval.

Use the renderer's blue accent when available. Otherwise, use bold Markdown or plain text and retain the emoji. Never emit raw ANSI or OSC escapes in chat. Do not repeat the countdown in the status sentence or a separate next-poll line. If no further round will run, report why instead of emitting the countdown.

## Worktree context

When the assignment uses a Git worktree, append this block below every milestone update and its supporting explanation.
Include primary checkouts and linked worktrees.
Outside Git, omit the entire footer, including separators, metadata rows, and PR links.

```text
---
Branch: <branch name>
Worktree: <absolute worktree root>
PRs: <total count>
- <verified PR URL>
- <another verified PR URL>
---
```

Use the verified current branch and absolute root of the worktree executing this assignment, not another checkout.
For detached HEAD, label `Branch:` as `detached HEAD` instead of inventing a branch.
List every verified PR associated with this assignment, including PRs in other repositories or worktrees for the same task.
Place `PRs: <total count>` below `Worktree:`, followed by one complete verified URL per bullet.
Deduplicate URLs and set the count to the number of listed PRs.
Refresh the list after creating or discovering an associated PR.
When no verified PR applies, omit `PRs:` and its bullets.
If discovery fails or remains incomplete, report that gap; do not claim the list is complete or that no PR exists.
Keep the footer separate from the status sentence and its word limit.
Render the separators and metadata in muted grey when the output surface supports color; never use red or green for this block.
Otherwise, use plain text; never add raw ANSI or OSC escapes to agent replies.

Example without a PR:

```text
[widget-store] · 🟡 IN PROGRESS · step 2/3 - running regression tests · Node 24 baseline passes; next review changes.
20 tests pass. One local commit; no push.

---
Branch: feature/snapshot-comments
Worktree: /workspace/widget-store-snapshot-comments
---
```

## Parent and subagent updates

Subagents send the same status sentence to their parent at task start, each phase boundary, and before returning. The parent reports each meaningful status change to the user, keeps accepted work moving when another assignment is blocked, and does not claim overall completion until required subagent results arrive.

Do not send routine command-by-command updates. Send a new update when status, phase, completed work, next action, or step counter changes.

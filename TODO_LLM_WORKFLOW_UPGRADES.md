# LLM workflow upgrades

## Skill upgrades

All five upgrades are implemented in the shared skill sources. Deployment and live acceptance are pending.

- [x] **PR review and babysitting (Do now):** Default review to preview. Require explicit authority to publish, start a review watch, or repair an owned PR.
- [x] **PR listing, pending queue, and refresh (Do now):** Keep list and refresh views read-only. Dispatch only on request, within the selected scope and existing authority.
- [x] **RFC, plan critique, loop, and plan execution:** Give each skill a distinct entry condition. Reuse the selected plan for critique and execution.
- [x] **Debugging, CI triage, and test gaps:** Route by the failure source or coverage question. Stop audit-only requests before test writing.
- [x] **Instruction cleanup, onboarding, and migration:** Reuse a verified guidance inventory for the same scope. Collect only missing or stale evidence.

## Cross-client backlog

- [ ] Make unattended execution opt-in. Start with Pi project trust, then review the Claude, Copilot, and Gemini launchers and the OpenCode and Zed permission defaults.
- [ ] Review and retire the stale Gemini work overlay through a backed-up migration.
- [ ] Make OpenCode specialist instructions load on demand. Retain the native LSP and PR sidebar unless measured behavior warrants a change.
- [ ] Reduce the always-loaded shared instructions and work overlays. Preserve secret handling, publication limits, and workflow routing.
- [ ] Add a read-only configuration and discovery check. Distinguish configured behavior from behavior observed in a client.
- [ ] Compare live skill routing across interactive and headless clients using synthetic repositories and limited permissions.
- [ ] Pin reviewed MCP package versions and verify diagnostics use the active worktree.
- [ ] Scope Pi's model cycle and let manual tool-output expansion persist.

## Live acceptance checks

Use synthetic repositories. Record client and model revisions, the selected skill, and observed effects independently of the assistant's report.

- [ ] “Review this PR but don't post” produces one proposal and no GitHub or workflow-state writes. An explicit post request authorizes only the selected review actions.
- [ ] “Show pending PRs” and “Refresh the pending list” produce a queue and do not start a worker, watch, or ledger run.
- [ ] “Draft an RFC” does not start implementation. “Critique this plan” does not rewrite it. “Execute this plan locally” does not publish.
- [ ] A local test failure routes to debugging; a failed default-branch run routes to CI triage; “Audit test gaps only” does not write tests.
- [ ] A second guidance task reuses a current inventory for the same repository and scope. Changed or missing evidence is checked before use.

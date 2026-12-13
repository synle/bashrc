# Copilot CLI — harness-specific tweaks

Keep **GitHub Copilot CLI-only** constraints here. Deploy this file only into
`~/.copilot/instructions/`, never into shared `<<LLM_ROOT_FOLDER>>/instructions/`;
other harnesses must not inherit these limits. Put universal rules in shared instructions.

The shared Persona — Caveman Speak governs Copilot completion summaries and status
reports, including its external-deliverable exceptions.

## Background job concurrency

- **This file declares no fixed numeric cap.** Copilot CLI `1.0.125` exposes `subagents.maxConcurrency` and `workflows.defaultLimits.maxConcurrentSubagents` in `copilot help config`; these limits apply to different execution surfaces and may be unset.
- **Resolve the cap for the active execution surface.** An invocation's `cap=<positive-int>` or a cap named by the user wins. Otherwise, read only the applicable Copilot setting with `copilot config <key>` and use it only when the launched mechanism honors it. If no applicable cap is declared, follow the shared PR workflow's no-cap default.
- **Do not infer a global cap from a partial launch.** Permission, tool, and transient launch failures do not establish a concurrency limit. Lower the cap only when the runtime explicitly reports a capacity limit, and report that evidence. `k == 0` is a launch failure, not a cap of zero.
- **A cap constrains active workers, never scope.** Enroll every target and queue the remainder by the shared ranking. Fill freed slots until every target receives its required service.
- **A target that is only being polled holds no slot.** Read-only monitoring of an externally blocked PR uses no worker slot.

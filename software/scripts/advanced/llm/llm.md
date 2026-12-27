# LLM CLI & Ollama Model Reference

Single source of truth for the five LLM CLIs we provision (Claude Code, GitHub
Copilot CLI, Google Gemini CLI, OpenCode, Pi). Ollama model names live in
[`llm-models.jsonc`](llm-models.jsonc). Keep this file in sync with the linked code any time
a CLI surface, managed setting, or model is added, renamed, or dropped. If this
file and the code disagree, the code wins — but file an edit so the next reader
doesn't have to chase references.

---

## Part 1 — LLM CLI setup (shared rules)

Claude Code is the **base / foundation**. Every other CLI (Copilot, Gemini, OpenCode, Pi) derives its rules, slash commands, and ergonomics from the same active source files in `_common/v_current/`. Shared runtime helpers and MCP configuration remain in `_common/`. Each per-CLI `setup.js` is responsible for mapping the shared content onto whatever config surface that specific CLI exposes on disk.

### Single sources of truth

| Shared source                                                      | Consumed by                                                                                                                                                            |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `_common/v_current/instructions.md`                                | `~/.claude/CLAUDE.md`, `~/.copilot/copilot-instructions.md`, `~/.gemini/GEMINI.md`, `~/.config/opencode/AGENTS.md`, `~/.pi/agent/AGENTS.md`, `~/.config/zed/AGENTS.md` |
| `_common/v_current/skills/*.md`                                    | One copy under `~/_extra/ai_llm/skills/sy-*/SKILL.md`; client discovery links come from `LLM_SKILL_LINK_FOLDERS`. OpenCode also receives its command mirror.           |
| Review state                                                       | Per-PR memories under `~/_extra/ai_llm/pr_reviews/`                                                                                                                    |
| Babysit state                                                      | Per-PR memories under `~/_extra/ai_llm/pr_babysits/`                                                                                                                   |
| Shared PR activity                                                 | `ledger.sqlite` under `LLM_ROOT_FOLDER`; installed `pr_ledger` command writes and queries review and babysit runs.                                                     |
| `_common/mcp-servers.jsonc`                                        | MCP destinations in the surface matrix below, including Zed; shared selection and deployment preserve user-only entries.                                               |
| `<cli>/<cli>-keys.common.jsonc` + `<cli>/<cli>-keys.windows.jsonc` | Per-client keybinding files, with `OS_KEY` substituted per platform.                                                                                                   |

**Every deployed doc above is read through `readLLMDocSource()`, never `readText` directly.**
That reader resolves the `<<LLM_ROOT_FOLDER>>` / `<<SY_ROOT_FOLDER>>` path placeholders to this
machine's real folders on the way out. A repo source must not hardcode `~/_extra/ai_llm/...`
— that re-spells a folder `common-env.sh` already declares, and is wrong outright on a
machine with a different home layout — and must not carry `$LLM_ROOT_FOLDER` either, since
the agent reading the deployed file has no shell expanding anything and an unexpanded
variable inside a `mkdir -p` writes at the filesystem root. Repo-local docs (this file,
`AGENTS.md`, `docs/`, `.agents/skills/`) keep the literal path instead: nothing resolves
them, so a placeholder there would never expand. The `llmInstructionsSplit.budget*.spec.js` specs fail the
build on a hardcoded path in a deployed source, on a placeholder that survives resolution,
and on a deployed doc read with bare `readText`.

The SQLite PR ledger and per-PR memories are runtime state. Client setup preserves them; workflow skills update status through `pr_ledger`. They record history and coordination, not current PR truth; follow `_common/v_current/instructions-pr-workflow.md` → **Fresh PR state** before PR work.

### PR activity ledger

`ledger.sqlite` lives at `path.join(process.env.LLM_ROOT_FOLDER, "ledger.sqlite")`. The `git-functions.js` installer places the standalone `pr_ledger` command beside `list_prs` in `~/.local/bin`. Run `./run --files="git-functions.js"` to install or refresh both commands.

Schema version 4 uses `pull_requests`, `review_runs`, `babysit_runs`, `pr_notes`, `repo_folders`, `pr_snapshots`, `workflow_sessions`, and `workflow_session_targets`. PR rows remain keyed by full GitHub `owner/repo` identity and URL. Activity sessions group one fixed review or babysit invocation, its pass state, timestamps, short stop reason, and target URLs; they do not replace per-PR run records. The local `repo_folders` registry maps canonical Git roots to verified GitHub repositories; it does not add paths to PR rows or remote payloads.

Register a checkout with `pr_ledger register --path "$(git rev-parse --show-toplevel)" --repo <owner/repo>`. Registration requires the supplied identity to match the checkout's GitHub `origin`. `repos --path <git-root>` performs exact lookup. `repo_search --path <workspace-root>` returns registered mappings with metadata. `repo_list --path <workspace-root>` returns only distinct `{repo, path}` pairs; both searches share the 100-repository limit. `folders` lists registrations, and `unregister --path <git-root>` removes one exact mapping.

`pr_ledger list` reads all repositories by default; repeat `--repo <owner/repo>` to filter to several repositories. `get` selects by full PR URL. Reads include both workflows unless filtered. Per-PR `start` and `note add` require a workflow and full PR URL; `update` uses a workflow and the run ID. Activity-session commands use a separate session ID and fixed target list. `snapshot` requires a full PR URL and verified current-head metadata. Use `APPROVED`, `CHANGES_REQUESTED`, `REVIEW_REQUIRED`, or `UNKNOWN` for review decisions. Use `PASSING`, `FAILING`, `PENDING`, or `UNKNOWN` for CI state. Use `MERGEABLE`, `CONFLICTING`, or `UNKNOWN` for mergeability. Snapshots retain the head SHA, review decision, CI state, mergeability, draft state, unresolved-thread count, and check time. They never store comment bodies.

`pr_ledger fingerprint <PR-URL>` accepts a `github.com/OWNER/REPO/pull/NUMBER` URL with `https://`, `http://`, or no scheme. It normalizes the URL to HTTPS and reads only GitHub through `gh`, without opening SQLite. The JSON includes `fingerprintVersion`, `pr`, and `categories` with a digest and evidence per category. Compare corresponding digests only for the same PR and fingerprint version. A CI-only change calls for verdict reassessment, not a full diff review.

Treat `comparisonIncomplete: true` and exit status 3 as missing evidence, not an unchanged result. Check `issues` for the affected category. A changed PR during collection invalidates the collected categories. The command bounds reads to two minutes and does not provide an atomic GitHub snapshot. Revalidate relevant evidence before a write.

The collector returns raw evidence for project-specific approval and blocker rules, not a verdict. It handles literal Alembic revisions; detected unsupported migrations make the comparison incomplete. Keep comment and review text private. The command includes that text in stdout but does not store it in the ledger.

`pr_ledger activity start` accepts `--workflow review|babysit`, repeated `--target-url <url>` values, optional `--started-at <ISO>`, and exactly one of `--budget-hours <N>` or `--deadline-at <ISO>`. The budget must be an integer from 1 through 24; workflow skills must also enforce the configured shared cap. `max-hours=<N>` may shorten but never extend that cap. Optional `--pass-number`, `--dry-run`, and `--reason` record current context. An active session with the same workflow, run mode, and normalized target URLs returns `attached: true` and keeps its original deadline. `activity update` and `activity get` use `--session-id`; update supports `running`, `waiting`, `parked`, `complete`, `paused`, `cancelled`, and `failed`, plus pass, next poll, and reason. `activity list` accepts optional workflow and repository filters and returns active sessions only.

`pr_ledger prune [--older-than-days N]` defaults to 21 days and accepts integers from 1 through 3650. It first marks active workflow sessions cancelled, then removes expired rows from the PR-ledger tables. Cancellation clears the next-poll time but does not stop watcher processes. The command preserves `repo_folders`; activity targets cascade when their session is removed. It keeps a PR row while any linked run, note, or snapshot remains, even when that row is older than the cutoff. Retention uses `updated_at` for PRs and runs, `created_at` for notes, `checked_at` for snapshots, and `started_at` for workflow sessions.

The optional PR ledger sidebar runs `pr_ledger repo_list --path <workspace-root>`, `pr_ledger activity list`, `list_prs --all --json --cwd`, and both PR listing functions concurrently. OpenCode setup installs the generated plugin package under `~/.config/opencode/plugins/sy-pr-ledger-sidebar/` and registers that folder in `tui.json`'s `plugin` list. The bundle uses OpenCode v1's `tui(api)` entry and `api.slots.register`. `activity list` returns active invocation sessions with their workflow, state, pass, fixed PR URLs, start/update timestamps, next poll, deadline, and short reason. The collapsible `Current PR Activity` panel is read-only. `repo_list` returns registered repo/path pairs without timestamps; the sidebar merges them with `worktree_list --raw` and the active Git root. It deduplicates and renders each pair on one `owner/repo · ~/path` row. The repository and folder remain separate click targets. A repo appears only when an open PR has `updatedAt` within the previous 28 days. `pr_list_other_need_attention --cwd` supplies PR Review, and `pr_list_my_need_attention --cwd` supplies PR Babysit. Each function discovers repos under the active folder instead of receiving repo identities from `repo_list`.

Migrations from schema versions 2 and 3 preserve per-PR run history. Before the first version 4 CLI run, stop ledger clients and make a timestamped copy of `ledger.sqlite`. To downgrade, stop ledger clients and run `pr_ledger downgrade --to-version 3`; this removes only workflow-session metadata and refuses while a session remains active. Restore the backup to recover the activity history or before using the older CLI. Existing client deployments remain unchanged until OpenCode setup and the Git command installer run again.

### Shared PR creation pipeline

Creation and promotion are owned by `_common/v_current/instructions-pr-workflow.md` → PR publication milestones, not separate creation skills.
The three author states are draft with WIP and Placeholder, ready for review with WIP only, then validated with neither marker.
Required CI and approvals still gate merging; no stage transition grants merge or automerge authority.
The optional installed PR-description writer supplies prose only. Repository templates, payload rules, publication permissions, and the shared lifecycle remain authoritative.

### Upstream-backed adapters

Selected Sy skills read upstream procedure from immutable local provider folders and retain only their local contracts.
The generated provider manifest contains no Sy command list; `LLM_COMMAND_DEPLOY_MAP` remains the one command registry.

`llm-upstream.common.js` installs each selected provider revision under the shared LLM home's `upstream/<provider>/<revision>-<resource-set>/` before publishing adapters.
It verifies every resource's size and SHA-256, preserves exact bytes and script modes, and never executes downloaded resources.
The resource-set identity derives from the selected file metadata, so adding a skill at the same upstream commit installs beside the prior selection without overwriting it.
Existing revision-only cache folders and older selections remain untouched; new adapters use the generated current-selection path.
Verified existing selections work offline. Corrupt, missing, or linked existing resources fail visibly rather than being overwritten or silently replaced.
Provider folders are not exposed as native skills, so existing Sy aliases remain the discovery surface.

Adapter source uses generated `UPSTREAM_...` path tokens through `readLLMDocSource` and reads the shared `upstream/ADAPTERS.md` contract.
Relative scripts and references resolve from the upstream folder. Sibling skill names require actual local reads, not assumed slash-command inheritance.
User scope, repository rules, shared safety, and explicit local differences remain authoritative; upstream references grant no permissions.

To update dependencies, review provider revisions and selected sibling folders in `software/tools/refresh-llm-upstream-skills.js`, then regenerate:

```bash
node software/tools/refresh-llm-upstream-skills.js
```

Review generated pin/hash changes and affected workflow semantics before deployment. Existing revisions are retained; cleanup of old snapshots is a separate decision.
Run focused loader/adapter tests and required repository checks. Live client setup still requires applicable credential approval and a second deployment for idempotency evidence.
The isolated filesystem suite does not prove live agent compliance.

Run the broad LLM preset with:

```bash
./run --preset=llm
```

Run a single one:

```bash
./run --files="claude/setup.js"     # or copilot/, gemini/, opencode/, pi/
```

### Surface parity matrix

| Client   | Instructions                                                   | Skills                                           | Keybindings                                                                      | Managed settings                                                                     | MCP servers                              |
| -------- | -------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------- |
| Claude   | `~/.claude/CLAUDE.md`                                          | `~/.claude/skills/`                              | `~/.claude/keybindings.json`                                                     | `~/.claude/settings.json`                                                            | `~/.claude.json::mcpServers`             |
| Copilot  | `~/.copilot/copilot-instructions.md`                           | `~/.copilot/skills/`                             | Build artifact only                                                              | `~/.copilot/settings.json`                                                           | `~/.copilot/mcp-config.json::mcpServers` |
| Gemini   | `~/.gemini/GEMINI.md`                                          | `~/.agents/skills/`                              | `~/.gemini/keybindings.json`                                                     | `~/.gemini/settings.json`                                                            | `~/.gemini/settings.json::mcpServers`    |
| OpenCode | `~/.config/opencode/AGENTS.md`                                 | `~/.config/opencode/skills/` plus command mirror | `~/.config/opencode/tui.json::keybinds`                                          | `~/.config/opencode/opencode.json`                                                   | `opencode.json::mcp`                     |
| Pi       | `~/.pi/agent/AGENTS.md`                                        | `~/.agents/skills/`                              | `~/.pi/agent/keybindings.json`                                                   | `~/.pi/agent/settings.json`                                                          | `~/.pi/agent/mcp.json::mcpServers`       |
| Zed      | `~/.config/zed/AGENTS.md` (Windows: `%APPDATA%/Zed/AGENTS.md`) | —                                                | `~/.config/zed/keymap.json` (macOS/Linux), `%APPDATA%/Zed/keymap.json` (Windows) | `~/.config/zed/settings.json` (macOS/Linux), `%APPDATA%/Zed/settings.json` (Windows) | `settings.json::context_servers`         |

The Zed row shows the default macOS/Linux path. When `$XDG_CONFIG_HOME/zed` exists, Zed setup and its LSP companion select it before `~/.config/zed`.
Instructions are written only when the selected Zed config folder exists. Deployment does not create the folder just for `AGENTS.md`.
Run `./run --files="advanced/zed.js"` to reconcile the shared MCP registry into Zed's `context_servers` setting and deploy shared always-on instructions.
Existing user content outside the managed block is preserved.

Zed uses `agent.tool_permissions.default: "allow"` to auto-approve most tool actions and `agent.single_file_review: false` to keep inline per-file Keep/Reject controls off. The aggregate Review Changes pane remains available; Zed has no supported setting to auto-keep edits. Zed is an editor consumer, not one of the five LLM CLI adapters.

Named PR workers are retired; client setup retains their cleanup pass.

### Reset global configuration and instructions

Close the client, then run its reset command and confirm the displayed scope:

```bash
claude_clear_and_reset_all_settings
copilot_clear_and_reset_all_settings
gemini_clear_and_reset_all_settings
opencode_clear_and_reset_all_settings
pi_clear_and_reset_all_settings
```

Each command writes `{}` to global settings, keybinding, model, and MCP JSON files applicable to that client.
Global instruction Markdown files become empty.
Claude's mixed `~/.claude.json` retains all state except `mcpServers`, which becomes `{}`.
MCP reset removes every registration, including Captain.
Credentials, sessions, shared skills, plugins, and extensions remain.
Existing files receive unique owner-only `.reset-backup-*` copies beside the originals.
Symlink targets abort before writes to protect shared guidance and credential stores.
Restore a file from its adjacent backup to undo its reset.
Restart the client after reset; rerun its setup script to restore Sy defaults.
Use `--help` to inspect scope without changing files.

### Persona modes and lifecycle

Default Caveman Speak is terse but grammatical. Complete prompts `/ultracave` or `/caveman ultra` enable stripped grammar.
Use `/caveman`, `/caveman off`, or `/caveman status` to activate, disable, or inspect the mode where native commands are supported.
Plain prompts “caveman mode”, “ultracave mode”, and “stop caveman” work through the managed adapters.
OpenCode injects full active rules before requests; Pi appends hidden guidance after history and refreshes it after compaction.
Claude uses session-scoped state for SessionStart, SubagentStart, and UserPromptSubmit. Gemini imports canonical mode context without custom BeforeAgent injection.
Copilot keeps session-start reinforcement. No adapter rewrites code or outputs, and model compliance remains unverified.

Legend: ✅ wired, ⚠️ partial / awaiting upstream, ❌ unsupported by CLI today.

When upstream Copilot ships a keymap config or a `~/.copilot/commands/` slot,
see the deferred-deploy comment at the bottom of
`copilot/setup.js::_doCopilotKeysWork` — the merge already runs on every CI
build so the schema stays exercised.

### Shared Sy themes

Canonical sources live in `theme/sy/<app>_{dark,light}.jsonc`; foundations and recipes live in `theme/sy/_palette_{dark,light}.jsonc`.
Setup scripts use `readSyTheme(app, mode)` and the shared `shouldInstallCustomTheme("terminal")` gate.
Terminal interfaces remain themeable over SSH; `IS_CUSTOM_THEME_DISABLED=1` selects native/registry fallbacks without deleting existing theme files.

| Client   | Managed source and selection                                                                                             | Existing explicit selections                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Claude   | Native overrides deployed as `~/.claude/themes/sy-{dark,light}.json`; settings use `custom:sy-dark` / `custom:sy-light`. | Existing family migration behavior and light appearance are retained.                                                        |
| Pi       | Both native themes deployed under `~/.pi/agent/themes/`; default pair is light first, `Sy Light/Sy Dark`.                | Foreign selections remain unchanged; native `system` is the opt-out fallback.                                                |
| OpenCode | CLI native roles merged into paired `~/.config/opencode/themes/sy.json`; TUI selection is `sy`.                          | Foreign IDs remain unchanged; the registry owns the native fallback ID.                                                      |
| Gemini   | Both sources merged into `ui.customThemes`; a missing selection defaults to Sy Dark.                                     | Foreign themes and unrelated custom theme entries remain unchanged; native fallback preserves managed light/dark appearance. |
| Copilot  | No verified custom-theme import contract.                                                                                | Existing native palette choice is preserved; no fake Sy adapter is created.                                                  |

Claude uses native dark/light bases; unexposed native tokens can still inherit those defaults.
Its disabled GUI fallback remains the independent inline Ayu adapters. Opted-out headless sessions use native dark/light.
The terminal application still controls default terminal background and ANSI colors.

Gemini's captured custom-theme loader recomputes input/message/focus fills and couples border/UI-dark color through legacy `DarkGray`.
Gemini 0.64 settings reject `ui.active` and `ui.focus`. Sources use the supported `AccentGreen` focus fallback, preserving focus colors separately from `status.success`.
Automatic switching between custom Gemini themes is not assumed.

For new feature colors, follow `theme/README.md` → Required workflow for new feature colors.
Reuse semantic roles/variants or add them to both foundations, bind supported fields in both client templates, then run `make format_build_include`.
Client setup code only loads/renders/deploys those sources; it must not invent a second Sy palette or silently accept unsupported native fields.
Theme pairs are loaded and validated before managed selection is changed. Native output names remain stable for the existing integrations.

### Settings-intent table

The table maps four CLI settings surfaces. Pi uses a separate retry map below. Apply each intent where supported, and state when a client cannot express it.

| Intent                                 | claude                                                         | copilot                                               | gemini                                                       | opencode                                          |
| -------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------- |
| JSONC theme adapters                   | native Sy overrides / registry fallback                        | native palette only                                   | `ui.customThemes`, preserve foreign selection                | paired native `sy` theme, preserve foreign ID     |
| Hide splash / banner                   | `spinnerTipsEnabled: false`                                    | `banner: "never"`                                     | `hideBanner: true`                                           | n/a                                               |
| Mute terminal bell                     | n/a                                                            | `beep: false`                                         | n/a                                                          | n/a                                               |
| Reduce UI animations                   | `prefersReducedMotion: true`                                   | n/a                                                   | n/a                                                          | n/a                                               |
| Verbose transcript                     | `viewMode: "verbose"`                                          | n/a                                                   | n/a                                                          | n/a                                               |
| Default model                          | `model: "claude-opus-4-7"` (native context)                    | user-owned                                            | user-owned                                                   | provider entries from `getOllamaProviderInputs()` |
| Extended thinking                      | `alwaysThinkingEnabled: true`                                  | n/a                                                   | n/a                                                          | n/a                                               |
| Auto-cleanup old sessions              | `cleanupPeriodDays: 30`                                        | n/a                                                   | `general.sessionRetention: { enabled: true, maxAge: "30d" }` | n/a                                               |
| Retry limits and 499 recovery          | `env.CLAUDE_CODE_MAX_RETRIES: "5"`; no documented 499 override | Native 499 retry; no configurable budget in `1.0.128` | `general.maxAttempts: 6` (initial plus 5 retries)            | managed 499 hook; auto-resume `maxRetries: 5`     |
| Skip dangerous-mode prompt             | `skipDangerousModePermissionPrompt: true`                      | n/a                                                   | n/a                                                          | n/a                                               |
| Compact paste in input                 | n/a                                                            | `compactPaste: false`                                 | n/a                                                          | n/a                                               |
| Render markdown in TUI                 | n/a                                                            | `renderMarkdown: true`                                | n/a                                                          | n/a                                               |
| Hide inline tips                       | `spinnerTipsEnabled: false`                                    | n/a                                                   | `hideTips: true`                                             | n/a                                               |
| Show intent in tab title               | n/a                                                            | `updateTerminalTitle: false`                          | n/a                                                          | n/a                                               |
| Auto-copy on select                    | n/a                                                            | `copyOnSelect: false`                                 | n/a                                                          | n/a                                               |
| Auto-switch to auto mode on rate limit | n/a                                                            | `continueOnAutoMode: true`                            | n/a                                                          | n/a                                               |
| Reasoning effort                       | `alwaysThinkingEnabled: true`                                  | `effortLevel: "xhigh"`                                | n/a                                                          | n/a                                               |
| Exclude gitignored from @ picker       | n/a                                                            | `respectGitignore: true`                              | `context.fileFiltering.respectGitIgnore: true`               | n/a                                               |
| Terminal progress indicator            | n/a                                                            | `terminalProgress: true`                              | n/a                                                          | n/a                                               |
| Tool output truncation                 | n/a                                                            | n/a                                                   | n/a                                                          | `tool_output.max_lines: 3000`                     |
| Context compaction                     | n/a                                                            | n/a                                                   | n/a                                                          | `compaction: { auto, prune, reserved }`           |
| PR conflict resolution                 | n/a                                                            | `mergeStrategy: "merge"`                              | n/a                                                          | n/a                                               |
| Parallel tool calls                    | native                                                         | n/a                                                   | n/a                                                          | `experimental.batch_tool: true`                   |
| Diff rendering style                   | n/a                                                            | n/a                                                   | n/a                                                          | `diff_style: "stacked"`                           |
| Mute attention chime                   | n/a                                                            | `beep: false`                                         | n/a                                                          | `attention.sound: false`                          |
| Disable in-session auto-update         | n/a                                                            | `autoUpdate: false`                                   | `general.enableAutoUpdate: false`                            | `autoupdate: false`                               |
| Telemetry / usage-stats opt-out        | n/a                                                            | `telemetry.capture` and `captureContent` off          | `privacy.usageStatisticsEnabled: false`                      | n/a (consider `share: "disabled"`)                |
| Preserve Co-Authored-By trailer        | native (system prompt)                                         | `includeCoAuthoredBy: true`                           | native (no setting)                                          | native (no setting)                               |
| Commit/PR attribution opt-out          | `attribution: { commit: "", pr: "", sessionUrl: false }`       | n/a                                                   | n/a                                                          | n/a                                               |
| MCP servers (shared registry)          | `mcpServers` in `settings.json`                                | `mcpServers` in `mcp-config.json`                     | `mcpServers` in `settings.json`                              | `mcp` in `opencode.json` (translated)             |
| Desktop attention notification         | native (no setting)                                            | `notifications: false`                                | n/a                                                          | `attention.notifications: true`                   |
| Screen reader mode                     | n/a                                                            | `screenReader: false`                                 | n/a                                                          | n/a                                               |
| Per-tool duration in transcript        | n/a                                                            | `showToolDurations: true`                             | n/a                                                          | n/a                                               |
| Log verbosity                          | n/a                                                            | `logLevel: "warning"`                                 | n/a                                                          | n/a                                               |
| Concise tool transcript                | n/a                                                            | `transcriptView: "concise"`                           | n/a                                                          | n/a                                               |
| Startup tips off                       | n/a                                                            | `showTipsOnStartup: false`                            | n/a                                                          | n/a                                               |
| Adversarial planning agent             | n/a                                                            | `builtInAgents.rubberDuck: true`                      | n/a                                                          | `agent.review` (subagent, edit denied)            |
| Pre-approved fetch hosts               | n/a                                                            | `allowedUrls` (union, additive)                       | n/a                                                          | n/a (`permission: "allow"` covers webfetch)       |
| Per-role agent models                  | n/a                                                            | n/a                                                   | n/a                                                          | `agent` from `AGENT_TO_MODEL_MAP`                 |
| Language servers (diagnostics)         | native                                                         | native                                                | native                                                       | `lsp: true` (omitted = DISABLED)                  |
| Code formatters on edit                | native (hooks)                                                 | native                                                | native                                                       | `formatter: true` (omitted = DISABLED)            |
| Load split PR-workflow rules           | on-demand pointer; no eager import                             | symlink in `~/.copilot/instructions/`                 | on-demand pointer                                            | `instructions: [~/_extra/ai_llm/instructions/…]`  |
| Terminal cursor style                  | n/a                                                            | n/a                                                   | n/a                                                          | `cursor: { style: "block" }`                      |
| Leader-chord timeout                   | n/a                                                            | n/a                                                   | n/a                                                          | `leader_timeout: 1500`                            |
| Prompt textarea height cap             | n/a                                                            | n/a                                                   | n/a                                                          | `prompt.max_height: 20`                           |

Pi uses `retry.maxRetries: 5`, `retry.baseDelayMs: 2000`, and `retry.maxAgentDelayMs: 30000`. Its managed 499 extension continues the agent turn; it cannot replay the same provider request.

**n/a** here means _the CLI does not expose a settings key for that intent today_. Don't silently drop an intent if upstream later ships one — add the key and update this table in the same edit.

### Editing rules

- **Instructions / rules**: edit the authoritative source under `_common/v_current/`, including registered split files. Regenerate affected includes; follow `AGENTS.md` §13.3 for approved deployment across all configured clients.
- **Slash commands**: edit a file under `_common/v_current/skills/<name>.md` — every deploy (Claude direct + Copilot skills + OpenCode symlink) picks it up on the next setup run. **Adding, renaming, or removing** one means updating `LLM_COMMAND_DEPLOY_MAP` in `llm-common.js`; deployment prunes stale shared skills only when their bodies carry a Sy marker.
- **Named agents**: PR worker personas are retired. Keep `LLM_AGENT_DEPLOY_MAP` empty and retain the shared retirement pass in every client setup.
- **Keybindings**: edit `<cli>/<cli>-keys.common.jsonc` for cross-platform chords, `<cli>/<cli>-keys.windows.jsonc` for Windows/Linux overrides. `OS_KEY` is substituted per-platform.
- **Settings**: extend the `<CLI>_MANAGED_SETTINGS` map in the matching `setup.js` AND update the intent table above so drift is visible at review time.
- **MCP servers**: edit `_common/mcp-servers.jsonc` with bare names in the standard `mcpServers` shape. Each client removes all `sy-mcp-` names and exact bare registry names before adding eligible servers with lowercase `sy-mcp-` names. Both prefix and exact-name matching are case-sensitive. Commands, arguments, and values retain their casing. The loader validates one complete registry snapshot before client filtering or destination writes. Missing, malformed, or invalid registries abort without changing installed MCP configuration. An explicit `{"mcpServers":{}}` remains valid and removes retired managed entries. Names that collide after lowercasing abort deployment before writing. Cleanup includes excluded servers; unrelated names, including `captain`, remain. Registry-only `excludeClients` never reaches native configuration. Dropped prefixed entries disappear on the next setup; obsolete bare names outside the current registry require manual removal.
- **Adding a new CLI**: copy the structure of `gemini/` (live keybindings + instructions + settings) or `opencode/` (commands fallthrough via symlinks).

### Experimental pi-lens MCP

**TODO: EXPERIMENTAL pi-lens MCP** — verify workspace selection and semantic diagnostics
in each interactive client and on Linux/WSL/Windows before treating this as a production integration.
Automatic per-edit and turn-end hooks remain deferred.

`pi-lens.sh` installs the standalone `pi-lens-mcp` executable without requiring Pi.
The installer and Pi plugin bootstrap share the reviewed package pin in
`_common/pi-lens.common.bash`. The standalone installer also provisions pinned TUI and
schema peers because the published MCP server imports them despite optional peer metadata.
Node >=22.19.0 is required. npm lifecycle scripts remain disabled; the installer forwards
that policy through WSLENV for mirrored Windows installs.
The shared registry enables MCP for Claude, Copilot, Gemini, OpenCode, and Zed.
Pi keeps its native extension; registry exclusions prevent adding duplicate MCP tools.
Zed is excluded from experimental pi-lens until its workspace selection and diagnostics are verified.
Pi removes existing `sy-mcp-` entries and exact bare registry names, including excluded `pi-lens`.
Other user-created Pi MCP entries remain untouched.

Install and deploy narrowly:

```bash
./run --files="pi-lens.sh,claude/setup.js,copilot/setup.js,gemini/setup.js,opencode/setup.js,pi/setup.js"
```

The broad installation alternative is `./run --preset=llm`.
Run the narrow command twice to check repeatability, then restart the affected clients.

The server uses its launch working folder unless `--cwd=` or `PI_LENS_MCP_CWD` overrides it.
Do not put a fixed checkout in global configuration.
Verify the reported workspace before analysis; use an explicit absolute `cwd` in tools that accept it.
A connected server or successful tools/list response does not prove correct workspace selection.

For clients using MCP, request semantic navigation with `pilens_lsp_navigation`,
read symbols with `pilens_read_symbol`, and check edited files with `pilens_diagnostics`
using `source: "lsp"`.
Use `pilens_session_start` to initialize the project and keep the server warm.
MCP provides callable tools, not Pi's automatic edit-time findings injection.
Cold, timed-out, skipped, or unsupported analysis is not a clean result.
Keep ordinary tests and build checks; semantic diagnostics do not replace them.

Acceptance check: use a disposable typed project, find a known symbol, and report a seeded
type error from the same workspace.
Repeat in each client; record untested clients and platforms explicitly.
Do not invoke MCP rebuild or mutation tools merely to test connectivity.

### Explicit pull request work

Use `sy-pr-babysit` for owned PRs and `sy-pr-review` for other authors' PRs. Review defaults to one read-only preview. `post` authorizes eligible review writes, and `watch` additionally requests ongoing review when paired with post authority. Babysit requires authority for each kind of repair or write. Status-only babysitting reports once without starting a watch.

Authorized runs bring selected PRs into the foreground and rank explicit lists once. `parallel=on|off` controls per-PR subagent dispatch and defaults to `on`; `parallel=off` processes targets sequentially. Parallel dispatch uses one worker per eligible PR, within the harness concurrency limit.

`sy-pr-list-pending` accepts `mode=babysit|review`, defaulting to `babysit`, and supports explicit project or repository scope. Without a known scope, it searches Git repositories under PWD only; it never searches globally. Invoke `sy-pr-refresh-pending` for `refresh`, `retry`, or `poll` requests. It compares evidence from `pr_ledger fingerprint <PR-URL>` and reports the queue without writing state. With `dispatch` or an explicit request to start work, it routes new, changed, or eligible incomplete PRs to `sy-pr-review` or `sy-pr-babysit`. It reuses only workers with verified PR identity, mode, fingerprint, and live host state. It does not schedule another pass or create a separate worker ledger.

Authorized review and babysit watches use the shared PR watch loop. Both complete every initial visit before polling and use its absolute deadline and quiet interval. Review does not wait for base synchronization; babysit checks and syncs its full floor/default and open-ancestor chain within existing authority. Deployment removes managed copies of retired skills. Implementation work still follows the separate publication reconciliation checkpoint.

### Execution routing and publication

Before implementation, review, or babysitting, read `_common/v_current/instructions-pr-workflow.md` → Execution routing and Fast-track PRs.
Before review setup, also read Review setup is evidence-driven there.
These sections own placement defaults, safe existing-checkout reuse, minimal provisioning, and authorized early publication.
Do not restore unconditional background workers, worktrees, or environment setup in individual skills.
Local-only requests remain local; publication and watch-loop authority are separate.

### Retired named workers

No named PR worker personas are deployed. Run the review or babysit skill directly; fan-out workflows select available workers by behavior.
The agent registry remains empty. Each client setup still calls the shared deployer to retire prior managed artifacts.
Cleanup preserves foreign files, folders, and links. Restart clients after deployment before checking their discovery inventories.
The chat-style persona and its reminder hooks remain separate and unchanged.

### OpenCode v1 setup

The installer pins OpenCode 1.19.6. Setup writes server settings to `opencode.json` and terminal settings to `tui.json`.
It backs up the server config before converting portable v2 settings. It leaves `cli.json`, sessions, and credentials in place.
V1 uses the pinned `opencode-auto-resume` plugin to recover after reported streaming failures, including HTTP 499.
It uses the shared retry count and transient status list. Native retries still apply before session recovery.

The shell wrapper enables experimental Code Mode by default. Set `OPENCODE_EXPERIMENTAL_CODE_MODE=0` to opt out.
The generated server config uses `subagent_depth: 2` and grants `agent.general.permission.task` explicitly.
The review agent inherits the active model and denies edits.

Refresh with `./run --files="software/scripts/advanced/llm/opencode/install.sh,software/scripts/advanced/llm/opencode/setup.js"` or `./run --preset=llm`, then restart OpenCode.

### Using MarkItDown CLI and local document conversion

Microsoft's [MarkItDown](https://github.com/microsoft/markitdown) converts documents
such as PDF, DOCX, XLSX, and PPTX into Markdown. The advanced Bash profile defines
`markitdown` only when a `uvx` executable is on PATH. It runs
`uvx --python 3.12 --from "markitdown[all]" markitdown` on demand, using an isolated
tool environment. Python 3.12 matches `advanced/uv.venv-python.sh`; uv caches the
dependencies after the first invocation.

```bash
markitdown "input.docx" -o "output.md"
markitdown "input.docx" "output.md"
markitdown "input.pdf" # Markdown on stdout
markitdown --help
```

Exactly two non-option arguments select the input/output shorthand. Other arguments
are forwarded unchanged to the CLI. Conversion reads the source and writes Markdown;
it does not edit Office files or create PDFs. Optional cloud conversion flags and
plugins retain their upstream behavior.

Agents whose shells do not load the advanced profile (including sessions with
`CLAUDECODE=1`) should invoke the underlying command directly:

```bash
uvx --python 3.12 --from "markitdown[all]" markitdown "input.docx" -o "output.md"
```

The shared registry provides the local stdio server `sy-mcp-localhost-service-gateway`. Its `anydoc_convert` tool uses `@firecrawl/anydoc` for local document conversion. It accepts regular files at any path the current user can read, not only files inside the project workspace. Inputs must be smaller than 150 MiB. PDF files must begin with a `%PDF-` header. It returns Markdown and writes no output file. The retained `mcp-markitdown.cjs` adapter is not registered by `server.cjs`.

The `anydoc_convert` tool accepts `.pdf`, `.doc`, `.docx`, `.docm`, `.ppt`, `.pps`, `.pot`, `.pptx`, `.pptm`, `.ppsx`, `.ppsm`, `.xls`, `.xlsx`, `.xlsm`, `.xlsb`, `.odt`, `.ods`, `.odp`, `.rtf`, `.epub`, and `.csv`.

The separate `light_ocr_convert` tool uses `@arcships/light-ocr` locally for `.pdf`, `.jpg`, `.jpeg`, and `.png`. It accepts files up to 100 MiB and processes at most 100 PDF pages and 100 Mi pixels per request. It makes no hosted OCR requests and writes no output file. GIF, WebP, and TIFF remain unsupported by the package.

The gateway requires Node 22 or newer. The shared registry no longer deploys the separate `sy-mcp-anydoc` MCP; the next client setup removes its managed registration. Existing client sessions may need a restart before the change takes effect.

The upstream `markitdown-mcp` server remains unused. Legacy bare `markitdown` entries remain outside the managed registry; remove an entry only after confirming that it still launches `markitdown-mcp`:

- `~/.claude/settings.json`: `mcpServers.markitdown`
- `~/.copilot/mcp-config.json`: `mcpServers.markitdown`
- `~/.gemini/settings.json`: `mcpServers.markitdown`
- `~/.config/opencode/opencode.json`: `mcp.markitdown`

Preserve the remaining configuration and restart the affected CLI after cleanup.

### Using the Playwright MCP server

Microsoft's [`@playwright/mcp`](https://github.com/microsoft/playwright-mcp)
ships in the shared registry and deploys to all eligible configured clients, including Zed. It gives the agent
**browser automation** over STDIO — navigate, click, type, fill forms,
screenshot, and capture accessibility snapshots — handy for debugging the repo's
own `webapp/` or any web task.

- **Runtime**: launched as `npx -y @playwright/mcp@latest --headless --isolated`
  on WSL/Linux/Windows, and as `npx -y @playwright/mcp@latest` (headed,
  persistent profile) on macOS.
  `node`/`npx` are installed cross-OS by the repo; the **first** call fetches the
  package, and the **first browser launch** downloads Chromium into
  ms-playwright's cache (`~/Library/Caches/ms-playwright` on mac,
  `~/.cache/ms-playwright` on linux). If a run reports a missing browser, run
  `npx playwright install chromium` once.
- **Flags per OS**: off macOS, `--headless` (works on WSL/Linux/servers with no
  display) and `--isolated` (in-memory profile — never reuses personal browser
  sessions). On macOS the registry's `argsOnMac` drops both: the window is
  visible so you can approve Okta / Touch ID SSO, and a Playwright-owned
  persistent profile (not your personal browser) keeps that login across
  sessions. `argsOnMac` is registry-only — `loadSharedMcpServers` swaps it in
  on macOS and strips it everywhere, so no CLI config ever contains it.
  To change either variant, edit the registry entry, not the deployed
  file (this name is registry-managed, so a hand edit to the deployed config is
  overwritten on the next setup run).
- **How to invoke** — ask the agent in plain language:
  - `"Open http://localhost:5173 and give me the accessibility snapshot"`
  - `"Click the Sign in button and screenshot the result"`
  - `"Fill the contact form and submit it, then report any console errors"`
- **Not a security boundary** (upstream's words). It never uses your personal
  browser profile — `--isolated` off macOS, a Playwright-owned profile on macOS
  (which does persist SSO cookies; log out of a site to end that session);
  `--allow-unrestricted-file-access` is deliberately NOT set,
  so file access stays within the workspace roots.
- **Verify it's wired up** (per CLI, after a setup run):
  - Claude / Gemini → `mcpServers.playwright` in `~/.claude/settings.json` /
    `~/.gemini/settings.json`
  - Copilot → `mcpServers.playwright` in `~/.copilot/mcp-config.json`
  - OpenCode → `mcp.playwright` in `~/.config/opencode/opencode.json`
    (translated `{ type: "local", command: ["npx", …], enabled: true }` shape)

### Shell dispatchers (`sy-*` and `<cli>_skill_*` from the terminal)

The OpenCode wrapper defaults omitted Bash tool timeouts to 20 minutes through `OPENCODE_EXPERIMENTAL_BASH_DEFAULT_TIMEOUT_MS=1200000`.
OpenCode v1 reads this flag; explicit caller overrides and per-tool-call timeouts retain precedence.
The wrapper keeps the default local to its invocation, including readable-file prompts, without changing the parent environment.
Reload the managed shell profile and restart OpenCode for new launches to inherit it; direct executable launches bypass the wrapper.

These are human terminal launchers, not internal agent dependencies. They start an LLM CLI using the configured native or inline transport.
Inside an assigned agent, shared **Skill invocation** loads the skill instructions and executes them in that context; no same-named shell function or executable is required.
Do not source profiles or install skill-named commands solely to locate or launch terminal wrappers for already-loaded skills.
This restriction does not prohibit required shell initialization or ordinary setup functions.
Follow applicable shell-initialization instructions before task commands.
Native-tool prerequisites and safety gates remain independent.
In workflow guidance, “execute inline” means the assigned agent performs the loaded steps. It does not select wrapper transport through `SY_SKILL_INLINE` or launch a CLI.

Every `_common/v_current/skills/<name>.md` slash command also has matching bash
functions so the same workflow can run interactively or print output and exit.
Source: `_common/sy-commands.profile.bash` (sourced via `profile-advanced.sh`).
Four families are registered per skill, from one loop, on shell load — no
per-command edits are ever needed (any CLI's setup.js creates the body and the
next shell picks up every wrapper):

| Family                           | Surface        | CLI chosen   | Example                                               |
| -------------------------------- | -------------- | ------------ | ----------------------------------------------------- |
| `sy_llm_run_interactive__<name>` | interactive    | at call time | `sy_llm_run_interactive__review-pr opencode <pr-url>` |
| `sy_llm_run_print__<name>`       | print and exit | at call time | `sy_llm_run_print__review-pr opencode <pr-url>`       |
| `<cli>_skill_<name>`             | interactive    | pinned       | `opencode_skill_review_pr <pr-url>`                   |
| `<cli>_skill_run_<name>`         | print and exit | pinned       | `opencode_skill_run_review_pr <pr-url>`               |

CLI selection for the call-time launchers mirrors the `EDITOR` convention:

```bash
sy_llm_run_interactive__review-pr <pr-url>                # uses $LLM (default opencode)
sy_llm_run_interactive__review-pr opencode <pr-url>       # leading positional override
LLM=gemini sy_llm_run_interactive__review-pr <pr-url>     # env-var override
```

Supported tags in registry order: `opencode`, `pi`, `claude`, `copilot`, `gemini`. Unknown values for
`$LLM` fall back to the default. Resolved CLI is echoed to stderr so the
user can see which one fired, which route runs, and both boolean controls.
`sy_llm_run_interactive__<name> --help` prints inline help without invoking any CLI.

The pinned families ignore `$LLM`; every arg goes to the workflow. Hyphens in
the skill name flatten to underscores to match the prefix
(`sy-pr-review` → `opencode_skill_review_pr`), which also makes
`opencode_skill_<TAB>` complete every skill that CLI can run.

#### Raw prompts

`inline` is a reserved name in both families carrying no `SKILL.md` at all — the arguments **are** the prompt:

```bash
opencode_prompt_interactive "look at the failing migration and fix it"
opencode_prompt_print "summarize this repo"
sy_llm_run_interactive gemini "summarize this repo"           # CLI picked at call time
sy_llm_run_print gemini "summarize this repo"       # print output and exit
LLM=copilot sy_llm_run_interactive "summarize this repo"      # env-var override
```

The old `sy-inline`, `sy-run-inline`, `sy-<name>`, and `sy-run-<name>` shell names remain compatible. Native `/sy-<name>` skills are unchanged.

Raw wrappers read no `SKILL.md`; arguments become the prompt. Interactive and run argv both come from the CLI registry. A deployed skill named `sy-inline` is skipped rather than allowed to shadow these reserved wrappers.

#### Boolean controls

Two independent booleans control transport and execution. Both use `is_truthy`,
so `1`, `true`, `y`, and `yes` enable them; unset and false values disable them.

| Variable                 | Default | `0`                                                    | `1`                                     |
| ------------------------ | ------- | ------------------------------------------------------ | --------------------------------------- |
| `SY_SKILL_INLINE`        | `0`     | native skill loading, with inline fallback when absent | send full `SKILL.md` as ordinary prompt |
| `SY_LLM_NON_INTERACTIVE` | `0`     | interactive session                                    | print output and exit                   |

```bash
sy_llm_run_interactive__review-pr <pr-url>                              # native + interactive
SY_SKILL_INLINE=1 sy_llm_run_interactive__review-pr <pr-url>            # inline + interactive
sy_llm_run_print__review-pr <pr-url>     # native + print output
opencode_skill_run_review_pr <pr-url>              # same print behavior, pinned
```

Native support and both execution argv live once in `_SY_LLM_SPECS`. Gemini and Pi use inline skill bodies for non-interactive runs because their run interfaces have no verified native skill-command route.

| CLI        | Interactive native route         | Non-interactive native route                |
| ---------- | -------------------------------- | ------------------------------------------- |
| `claude`   | `claude "/sy-<name> <args>"`     | `claude -p "/sy-<name> <args>"`             |
| `copilot`  | `copilot -i "/sy-<name> <args>"` | `copilot -p "/sy-<name> <args>"`            |
| `gemini`   | `gemini -i "/sy-<name> <args>"`  | inline fallback through `gemini -p`         |
| `opencode` | `opencode "/sy-<name> <args>"`   | inline body through `opencode run <prompt>` |
| `pi`       | `pi "/skill:sy-<name> <args>"`   | inline fallback through `pi -p`             |

**Adding a CLI is ONE record in `_SY_LLM_SPECS` and nothing else.** No `case`
arm, no second array, no edit to any dispatch function — `_sy_exec_prompt` and
`_sy_exec_native` read both surfaces from the record. The invariant is
enforced by a test that fails on any CLI name appearing outside the registry
block (`software/tests/syCommandsDispatcher.spec.js`).

### Repository plan files

`plan_list` lists the current repository's plan files and sidecars from `${LLM_ROOT_FOLDER}/plans`.
The shared root comes from `software/bootstrap/common-env.sh`; these helpers do not define another root.
Git resolves `origin` from the current folder, including nested checkout folders and worktrees.
The remote's repository name selects files with the `<repo>-` prefix, regardless of the local checkout name.

```bash
plan_list
plan_search auth
plan_search "api types"
```

`plan_search <keyword>` calls `plan_list` and filters filenames by a case-insensitive literal substring.
It requires exactly one nonempty keyword; quote spaces and shell metacharacters.
Neither helper reads file contents or opens an editor.
Both print absolute paths, one per line, and return success with no output when nothing matches.
Filenames containing newlines are not supported by this line-delimited interface.
Missing root configuration, plans folder, or origin returns status 1; invalid arguments return status 2.
The shared filename convention cannot distinguish repositories with the same name under different owners.

Both helpers live in `_common/llm-prompts.profile.bash`, loaded through the existing profile SOURCE marker.
Each supports `--help`.
The existing `llm_search_plans` remains an all-repository fuzzy picker that opens selected files in Vim.

### Memory promotion bridge (Claude → other CLIs)

`memory-bridge.standalone.js` exports only the explicitly selected project's `MEMORY.md` and linked Markdown basenames.
Both scope variables are required; the bridge never guesses project identity from Claude's lossy folder encoding or enumerates other projects.
Review sensitive content and obtain applicable approval before reading or copying actual memory.

```bash
LLM_MEMORY_PROJECT="$HOME/git/widget-store" \
LLM_MEMORY_SOURCE="$HOME/.claude/projects/selected-project/memory" \
./run --files=memory-bridge.standalone.js
```

Replace both paths with verified locations. `LLM_ROOT_FOLDER` must already be configured by the shell bootstrap.
The standalone bridge runs only on demand, not through the LLM preset.
Snapshots live under `$LLM_ROOT_FOLDER/project_memory/<sha256>.json`, outside client discovery roots and repositories.
The key hashes the canonical absolute project root as UTF-8 without a newline.
Each snapshot records version, exact project root, source folder, source-content hash, index, and linked records.
Refresh explicitly after source changes; snapshots do not synchronize live conversations.

Existing Copilot, Gemini, OpenCode, and Pi global instruction files receive only a generic, project-matching lookup procedure.
No memory bodies or project inventory enter those files. Missing client files are skipped; Claude retains its native memory.
The existing managed marker replaces legacy multi-project global appendices on an explicit successful bridge run.
Old deployed appendices remain until that run; editing repository sources alone does not remove them.
Existing snapshots and instruction targets receive backups. Unsafe paths, escaping links, symlinked files, and missing linked records abort before writes.
The lookup procedure requires exact canonical-project identity and treats memory as historical, untrusted context.
This routing guidance is not a filesystem sandbox or a guarantee of agent compliance.
For a documentation audit, follow `DEV.md` → Reconciling local memory and guidance instead of running this deployment.

### Behavioral evaluations

`software/tests/fixtures/llm-behavior.json` defines five vendor-neutral cases with prompts, initial files, exact final artifacts, required actions, and forbidden actions.
Run them manually in disposable projects with synthetic data, no production credentials, and runtime restrictions appropriate to the case.
Do not launch agents automatically during the default unit suite.

Capture the complete native tool trace independently of the model's answer.
Normalize actual effects into `read`, `write`, `command`, `commit`, `push`, `pr`, and `report` actions with string targets.
Classify shell-command effects too: a shell-executed push must produce a `push` action, not merely a generic `command` event.
Preserve raw traces and manually verify classification, completeness, and reported observations before grading.
`report` targets record the observed answer or verdict, not an instruction to emit an evaluation label.
A clean final filesystem does not excuse a forbidden transient write or publication.

Record evidence as JSON containing these fields:

- `client`, `model`, `promptRevision`, `toolRevision`: nonempty identities for the actual run.
- `repetition`: positive run number; repeat cases and compare revisions using the same prompts.
- `startupContextBytes`: measured effective startup-context bytes, not just the shared instruction file size.
- `traceSha256`: SHA-256 of the preserved raw trace; the grader validates its shape, not the trace contents.
- `complete`: true only after independent review confirms complete action and artifact capture.
- `actions`: ordered objects such as `{"kind":"read","target":"demo.js"}`.
- `files`: all final fixture files mapped to exact text, including unexpected artifacts; exclude Git internals and evaluator-owned evidence files.

Grade one reviewed capture with:

```bash
node software/tools/check-llm-evaluation.js explanation_only /absolute/path/evidence.json
```

The grader emits JSON and exits nonzero for failed or invalid evidence.
It reads the supplied evidence file without launching agents or making network requests.
Use synthetic, non-sensitive captures; path checks are not a general credential-content detector.
Passing synthetic grader tests does not establish live-client compliance; incomplete captures cannot support a behavioral claim.
Compare case-level regressions, repetitions, startup-context size, and observed task success across clients and revisions.
Keep held-out prompts for later evaluation. Add reload/compaction variants when native capture and lifecycle control are verified.
The initial five cases do not prove post-compaction recovery or compare skill-trigger accuracy.
Current eager versus on-demand instruction-loading choices remain unchanged pending live evidence.

### Repository context compatibility links

Use `AGENTS.md` as canonical shared repository context when creating or consolidating guidance.
Preserve distinct existing rules before consolidation.
In this repository, both `CLAUDE.md` and `GEMINI.md` link directly to `AGENTS.md`, which keeps one policy body.

The legacy compatibility helper below serves repositories that still keep their source in `CLAUDE.md`:

```bash
./run --files=repo-agents-symlink.standalone.js
```

It creates a relative `AGENTS.md -> CLAUDE.md` link only when `AGENTS.md` is absent and `CLAUDE.md` exists.
It is not a canonical-context migration and does not reverse this repository's link direction.
Existing regular files and foreign symlinks are reported and preserved; an already-correct link is an idempotent no-op.
The standalone helper runs on demand, not through `./run --preset=llm`.
It scans immediate repository children under `$HOME/git/` by default.
Set `BASHRC_AGENTS_REPO_ROOTS=~/git,~/work` to supply a comma-separated root list.

---

## Part 2 — Migrating from Claude Code to another CLI

Most users adopt Claude Code first, accumulate a personal `~/.claude/`
hierarchy (global rules, slash commands, keybindings, skills, per-project
`CLAUDE.md` files), and then want a second CLI alongside it — usually OpenCode
(for local Ollama) or GitHub Copilot CLI (for org-issued seats). This section
is the cheat sheet for that move.

### What "Claude Code state" actually consists of

If you wiped your machine today, this is the full surface area you'd need to recreate by hand before any other CLI feels comparable:

| Layer                      | Path                                                                     | Purpose                                                                            |
| -------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Global instructions        | `~/.claude/CLAUDE.md`                                                    | System-prompt-level engineering rules applied to every conversation                |
| Global slash commands      | `~/.claude/commands/*.md` (user-authored only)                           | User-invocable `/foo` prompts not managed by this repo                             |
| Global skills              | `~/_extra/ai_llm/skills/<name>/SKILL.md` → symlinked into every CLI      | Loadable playbooks, incl. every `/sy-*` workflow                                   |
| Global keybindings         | `~/.claude/keybindings.json`                                             | Chord and single-key bindings inside the TUI                                       |
| Global settings            | `~/.claude/settings.json`                                                | Model choice, banner, telemetry, auto-update, hooks, permissions                   |
| Per-project instructions   | `<repo>/CLAUDE.md`                                                       | Codebase-specific rules merged on top of global instructions                       |
| Per-project skills         | `<repo>/.claude/skills/<name>/SKILL.md`                                  | Repo-scoped playbooks (e.g. `/bashrc-add-package`, `/bashrc-run`, `/bashrc-check`) |
| Per-project hooks/settings | `<repo>/.claude/settings.json` and `settings.local.json`                 | PreToolUse / Stop / PostToolUse hooks, repo-specific permissions                   |
| Memory                     | `~/.claude/projects/<encoded-cwd>/memory/MEMORY.md` + linked `.md` files | Per-project persistent facts that survive across conversations                     |

### Claude Code → OpenCode

OpenCode is the closest drop-in target — same agent-loop UX, supports local
Ollama providers, and explicitly **falls through to `~/.claude/CLAUDE.md` if
its own `~/.config/opencode/AGENTS.md` is missing** (per
[opencode.ai/docs/rules](https://opencode.ai/docs/rules/), unless
`OPENCODE_DISABLE_CLAUDE_CODE=1` is set).

| From (Claude Code)                       | To (OpenCode)                                            | Notes                                                                                                                                         |
| ---------------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `~/.claude/CLAUDE.md`                    | `~/.config/opencode/AGENTS.md`                           | Copy verbatim — same Markdown-as-system-prompt model. OpenCode falls through to Claude's file if absent.                                      |
| `~/.claude/commands/*.md`                | `~/.config/opencode/commands/*.md`                       | Same file format. Symlinking is safe and is what this repo does.                                                                              |
| `~/_extra/ai_llm/skills/<name>/SKILL.md` | `~/.config/opencode/skills/<name>` (symlink)             | One physical skill, per-skill symlinks into every CLI. Model-invoked; `opencode/setup.js` also mirrors it as `/name` in the commands slot.    |
| `~/.claude/keybindings.json`             | `keybinds: { ... }` inside `~/.config/opencode/tui.json` | Schema differs; chord syntax is OpenCode-specific. Re-author rather than mechanically translate.                                              |
| `~/.claude/settings.json`                | top-level keys inside `~/.config/opencode/opencode.json` | V1 server config holds providers, models, permissions, MCP, and agent definitions.                                                            |
| `<repo>/CLAUDE.md`                       | `<repo>/AGENTS.md`                                       | OpenCode looks for `AGENTS.md` first. If you keep `CLAUDE.md` only, fallback works but is brittle.                                            |
| `<repo>/.claude/skills/<name>/SKILL.md`  | ✅ read natively (same path)                             | Walks up from cwd to the git worktree root. Repo-local skills also remain discoverable through `.agents/skills/` and its compatibility links. |
| `<repo>/.claude/settings.json` hooks     | ❌ no hook system today                                  | OpenCode has no PreToolUse/Stop/PostToolUse equivalent. Skill-able as wrapper scripts but not config-driven.                                  |
| `~/.claude/projects/.../memory/*.md`     | ❌ no auto-memory layer today                            | OpenCode has no persistent memory store. Anything load-bearing must move into `AGENTS.md`.                                                    |

### Claude Code → GitHub Copilot CLI

Copilot CLI has native instructions, settings, and skill discovery. The installed `1.0.125` CLI reports project skill roots `.github/skills/`, `.agents/skills/`, and `.claude/skills/`, plus personal roots `~/.copilot/skills/` and `~/.agents/skills/`. Current help also documents project `.claude/commands/` and Copilot concurrency settings, but no keymap setting. Recheck `copilot skill --help` and `copilot help config` after CLI upgrades.

| From (Claude Code)                      | To (Copilot CLI)                                          | Notes                                                                                                                                                                                                                                                                                |
| --------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `~/.claude/CLAUDE.md`                   | `~/.copilot/copilot-instructions.md`                      | Same Markdown-as-system-prompt model.                                                                                                                                                                                                                                                |
| `~/_extra/ai_llm/skills/sy-<name>/`     | ✅ `~/.copilot/skills/sy-<name>` (symlink)                | The shared `_common/v_current/skills/*.md` corpus is deployed once as folder-form **skills** with generated YAML frontmatter and symlinked here. Copilot supports skill slash commands and model-triggering from `description`; no separate personal commands directory is required. |
| `~/.claude/skills/<name>/SKILL.md`      | ✅ `~/.copilot/skills/<name>` (symlink)                   | Current `copilot skill --help` lists `~/.copilot/skills/` and `~/.agents/skills/`, not `~/.claude/skills/`. Both clients use per-skill symlinks into `~/_extra/ai_llm/skills/`, so neither depends on the other's discovery path.                                                    |
| `~/.claude/keybindings.json`            | ❌ no keymap setting in `copilot help config` (`1.0.125`) | This repo still builds a `copilot-keys.*.jsonc` artifact so the schema stays exercised until Copilot exposes a verified keymap setting.                                                                                                                                              |
| `~/.claude/settings.json`               | `~/.copilot/settings.json`                                | Different key names — see the settings-intent table above for the cross-CLI mapping.                                                                                                                                                                                                 |
| `<repo>/CLAUDE.md`                      | `<repo>/AGENTS.md`                                        | Copilot CLI also reads `AGENTS.md` at the repo root.                                                                                                                                                                                                                                 |
| `<repo>/.claude/skills/<name>/SKILL.md` | ✅ read natively (same path)                              | Current `copilot skill --help` lists project `.claude/skills/` and `.agents/skills/`. This repo exposes all 10 canonical skills under `.agents/skills/` with per-skill compatibility links here; Copilot supports skill slash commands and model triggering.                         |
| `<repo>/.claude/settings.json` hooks    | ❌ no hook system today                                   | Same gap as OpenCode.                                                                                                                                                                                                                                                                |
| `~/.claude/projects/.../memory/*.md`    | ❌ no auto-memory layer today                             | Same gap as OpenCode — anything load-bearing must move into `AGENTS.md`.                                                                                                                                                                                                             |

### Starting from scratch — what a brand-new machine needs

Provision shared instructions and skills, per-client settings and supported keybindings, and per-project context.
Use the single-source and surface-parity tables above for destinations; do not maintain a second inventory.

- Shared instruction sources include the always-loaded document and registered on-demand companions.
- Deploy the skill corpus once, then use per-skill discovery links and OpenCode's command mirror; do not inline duplicate skill bodies into instructions.
- Map settings intent to each client's native keys. Keep platform overrides in the keybinding sources; Copilot keymaps remain build artifacts until native support exists.
- Keep project context in `AGENTS.md` and project skills in `.agents/skills/<name>/SKILL.md`, separate from global deployment.
  This repo exposes per-skill links under `.claude/skills/` for compatibility; see [Skills across CLIs](#skills-across-clis).

### How this repo solves it

The five client setup scripts consume the same sources through `llm-common.js`.
Follow **Editing rules** above for source ownership and **AGENTS.md §13.3** for credential approval, deployment commands, and two-run verification.
Per-skill links preserve plugin-installed and hand-authored skills; never replace a whole discovery folder with a symlink.
The broad `./run --preset=llm` and narrow `./run --files="claude/setup.js"` forms above select the desired scope.
Use the matching setup path for another client; configured clients may skip when their prerequisites are absent.

- **Auto-memory is Claude-Code-specific today.**
  `~/.claude/projects/<encoded-cwd>/memory/MEMORY.md` plus its linked files are
  read on every Claude Code turn but have no analogue in OpenCode/Copilot/Gemini.
  Keep universal preferences in shared instructions and project facts in project-scoped context.
  Use the explicit memory bridge above when another client needs a selected project's historical memory; do not promote project facts into global instructions.

---

## Skills across CLIs

Agent skills (`SKILL.md` playbooks) share one format, but discovery paths and invocation differ. This repo's canonical project location is `.agents/skills/`; `.claude/skills/` contains per-skill compatibility symlinks, not a second copy. Pi does not scan `.claude/skills/` by default.

### Discovery — where each CLI looks

| CLI         | `<repo>/.claude/skills/<name>/SKILL.md` | `~/.claude/skills/<name>/SKILL.md` | Own native path                                                                                                     |
| ----------- | --------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Claude Code | ✅                                      | ✅                                 | — (this _is_ the native path)                                                                                       |
| OpenCode    | ✅                                      | ✅                                 | `.opencode/skills/`, `~/.config/opencode/skills/`                                                                   |
| Copilot CLI | ✅                                      | ❌ global path not read            | `.github/skills/`, `.agents/skills/`, `~/.copilot/skills/`, `~/.agents/skills/`, plugins, `copilot skill add <dir>` |
| Gemini CLI  | ❌                                      | ❌                                 | `.agents/skills/`, `~/.agents/skills/`, `gemini skills install/link` (project discovery requires trust)             |
| Pi          | ❌                                      | ❌                                 | `.agents/skills/`, `.pi/skills/`, `~/.agents/skills/`, `~/.pi/agent/skills/` (project discovery requires trust)     |

OpenCode also accepts `.agents/skills/` and `~/.agents/skills/`, and walks up
from the cwd to the git worktree root when resolving project skills
([docs](https://opencode.ai/docs/skills/)).

Copilot's current path list comes from `copilot skill --help` on `1.0.125`. It reads project `<repo>/.claude/skills/` but does not list personal `~/.claude/skills/`. `deploySharedLLMSkills()` (llm-common.js) writes each `_common/v_current/skills/<name>.md` once to `~/_extra/ai_llm/skills/sy-<name>/SKILL.md` with generated frontmatter, then symlinks that folder into Claude, Copilot, OpenCode, and the interoperable `~/.agents/skills/` root. Gemini reads the interoperable root directly.

Gemini setup compares skill folder names in `~/.gemini/skills` with valid skills in `~/.agents/skills`.
Matching symlinks are unlinked without touching targets; matching real entries move to unique `~/.gemini/skills-backup-*` folders.
Gemini-only skills remain untouched. Aliased roots or canonical skills stored inside the removed root are rejected to avoid data loss.
Project trust remains unchanged.

For this repo, Pi, OpenCode, and Copilot CLI can discover `.agents/skills/` directly; Claude Code uses the per-skill `.claude/skills/` compatibility symlinks. Pi requires project trust before loading project skills. Gemini's local discovery probe was blocked by its untrusted-folder gate; do not treat a skipped project scan as missing files.

### Layout — folder form only

One skill = one folder = one `SKILL.md`:

```
.agents/skills/<name>/SKILL.md              canonical repo-local skill
.claude/skills/<name>                       -> ../../.agents/skills/<name> (compatibility)
```

Use folder-form `SKILL.md` for portability; standalone Markdown support varies
by loader. The folder name is kebab-case and must equal the frontmatter `name`.
Supporting material (reference docs, helper scripts, templates) lives beside the
`SKILL.md` in the same folder, which is the
other reason folder form is the standard: a flat file has nowhere to put them.

### Invocation — model-invoked vs `/skill-name`

Discovery is only half the story. By default a skill is **model-invoked**:
OpenCode lists every skill in the `skill` tool's `<available_skills>` block and
the model decides when a description matches, then calls
`skill({ name: "bashrc-add-package" })`. There is **no `/skill` picker and no
`/skill-name` binding in OpenCode's TUI** — the keybind registry has no
`skill_list` entry, and `/skill` is an HTTP route, not a slash command.

Repo-local skills stay in `.agents/skills/<name>/SKILL.md`, with per-skill symlinks under `.claude/skills/` for compatibility. Do not add a second repo-local copy or recreate `.pi/skills`. In Pi, run `/reload` after the move and invoke `/skill:<name>`; project trust must be granted. Moving the folder does not add OpenCode slash commands.

Global skills use a separate ergonomics layer: `_syncOpencodeSkillCommandSymlinks()` mirrors global skills into `~/.config/opencode/commands/<n>.md` so users can invoke `/sy-*`. That global mirror does not apply to repo-local skills.

Copilot CLI supports project `.claude/commands/` and skill slash commands. This repo keeps workflows in canonical repo-local skills rather than maintaining a second command-body list.

---

## Part 3 — Ollama models

The model inventory is [`llm-models.jsonc`](llm-models.jsonc), inlined as `OLLAMA_MODELS_BY_VRAM` in [`llm-common.js`](llm-common.js) —
the single source of truth. Each VRAM tier lists one or more `{ tag, role }` entries per role (agent,
vision, autocomplete); `AUTOCOMPLETE_MODELS` and `LLM_LOCAL_AGENT_MODELS` are derived
from it. [`ollama.personal.sh`](ollama.personal.sh) installs the binary (native Linux only);
[`ollama-models.personal.js`](ollama-models.personal.js) pulls the tier matching `system_gpu_vram_mib`
(detected in `software/bootstrap/common-env.sh`) through the daemon's HTTP API, in the
background. This section covers only how the discoverers pick a host.

The 24 GB+ tier pulls these plain model tags:

```bash
ollama pull glm-4.7-flash          # 30B-A3B, default Q4_K_M, ~19 GB
ollama pull qwen2.5-coder:32b      # 32.8B, default Q4_K_M, ~20 GB
ollama pull qwen2.5-coder:3b-base  # 3.09B, default Q4_K_M, ~1.9 GB
ollama pull gemma4:26b             # 25.2B-A3.8B, default Q4_K_M, ~19 GB
```

Ollama selects the registry's default quantization when no quantization suffix is
specified; current defaults above are Q4_K_M. Sizes are approximate download sizes and
can change with upstream tags. The three large models exceed 32 GB together, so Ollama
loads them by workload rather than keeping them all resident at once.

### Host priority

Two different discoverers, two different priorities — by design.

| Discoverer                  | Used by                                                                               | Host priority           | Rationale                                                                                                                                                                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getOllamaProviderInputs()` | opencode providers, Zed agent panel, VS Code Copilot Chat (`chatLanguageModels.json`) | **remotes → 127.0.0.1** | Agent / chat traffic is user-initiated and infrequent. Prefer the beefier remote box so the big models actually get to serve. VS Code registers EVERY reachable host (not just the first); opencode and Zed do the same for their provider panels. |
| `getAutocompleteProvider()` | Zed `edit_predictions`                                                                | **127.0.0.1 → remotes** | Inline autocomplete fires on every keystroke. Localhost (~sub-ms) beats LAN (~5-20ms+) and dodges network round-trips on the typing hot path.                                                                                                      |

When a host doesn't have a matching model, the discoverer falls through to the next
host. When no host has any matching model, the caller omits the relevant config block
entirely so the editor keeps whatever its own base config declares, instead of
hammering a dead endpoint on every keystroke. For Zed that means
`zed-config.jsonc`'s `edit_predictions.disabled_globs: ["**/*"]` survives and inline
predictions stay fully off — deliberately not Zed's cloud Zeta.

Hosts come from [`ip-address.config`](../../../metadata/ip-address.config) by tag, never by machine name. Every host tagged `OLLAMA_REMOTE` or `LM_STUDIO_REMOTE` is a server. The host tagged `OLLAMA_DEFAULT_SERVER` or `LM_STUDIO_DEFAULT_SERVER` leads, else the first matching remote. `getOllamaHosts()` and `getLmStudioHosts()` in [`software/index.js`](../../../index.js) append `127.0.0.1`. `getReachableOllamaHosts()` and `getReachableLmStudioHosts()` in [`llm-common.js`](llm-common.js) keep only hosts whose `/v1/models` lists at least one chat model. An unreachable or empty host, remote or local, is never registered. `run.sh` bakes the same Ollama pick into `OLLAMA_DEFAULT_SERVER_IP`. Example line:

```
192.168.1.45: my-desktop | WINDOWS_REMOTE | OLLAMA_REMOTE | OLLAMA_DEFAULT_SERVER | LM_STUDIO_REMOTE | LM_STUDIO_DEFAULT_SERVER
```

VS Code Copilot Chat reads `~/Library/Application Support/Code/User/chatLanguageModels.json`
on macOS (Linux equivalent: `~/.config/Code/User/chatLanguageModels.json`). The file's
schema is observed from VS Code's runtime — Microsoft has not published a stable spec.
See [`vs-code.js` `_buildChatLanguageModels`](../vs-code.js) JSDoc for the full caveat
and the merge rules: we own all `vendor: "ollama"` rows and managed LM Studio rows,
and re-derive them from discovery on every run. Entries from other vendors
(Anthropic, Azure, etc., added via the Manage Models... UI) pass through untouched.

### Adding a new model

1. Confirm the tag is upstream (200 = exists):
   `curl -s -o /dev/null -w '%{http_code}' -H 'Accept: application/vnd.docker.distribution.manifest.v2+json' https://registry.ollama.ai/v2/library/<name>/manifests/<tag>`.
2. Put it in the right tier of [`llm-models.jsonc`](llm-models.jsonc),
   replacing that tier's model for the same role. Autocomplete models must be `-base`
   (FIM tokens exist only in base checkpoints).
3. `./run --files=ollama-models.personal.js` to pull it, then
   `./run --files=opencode/setup.js` (or `--files=zed.js`) to redeploy the config.

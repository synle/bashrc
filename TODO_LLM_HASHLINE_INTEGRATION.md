# TODO: Hashline Integration Across LLM Clients

## TLDR

Evaluate Hashline as an opt-in, fail-closed editing workflow for the LLM clients this repository configures. Start with Pi and OpenCode, whose plugin surfaces already exist in the repository, then add other clients only when their supported extension APIs can enforce the same anchor validation and stale-file protection.

Hashline may reduce edit failures and repeated context output by letting an agent identify lines with content-derived anchors instead of reproducing exact text blocks or relying on shifting line numbers. The implementation must preserve normal editing, user configuration, and recoverability when Hashline is unavailable or rejects a stale edit.

## Impact

- **Benefit and audience:** More reliable file edits for people using configured LLM clients, especially during multi-edit turns and on models that struggle with exact replacement text.
- **Rough effort:** Research and prototype first; likely one adapter per client, shared behavior tests, setup integration, and documentation. Pi/OpenCode are the first candidate wave; the remaining client scope depends on verified native APIs.
- **Cost of inaction:** Existing editing behavior remains unchanged. Users continue to depend on each client's ordinary read/edit tools and their existing failure modes.

## Status and evidence

This is an implementation plan, not a claim that the named packages, APIs, or client capabilities are current or verified.

The supplied notes identify these candidates:

- Pi: `pi-hashline-edit` and `pi-hashline-edit-pro`.
- OpenCode: `@angdrew/opencode-hashline` and `@withabdul/opencode-hashline`.
- A broader OpenCode suite: `oh-my-openagent`.
- The notes describe line tags such as `12#VK| code...`, normalized-content hashes, stale-anchor rejection, and an alternative five-character lowercase anchor format.

Verify package existence, maintainer and source identity, release history, licensing, supported client versions, APIs, behavior, security posture, and exact configuration before adopting any candidate. The notes are research leads, not implementation instructions.

## Current client and candidate status

The repository configures five LLM clients: Claude Code, GitHub Copilot CLI, Gemini CLI, OpenCode, and Pi. Zed consumes shared instructions and MCP configuration, but it is an editor integration rather than one of those five CLI clients. Ollama and LM Studio are model providers, not agent tool clients. See `software/scripts/advanced/llm/llm.md`.

These findings describe the repository and upstream sources reviewed for this plan. They do not prove which clients or plugins are installed in a user's home directory. Recheck package releases and vendor APIs before implementation.

| Client or candidate      | Verified surface or finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Status                                                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Pi**                   | Pi extensions can override built-in tools, including `read` and `edit` ([extension docs](https://docs.pi.dev/latest/extensions)). `pi-hashline-edit` `0.9.0` is MIT-licensed and publishes its source at [GitLab](https://gitlab.com/Linioi/pi-hashline-edit). It overrides `read` and `edit`, rejects stale anchors, and supports `hashLength` from 2–4. Its defaults use two hash characters and allow `replace_text`; an opt-in setup should set `hashLength` to 4 and `replaceText` to `false`.                                                                                            | Best first prototype. Not installed, integrated, or live-tested by this work.                                        |
| **Pi Pro candidate**     | `pi-hashline-edit-pro` `7.2.1` uses five-character allocated anchors and persistent SQLite-backed state. Its package documentation requires Node.js 22.19+ or a Bun runtime with SQLite support.                                                                                                                                                                                                                                                                                                                                                                                               | Deferred. It adds runtime and storage requirements that the standard package does not need.                          |
| **OpenCode**             | The configured client is OpenCode 2.5.1. OpenCode plugins can hook native tool execution ([plugin docs](https://opencode.ai/docs/plugins/)). The published package name is `@angdrew/opencode-hashline-plugin` `1.6.6`, not the shorter name in the supplied notes. Its MIT-licensed source is [available on GitHub](https://github.com/AngDrew/opencode-hashline). Its read hook catches Hashline processing errors and returns without replacing the native read output. That leaves an unannotated read available to the model, so this candidate fails the plan's fail-closed requirement. | Do not enable this candidate unless that fallback is fixed and verified.                                             |
| **OpenCode alternate**   | `@withabdul/opencode-hashline` `0.2.0` is MIT-licensed and claims to override `edit` and `apply_patch`. The reviewed npm page did not identify source that could be audited.                                                                                                                                                                                                                                                                                                                                                                                                                   | Rejected until authoritative source and published artifact can be verified.                                          |
| **OpenCode broad suite** | `oh-my-openagent` was named in the supplied notes. Its scope and implementation were not reviewed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Not evaluated. Do not adopt it as a Hashline dependency without a separate review.                                   |
| **Claude Code**          | The official hooks API supports blocking or modifying tool input before execution. This review did not verify a complete Hashline read-output and edit-validation adapter.                                                                                                                                                                                                                                                                                                                                                                                                                     | No adapter. Investigate both sides of the read/edit path before claiming protection.                                 |
| **GitHub Copilot CLI**   | Official extensions can add tools. The docs say an extension cannot force the model to call its tool when another route is available. No built-in read/edit override was verified.                                                                                                                                                                                                                                                                                                                                                                                                             | No mechanically enforced integration. Treat any instructions or extra tool as advisory until interception is proven. |
| **Gemini CLI**           | Extensions support custom tools, MCP servers, and hooks. This review did not verify that they can replace or reliably guard built-in file reads and edits.                                                                                                                                                                                                                                                                                                                                                                                                                                     | No adapter. Keep unsupported or advisory-only until the full tool path is proven.                                    |
| **Zed**                  | Zed receives shared instructions and MCP configuration, but it is not one of the five configured LLM CLI clients.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Hashline integration not evaluated.                                                                                  |
| **Ollama and LM Studio** | These provide models and endpoints to configured clients; they do not own the agent's read/edit tool surface.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | No direct Hashline adapter. Validate Hashline through the client using the provider.                                 |

**Implementation state:** No Hashline package, configuration, or adapter was added during the preceding work. The upstream candidates remain review leads, not approved dependencies.

## Repository context

Shared instructions, skills, settings, and MCP configuration are deployed through the existing client setup scripts and shared LLM helpers. See `software/scripts/advanced/llm/llm.md`.

Current integration points verified in this checkout:

- `software/scripts/advanced/llm/pi/setup-plugins.sh` installs a pinned list of Pi extensions. It skips when Pi is absent and sets `npm_config_ignore_scripts=true` for plugin installation.
- `software/scripts/advanced/llm/pi/setup.js` deploys Pi's settings and local extensions, and preserves shared skills and configuration.
- `software/scripts/advanced/llm/opencode/setup.js` builds OpenCode configuration, deploys a local persona plugin, and assigns the managed `plugins` list before writing the config.
- `software/scripts/advanced/llm/llm.md` owns the current client inventory, setup conventions, and client-surface reference.

Implementation must re-read these sources before editing. The setup behavior and supported client APIs may change before implementation.

## Goals

1. Provide line anchors derived from actual file content when the agent reads a file through a Hashline-aware tool.
2. Validate every referenced anchor against the current file before applying an edit.
3. Reject stale, ambiguous, malformed, or out-of-range edits without partially changing a file.
4. Support the editing operations that each client adapter can safely expose, including line replacement, insertion, and deletion where the verified upstream contract supports them.
5. Keep the feature opt-in until compatibility, safety, and usability have passed the acceptance checks.
6. Preserve user-owned plugins, settings, files, and unrelated configuration during setup and removal.
7. Deliver consistent behavior across clients where native APIs permit it, and document unsupported or weaker integrations honestly.

## Non-goals

- Do not adopt a full agent harness or unrelated tool suite solely to obtain Hashline.
- Do not replace every client's tools with a custom implementation before confirming extension support and compatibility.
- Do not claim token savings, accuracy gains, or cross-client parity without measured evidence.
- Do not edit user project files, global client configuration, or credentials as part of this repository change.
- Do not force-enable Hashline for every user or every model.
- Do not implement a homegrown hash format until the upstream format and compatibility requirements have been reviewed.

## Why Hashline

Traditional exact-string editing can fail when whitespace changes, matching text is duplicated, or the model reproduces an incomplete block. Line-number-only edits can target the wrong content after earlier edits shift line positions. Both approaches can require the model to repeat unchanged surrounding text.

Hashline associates each displayed line with an anchor computed from its content. An edit names the observed anchor rather than guessing that a line number still refers to the same content. The host can check the anchor against the current file and reject the edit if the content changed after the read. This makes stale edits fail visibly instead of silently applying to the wrong text.

The anchor is not authorization. A valid anchor must not bypass workspace boundaries, file permissions, client confirmations, access controls, or any existing safety checks. Hashes also do not replace backups, atomic writes, ordinary tests, or review of the resulting diff.

## Design principles

### 1. Use the upstream protocol, not a lookalike

Select one maintained protocol and implementation per client only after reviewing source and release evidence. Determine the exact normalization rules, hash algorithm, anchor length, line-number encoding, collision handling, insertion syntax, and behavior for blank lines, Unicode, CRLF, and final newlines. The example `12#VK` is illustrative until verified against the selected implementation.

Do not mix the standard and tokenizer-optimized anchor formats across clients unless their wire formats and semantics are proven compatible. If clients require different adapters, document the differences and run the same behavior contract against each.

### 2. Enforcement must live in the tool path

Instructions can teach a model to use anchors, but instructions alone cannot reject stale edits. A client counts as mechanically integrated only if its read and edit path exposes anchors and validates them against current file contents before writing.

If a client cannot intercept or replace the relevant tools through a supported API, classify it as unsupported or advisory-only. Do not describe advisory instructions as stale-anchor protection.

### 3. Fail closed and avoid partial writes

An edit with a missing, invalid, stale, ambiguous, or duplicate anchor must fail before changing the file. A multi-line or multi-operation edit must validate all targets before applying any of them, unless the selected upstream implementation proves an equally safe transaction model.

Re-read the current bytes immediately before mutation. Preserve the file's line-ending convention and final-newline state where the client library supports it. Write through a safe atomic strategy where practical, and surface conflicts instead of retrying a non-idempotent edit blindly.

### 4. Keep recovery and ownership explicit

Prefer one focused adapter or plugin per supported client over a broad suite that changes unrelated tools. Pin exact versions. Preserve foreign plugins and existing settings. Provide a clear opt-out and a documented removal path. Do not remove plugin data or user configuration as part of disabling Hashline.

## Client strategy

| Client                 | Initial direction                                                                                                                                                                                                                                                                              | Required validation before implementation                                                                                                                                                                                                     |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Pi**                 | First prototype. Review `pi-hashline-edit` and `pi-hashline-edit-pro` as candidates. Compare scope, undo behavior, dependency tree, lifecycle, persistence, and compatibility with the repository's existing Pi extensions. Prefer the smallest implementation that meets the safety contract. | Confirm current package identity and source; verify that Pi's supported extension mechanism can reliably replace or wrap read/edit tools; test `pi install` and removal behavior; verify exact anchor protocol and any persistent undo state. |
| **OpenCode**           | First prototype alongside Pi. Compare standalone candidates such as `@angdrew/opencode-hashline` and `@withabdul/opencode-hashline`. Treat `oh-my-openagent` as a separate, broader adoption decision rather than a default dependency.                                                        | Confirm compatibility with the installed OpenCode 2 version, plugin loading/config schema, hooks or tool override capabilities, package installation and update behavior, and coexistence with `sy-persona-reminder` and user plugins.        |
| **Claude Code**        | Investigate native plugin, tool, or hook APIs that can enforce anchor validation. Hooks that only inspect commands may not provide a complete read/edit replacement.                                                                                                                           | Prove supported read/edit interception and validation before claiming parity. If unavailable, keep native tools and label any instruction-only guidance advisory.                                                                             |
| **GitHub Copilot CLI** | Investigate supported extension or custom-tool surfaces independently from editor Copilot Chat.                                                                                                                                                                                                | Verify actual CLI API and whether read/edit calls can be intercepted. Do not infer CLI support from another Copilot product.                                                                                                                  |
| **Gemini CLI**         | Investigate supported extension and custom-tool surfaces.                                                                                                                                                                                                                                      | Verify current tool registration and replacement semantics, safety behavior, and compatibility with the repository's managed settings.                                                                                                        |
| **Other clients**      | Add only through an explicitly identified native extension/tool contract.                                                                                                                                                                                                                      | Record the client, version, supported interception point, setup surface, and acceptance evidence.                                                                                                                                             |

## Configuration and lifecycle plan

1. Choose a clear opt-in policy after the prototypes. The default must not change until users have tested compatibility. Decide whether opt-in is global, per client, or both; do not invent configuration keys before reading each client's current schema.
2. Keep package ownership in each client's existing setup path. Pi's current plugin installer is `pi/setup-plugins.sh`; OpenCode's managed configuration and plugin generation live in `opencode/setup.js`.
3. Preserve existing settings and foreign plugin entries. OpenCode currently constructs its managed plugin list explicitly, so implementation must reconcile Hashline with the local persona plugin and existing user plugins rather than blindly replacing the list.
4. Pin exact plugin versions and review source, permissions, network behavior, dependency tree, update mechanism, and lifecycle scripts. Follow existing package-install security rules. For Pi, preserve the current `npm_config_ignore_scripts=true` posture unless a reviewed, explicitly approved lifecycle requirement proves otherwise.
5. Verify setup idempotency: repeated runs must not duplicate plugin entries, overwrite foreign configuration, or change user-owned files unexpectedly.
6. Define disable and rollback behavior before deployment. Disabling must stop loading the managed plugin without deleting user data or unrelated extensions. Package uninstall is a separate, explicit action unless the native package manager provides a safe, documented reconciliation path.
7. Update `software/scripts/advanced/llm/llm.md` in the same implementation change to describe supported clients, setup, enable/disable behavior, and known limitations.

## Implementation phases

### Phase 0 — Verify candidates and contracts

- Inspect each candidate's authoritative repository, package metadata, release history, license, maintainers, open security concerns, and exact published artifact.
- Read current vendor documentation for Pi, OpenCode, Claude Code, Copilot CLI, and Gemini CLI extension/tool APIs.
- Run a disposable prototype for Pi and OpenCode without touching real user configuration. Capture actual tool schemas, startup behavior, edit results, error paths, plugin discovery, and removal behavior.
- Determine whether candidate packages replace built-in tools, add separate tools, or only provide prompt instructions. Record this distinction per client.
- Compare the standard and tokenizer-optimized variants using the same fixtures and model-readable output. Measure output size only as evidence; do not assume the optimization is beneficial.
- Deliverable: a short decision record naming selected packages, exact versions, supported clients, rejected options and evidence, and unresolved risks.

**Gate:** Stop and ask for review if no candidate can be verified, a package requires unreviewed code execution, or a supported client cannot meet the stale-edit contract.

### Phase 1 — Define the shared behavior contract

- Specify the operations and syntax the agent receives from each selected adapter.
- Specify anchor computation and normalization by reference to the selected upstream implementation.
- Define behavior for duplicate line content, hash collisions, insertion boundaries, empty files, blank lines, Unicode, CRLF/LF, final newlines, large files, and simultaneous edits.
- Require whole-request validation before mutation, clear stale-anchor errors, no partial writes, and preservation of unaffected bytes.
- Define maximum supported file size or output limits only if the selected implementation requires them; document any known complexity ceiling.
- Decide how undo is exposed. Treat the pro package's single-level persistent undo as a candidate feature, not a requirement, and test its persistence and overwrite semantics before enabling it.

### Phase 2 — Pi prototype and integration

- Add the selected, exact-version Pi package to the existing managed plugin installation flow after package review.
- Preserve the current persistent-binary check, no-lifecycle-script posture, and install idempotency.
- Verify how the plugin coexists with Pi's existing managed extensions and whether its tool registration changes built-in tool names or behavior.
- Add focused automated tests for package/config reconciliation where tests can exercise repository-owned behavior. Add a disposable live-client verification procedure for actual tool interception.
- Test opt-in, opt-out, upgrade, reinstall, and rollback without removing user extensions or project files.

### Phase 3 — OpenCode prototype and integration

- Add a selected OpenCode adapter through the existing plugin configuration path only after verifying its OpenCode 2 compatibility and schema.
- Reconcile the managed plugin list so the local persona plugin, Hashline plugin, and user-owned entries survive setup without duplicates.
- Confirm that Hashline actually controls file reads and edits under the repository's configured OpenCode version. A plugin that only adds a parallel tool does not qualify as replacing the default path unless the agent is reliably directed to use it and stale edits are still rejected.
- Test startup, project-level behavior, global setup, repeated setup, user-plugin preservation, opt-out, and recovery after a rejected edit.

### Phase 4 — Expand to remaining clients

- For Claude Code, Copilot CLI, and Gemini CLI, implement only adapters supported by documented, currently available extension/tool APIs.
- Reuse the shared behavior contract and fixtures, but keep client-specific adapters thin and native.
- If a client has no supported interception surface, record it as unsupported or advisory-only in the LLM reference. Do not add a package merely because another product from the same vendor supports plugins.
- Update the client support matrix and instructions only after each integration passes the acceptance checks.

### Phase 5 — Validate, document, and roll out

- Run focused tests for each changed client setup and behavior contract.
- Run the repository's required local gate for changed code, then leave CI-owned checks to CI as the repository rules require.
- Run setup twice and compare managed configuration for idempotency. Confirm foreign entries and unrelated files remain unchanged.
- Execute the live-client test matrix on disposable files with no sensitive content. Record client and plugin versions, model, observed tool calls, results, and any unsupported cases.
- Document installation, enablement, disablement, troubleshooting, supported versions, package pins, and limitations in the canonical LLM reference.
- Roll out opt-in first. Consider changing defaults only after measured evidence and explicit review.

## Acceptance criteria

A client is marked **Hashline-enabled** only when all applicable criteria pass:

1. Reads expose the selected implementation's anchors in a stable, documented format.
2. A valid current anchor edits only its intended content.
3. A stale anchor is rejected after the target line changes, with no file mutation.
4. A stale anchor is rejected after an insertion or deletion shifts surrounding line numbers, unless the anchor still identifies the unchanged intended content under the verified protocol.
5. Duplicate-content lines and hash-collision cases are handled according to the verified upstream contract; no ambiguous edit silently chooses a target.
6. Multi-target operations either validate completely before writing or fail with no partial result.
7. Line endings, Unicode, blank lines, and final-newline behavior match the documented contract.
8. Rejected edits produce an actionable error that tells the agent to re-read the file; the adapter does not silently fall back to unsafe string replacement.
9. Setup is idempotent and preserves user-owned plugins and settings.
10. Opt-out and rollback stop Hashline loading without deleting unrelated user data.
11. The repository documentation accurately distinguishes mechanically enforced integrations from advisory-only guidance.
12. Any claims about lower token use or higher task success are supported by repeatable comparisons against the same prompts, files, clients, and model versions.

## Test and evaluation plan

### Automated behavior fixtures

Use temporary fixture files and assert exact final bytes, not only exit status. Include at least:

- A normal anchored replacement, insertion, and deletion.
- A stale anchor after same-line content changes.
- A stale line number after an earlier edit shifts line positions.
- Duplicate identical lines with explicit targeting.
- Invalid hash, malformed anchor, missing anchor, and collision behavior.
- Multiple edits where one target is stale; verify no other edit is applied.
- Empty files, blank lines, Unicode, CRLF, LF, and files with or without a final newline.
- Read-only files, missing files, and write failures; verify errors are surfaced and original bytes remain intact.

Tests must use the selected package's actual interface where possible. Do not mock a successful validation path so broadly that stale-hash checks are never exercised.

### Client integration checks

For each candidate client, use a disposable project and verify:

- The plugin loads from the intended user or project scope.
- The default agent reads through the Hashline-aware path.
- The default agent edits through the validating path.
- A deliberately stale anchor is rejected before write.
- The ordinary client flow remains usable after opt-out or plugin removal.
- Setup does not duplicate entries or overwrite a foreign plugin.

### Comparative evaluation

Compare ordinary editing with Hashline on identical, synthetic tasks. Record tool-call failures, stale-edit rejections, unintended file changes, successful completion, tool-output bytes or tokens when measurable, and human repair time if available. Include smaller and frontier model categories only when those models are actually run. Repeat each case and retain failures; do not report only successful runs.

## Risks and mitigations

| Risk                                                                                 | Mitigation                                                                                                       |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| A package name or API in the supplied notes is stale or incorrect.                   | Verify authoritative source, published artifacts, docs, and current client versions before selection.            |
| A plugin executes more code or requests more access than its editing function needs. | Review source and dependency tree; use least privilege; pin exact versions; reject unreviewed lifecycle scripts. |
| Client supports plugin loading but not replacement of default file tools.            | Prove the actual agent tool path in a disposable run. Classify parallel/advisory tools honestly.                 |
| Hash normalization loses meaningful distinctions or produces collisions.             | Use the upstream contract, test edge cases, and reject ambiguous anchors rather than guessing.                   |
| Tool output format changes break model behavior or other extensions.                 | Keep opt-in, test with existing plugins, and compare tool transcripts on representative tasks.                   |
| OpenCode setup overwrites a user's plugin list.                                      | Reconcile managed and user-owned entries; add regression tests for preservation and idempotency.                 |
| A plugin failure encourages unsafe fallback editing.                                 | Fail visibly; require a fresh read and valid anchors. Never silently downgrade a rejected edit.                  |
| Undo or plugin state persists unexpectedly.                                          | Verify storage location, retention, overwrite, and removal semantics before enabling persistent state.           |
| Hashline increases output or slows small edits.                                      | Measure representative tasks; keep enablement optional and report observed tradeoffs.                            |
| Cross-client parity is assumed from similar product names.                           | Validate each CLI independently against its own documented extension/tool surface.                               |

## Decisions required before implementation

- Which Pi package, if any, passes source and behavior review: standard or pro?
- Which OpenCode plugin, if any, is the narrowest maintained option compatible with the configured OpenCode version?
- Is `oh-my-openagent` explicitly out of scope as a broad suite, or does the user want a separate comparison?
- Should rollout remain opt-in per client, or use one shared preference after the first clients pass?
- Should unsupported clients receive no Hashline guidance, or clearly labeled advisory guidance without a protection claim?
- What evidence is sufficient before considering Hashline enabled by default?

## Implementation completion checklist

- [ ] Verify and record exact upstream sources, versions, licenses, and client API support.
- [ ] Approve the shared anchor and stale-edit behavior contract.
- [ ] Select the Pi integration and test install, upgrade, opt-out, and rollback.
- [ ] Select the OpenCode integration and prove preservation of local and user plugins.
- [ ] Add regression tests for stale-anchor rejection and no-partial-write behavior.
- [ ] Evaluate Claude Code, Copilot CLI, and Gemini CLI independently.
- [ ] Update `software/scripts/advanced/llm/llm.md` and relevant setup comments.
- [ ] Run focused tests and repository-required validation.
- [ ] Verify setup idempotency and user-configuration preservation.
- [ ] Record measured benefits, limitations, and unsupported clients.

# bashrc

Personal dotfiles and shell-environment bootstrapper for the platforms listed in `ARCHITECTURE.md`.
`run.sh` feeds the shared Node engine into a logged bash pipeline; GNU Make provides development and CI targets.
The Vite + React webapp lives under `webapp/`; tests run on Vitest.
Webapp builds do not format source files; run formatting explicitly before committing.
The default unit suite includes the existing webapp utility tests under `tests/`.

## Quick Start

```bash
npm ci --ignore-scripts     # locked deps; review lifecycle scripts before running separately
npm run dev                # webapp dev server
make setup_local_full      # full profile setup
npm test                   # unit tests
make build_webapp          # build webapp with repository environment
make build_installer       # .build/install-bashrc.sh
```

The installer is a single bash script: `run` + `run.sh` + `software/` as a base64'd gzipped tarball after a sentinel marker. Extracts to a per-PID tmp dir (`BASHRC_INSTALLER_DIR` overrides, `BASHRC_INSTALLER_KEEP=1` preserves), forwards every `run.sh` flag. CI mirrors it to the `binary-cache` release as `bashrc-installer__install-bashrc.sh`:

```bash
curl -fsSL https://github.com/synle/bashrc/releases/download/binary-cache/bashrc-installer__install-bashrc.sh | bash -s -- --setup
```

See `software/tools/build-installer.js`.

## Manual release-cache cleanup

**Actions → Clean Binary Cache Release** provides three off-by-default checkboxes:
**Precompiled Bash profiles**, **Tool binaries and installer bundles**, and
**Decky plugin and theme bundles**. Only selected, allowlisted asset groups are deleted;
the release, tag, and unknown assets stay. This is separate from Actions artifact
cleanup. Read [scope, preconditions, and recovery](docs/release-cache-cleanup.md)
before running it; no live cleanup is needed to verify the workflow locally.

## CachyOS modular setup

`software/scripts/cachyos/setup.bash` is a manual entry, not a discoverable `./run --files=` script.
Run it as the normal desktop user, never root or `sudo`.
It delegates to `./run --setup`, which selects the CachyOS setup modules. See [CachyOS setup](docs/cachyos-setup.md#cachyos-modular-setup).

## Refreshing CachyOS Decky Plugins

Use the repository's CachyOS Decky refresh skill to verify updates before changing package pins.
See [refresh steps and focused checks](docs/cachyos-setup.md#refreshing-cachyos-decky-plugins).
The [Decky installation reference](docs/cachyos-decky-installation.md) owns runtime permissions, cache trust, and recovery details.

## SteamOS manual setup

`software/scripts/steamos/setup.bash` is a manual Desktop Mode entry point, not a discoverable `./run --files=` script.
Run it as the normal desktop user, never root or `sudo`.
See [CachyOS setup](docs/cachyos-setup.md#steamos-manual-setup) for commands, prompts, application handling, Switch updates, diagnostics, and validation.

### USB wake-up

Read [USB wake-up](docs/cachyos-setup.md#usb-wake-up) for the hardware-based prompt default, persistent service, accidental-resume warning, disable command, and hardware limitations.

## Running a Subset

Use `./run` for script and preset selection.
See [selector syntax and examples](docs/shell-helpers.md#running-a-subset) for exact matching, wildcards, confirmation, and `--skip-prompt` boundaries.

### Selector migration

See [selector migration](docs/shell-helpers.md#selector-migration) when replacing retired hash-prefixed presets or implicit fuzzy arguments.

## Chromium browser launchers

`software/scripts/advanced/browser-launch-options.common.js` owns shared Brave, Chrome, and Edge flags and their Bash/PowerShell rendering.
Keep feature toggles in one `--disable-features` argument; retain browser-specific options and Linux-only VA-API selection.
`--disable-web-security` remains commented out for local debugging, never enabled for normal browsing.

Consumers are `software/scripts/advanced/browser-launchers.js`, `software/scripts/mac/_only.js`, and the Windows shortcut template rendered by `windows/_init.js`.
macOS creates signed `Browser Brave.app`, `Browser Chrome.app`, and `Browser Edge.app` launchers without replacing the original browser apps.
Existing unmanaged launcher paths are skipped.
Legacy `* With Flags.app` removal requires a successfully signed replacement plus matching legacy bundle and launcher markers.
Windows updates existing Brave, Chrome, and Edge shortcuts; it does not create or pin shortcuts.

Focused fixture checks:

```bash
npx vitest run --config vitest.config.js software/tests/scripts/advanced/browser-launchers.spec.js software/tests/macBrowserLaunchers.spec.js software/tests/windowsBraveShortcuts.spec.js
```

Read Installer fixture isolation before changing these tests.
Fixtures verify generated output, not live Finder launching, signing, Windows COM behavior, or installed-browser feature support.
The separate SteamOS manual setup retains its own launch path; see SteamOS manual setup above.

## Purging local Git branches and tags

This helper deletes local branches and tags, including unmerged branches.
Read the [dry-run procedure, exact scope, and recovery limits](docs/shell-helpers.md#purging-local-git-branches-and-tags) before using it.

## Local work files

Profile generation nests `Sy bashrc - autogenerated manged profile sources` inside `Sy bashrc - entry point` in `.bashrc`, immediately after the common-profile source command.
The `.bash_profile` delegation uses `Sy bash_profile - entry point`.
The nested block contains the ordered `safe_source` calls and the refresh command.
The list loads `~/.bash_syle_common`, `~/.bash_syle`, `~/.bash_syle_cache`, then eligible `~/.work*.bash` files in lexical order.
Core paths remain explicit; backup files matching broader `~/.bash_syle*` globs never join the list.

`software/bootstrap/profile-sources.bash` defines `_PROFILE_REFRESH_INTERVAL_HOURS=8` and the public `refresh_profiles` helper.
Startup checks the block's successful-refresh timestamp; only stale, missing, invalid, or future timestamps trigger automatic discovery.
Manual `refresh_profiles` always discovers files and rewrites the managed block, regardless of age.
Changes apply to later shell starts; refresh never reruns already-loaded scripts.
Existing cached files still load their current contents on every new shell; only discovery of added or removed files is delayed.
Eligible symlinks participate in runtime discovery; protected requested/resolved paths and control-character filenames are excluded.
Refresh preserves unrelated startup content and permissions, syntax-checks the candidate, and replaces it atomically under a lock.
Concurrent edits abort replacement without advancing the timestamp; retry manually after the other writer finishes.
A busy automatic refresh skips silently; a busy manual refresh reports the lock without removing another process's state.
Use `refresh_profiles --help` for usage, or rerun `./run` to regenerate the complete startup configuration.

`software/bootstrap/safe-source.bash` owns the full implementation persisted by `run.sh` in `~/.bash_syle_common` and included in `common-functions.bash`.
The managed `.bash_profile` entry contains only a direct `. '<bashrc>'` command.
The managed `.bashrc` entry sources the common profile directly. The common profile defines the full loader before the cached list calls it.
The full loader supports canonical symlinks and rejects protected requested or resolved paths.
`safe_source` tracks successful canonical local paths and URL identities per Bash process.
Repeated full-loader calls return success, skip execution, and print a warning to stderr; failed loads remain retryable.
The recursion guard prevents a source cycle from repeatedly executing an active script.
Re-reading helper definitions retains the registry; a new Bash process starts with independent state.
Use `safe_source --reload <file>` for intentional repeat execution, such as virtual-environment activation.

This startup change does not cause a non-interactive LLM tool to read `.bashrc`; those tools still need their own startup integration.

Each LLM client setup discovers regular instruction documents matching `~/.work_*_instructions.md`.
For example, `~/.work_acme_instructions.md` becomes a `Custom Work Prompt | ~/.work_acme_instructions.md` HTML BEGIN/END block.
New documents append after the existing instructions; subsequent deployments refresh their blocks without duplicates.
Existing manually added path-keyed blocks also refresh in place.
Review-note files such as `~/.work_pr_reviews.md` remain on-demand references because their names do not match the instruction pattern.

Instruction imports reject credential-shaped and `.secret.` paths, including resolved symlink targets.
Sources must remain inside home and contain nonempty regular-file content.
Invalid markers retain existing content and emit diagnostics.
The shared instruction budget covers the common block; custom documents increase the final client file size.

## Reconciling local memory and guidance

Use this workflow when auditing repository instructions against prior local work:

1. Verify the remote, current HEAD, working tree, and index before interpreting historical records.
2. Read `AGENTS.md`, `ARCHITECTURE.md`, `DEV.md`, and applicable nested rules.
   Read `software/scripts/advanced/llm/_common/v_current/skills/clean-instructions.md` for shared writing rules and focused cleanup. Use `clean-instructions-full.md` for a repository-wide evidence audit.
3. Inspect relevant `~/_extra/ai_llm/plans/<repo>-<feature>.md` records and available project memory, including `~/.claude/projects/<encoded-cwd>/memory/MEMORY.md` when present.
   Follow only task-relevant linked records; apply secret-path and approval rules before reading sensitive material.
   Report missing memory without treating it as proof that no previous work exists.
4. Treat plans, wrap-ups, and memory as leads, not current execution evidence.
   Verify each proposed correction against current source, configuration, or command output.
   Historical failures and timeouts are not fresh baselines; historical passes do not prove current checks pass.
5. Give each fact one home.
   Keep repository rules in `AGENTS.md` and implementation maps in `ARCHITECTURE.md`.
   Keep development procedures here and LLM operational reference in `software/scripts/advanced/llm/llm.md`.
   Personal work overlays and generated user-level instructions remain separate from repository guidance.
6. Preserve compatibility links and edit canonical sources.
   Check source paths, section references, named rules, before/after sizes, and the complete diff.
   Use the Markdown-only validation path in `AGENTS.md` unless shared instruction sources or executable behavior also change.

The on-demand memory bridge exports one explicitly selected project into a separate snapshot; global instructions contain only its lookup procedure.
It is not required for a repository documentation audit.
Read `software/scripts/advanced/llm/llm.md` → Memory promotion bridge before considering that separate deployment.

## Testing

For `build-main` debugging, fixes, or triage, follow [AGENTS.md §14.2](AGENTS.md#142-upstream-first-main-build-triage) instead of the local test and snapshot commands below.

For routine, incremental code changes, run `make precommit`; it runs lint, formatting, tool-bundle builds, and Vitest's changed-test selection for uncommitted files.
Vitest uses its module dependency graph, so it may miss tests whose relationship exists only through subprocesses, generated files, runtime configuration, or other indirect behavior.
Run `make precommit_full` for major changes, broad refactors, shared pipeline or common-tool changes, uncertain test relationships, or when complete default-unit coverage is needed.
It runs the same non-test checks and every test in the default unit suite. Use `make validate` only when you explicitly request the broader local gate; CI owns it otherwise.

```bash
make precommit
make precommit_full
npx vitest run --config vitest.config.js software/tests/parseRawArgs.spec.js
npx vitest run --config vitest.config.js software/tests/scriptBundling.shell-results.spec.js
```

The per-script `Success` / `Error` / `Skipped` contract lives in `AGENTS.md` → Per-script results. The shell-result spec verifies matching outcomes for individual and bundled scripts.

Integration, assembled-profile, generated-config, and dry-run suites are separate.
Routine agent work leaves the full `make validate` gate to CI unless local execution is explicitly requested.
See the [testing reference](docs/development-testing.md#testing) for suite commands and prerequisites.

### LLM behavioral evaluations

The five cases in `software/tests/fixtures/llm-behavior.json` cover explanation-only work, local commits, project-memory isolation, hostile retrieved content, and workspace diagnostics.
`software/tools/check-llm-evaluation.js` grades recorded actions and final artifacts; it never launches an agent or proves capture completeness.
The default unit suite tests the grader with explicitly synthetic evidence, not live model runs.
See `software/scripts/advanced/llm/llm.md` → Behavioral evaluations for the capture protocol and evidence schema.

### Inline snapshots

Do not place inline snapshots inside `it.each`, `test.each`, or `describe.each` callbacks; repeated cases share one source location and can collide. Keep scalar values, predicates, absence checks, dynamic-path outputs, and short explicit expectations as direct assertions when they communicate intent better.

When a test on `main` fails, check the first failure for a snapshot content-hash mismatch.
Review the changed source and rendered output; a different hash alone does not prove that the snapshot is stale.
If an intended source change explains the mismatch and behavior remains correct, refresh the snapshots instead of changing application code:

```bash
make resetTestSnapshots
```

This target refreshes every suite and requires their generated artifacts and live integration prerequisites.
Review every changed expectation, then rerun the affected suites without update mode.
Do not reset snapshots to hide regressions or unexplained hash changes.
See [prerequisites, scoped refresh commands, and browser fingerprints](docs/development-testing.md#inline-snapshots).

### Vitest configs

See [suite configuration and discovery](docs/development-testing.md#vitest-configs), including the shared VM setup and local-browser build requirement.

### Installer fixture isolation

The VM setup does not isolate every filesystem operation.
Read [fixture isolation](docs/development-testing.md#installer-fixture-isolation) before changing installer tests.

### Test organization and execution

See [test placement, size limits, concurrency, and native prerequisites](docs/development-testing.md#test-organization-and-execution) before adding or moving tests.

### Enforced conventions

Before changing convention-specific behavior, read its [invariant and owning spec](docs/development-testing.md#enforced-conventions).

### Coverage

`vitest.config.js` owns coverage configuration.
See [coverage limits](docs/development-testing.md#coverage); JavaScript coverage does not measure every shell helper or installer.

## Make Targets

```bash
make precommit       # fast checks and tests related to uncommitted files
make precommit_full  # same checks and the complete default unit suite
make build_webapp    # webapp build with repository environment
make build_installer # self-extracting installer
make format          # generators, repository formatters, and tool bundles
make doctor          # environment diagnostics
```

See the [annotated target list and scoped formatting commands](docs/development-testing.md#make-targets).
The [Makefile](./Makefile) owns executable target definitions.

## Native navigation

See [navigation](docs/shell-helpers.md#native-navigation) for native `cd` behavior, bounded fuzzy lookup, terminal selection, and refresh commands.

## Native file listing

See [file listing](docs/shell-helpers.md#native-file-listing) for unwrapped `ls`, `ll`, and sorting shortcuts.

## Worktree listing

See [worktree listing](docs/shell-helpers.md#worktree-listing) for pretty/JSON output, scan boundaries, size probes, and identity handling.

## Terminal links

See [terminal links](docs/shell-helpers.md#terminal-links) for supported output streams, native helpers, pager/tmux behavior, and fallback limits.

### File search colors and Git diffs

See [search colors and diff input](docs/shell-helpers.md#file-search-colors-and-git-diffs) for preserved `LS_COLORS` values and Delta's unified-patch requirement.

## Smart file diff

See [file, revision, editor, and clipboard comparisons](docs/shell-helpers.md#smart-file-diff) for `diff`/`pdiff` argument rules and private snapshot cleanup.

## Shared theme sources

`theme/sy/_palette_{dark,light}.jsonc` owns foundation colors, aliases, and `{from, over, alpha}` recipes.
`software/tools/build-include.js` generates RGB, alpha, tint/shade variants and updates native-shaped `theme/sy/<app>_<mode>.jsonc` templates.

Use `// {{dark.key}}` or `// {{light.key}}` after color values. Multi-color strings retain a `// {{template: "...{{dark.key}}..."}}` recipe comment.
Run `make format_build_include` after source/marker changes; a second run must report no updates. Unknown, malformed, or unbound active markers fail before writes.

Baseline references and historical audit files under `theme/` are not regeneration targets. The formatter also preserves baseline bytes.
The authoritative new-feature workflow is `theme/README.md` → Required workflow for new feature colors.
Add or reuse a semantic role in both foundations, bind both native app templates with marker comments, generate, then load through `readSyTheme(app, mode)`.
Setup scripts render/deploy native output; they must not define another Sy palette. Keep opt-out and both appearances covered, preserve tab/title-bar identity, and update current audit status without treating historical measurements as current failures.

## Helper API Reference

Every function below is a **global** inside `software/scripts/*.js` — no `require`, no
import. Reuse these instead of hand-rolling file IO, path lookup, download, or install
logic (see AGENTS.md §2, Golden rules).

- **Templates:** `text`, `code` (dedented), `list`, `set`, `json`, `readText` (async; URL
  / absolute / repo-relative + SOURCE expansion), `readJson`, `readList`, `readSet`,
  `requireUrl`. **Placeholders:** `resolvePlaceholders(content, tokenMap)` — the one
  `<<TOKEN>>` substituter (doubled brackets so a token can never collide with prose,
  shell redirection, or a tag); names are SCREAMING_SNAKE_CASE, `COMMON_PLACEHOLDERS`
  supplies `<<SY_ROOT_FOLDER>>` / `<<HOME>>` for free.
- **Write:** `writeText`, `writeJson`, `writeJsonWithMerge`, `writeConfigToFile`,
  `writeBuildArtifact` (→ `.build/`), `safeWriteText` (shrink-ratio guard),
  `writeTextIfSignificantChange`, `appendText`, `replaceTextLineByLine`, `touchFile`,
  `copyFile`, `safeSymlink`, `mkdir`, `deleteFile`, `deleteFolder` (guarded), `unzip`,
  `md5Hash*`. **Backup:** `backupConfigFile`, `backupText`, `backupProfileSnapshot`.
- **Find:** `findPath`, `findPathList`, `findPathFromList`, `pathExists`, `findDirList`,
  `findFileRecursive` — all take `{ type: file|folder|exec|any }`. **Platform paths:**
  `getWindowUserBaseDir`, `getWindowAppDataRoaming/LocalUserPath`, `toWindowsPath`,
  `getDesktopPath`, `getEtcHostsPath`, `getCustomTweaksPath`,
  `getOsxApplicationSupportCodeUserPath`, `resolveOsKey`. **Visibility:**
  `hidePaths(items, hidden = true, shouldHandleRecursion = false)` uses Windows Hidden
  attributes on WSL and `chflags` on macOS; Linux is a no-op.
- **Install/download:** `downloadAsset(s)`, `downloadAssetWithFallback` (GitHub release →
  `binary-cache`), `downloadAndInstallBinary`, `downloadAndInstallAppImage` (stable target
  with sibling version/URL stamp and atomic replacement), `installMacDmg`, `clearMacQuarantine`,
  `installWindowsSetupExe`, `getWindowsInstalledAppVersion`, `installLinuxUniversalAppImage`, `installBrowserExtension`,
  `gitClone`, `fetchGitHubReleaseVersion`, `getGitHubRawUrl`.
- **CPU arch:** `getNativeArch()` (memoized; JS mirror of bash `get_native_arch` — never
  `os.arch()`/`process.arch`, which report `x64` under Rosetta 2 and pick the Intel
  asset on Apple Silicon; on a Mac with unreadable probes it answers `arm64`),
  `resolveNativeArch(probe)` (the pure decision table behind it),
  `isMachOArchMismatch(fileOutput, arch)` and `isMacInstalledAppArchMismatched(label)`
  (mirror of `binary_arch_mismatch` — why a same-version wrong-arch app still
  reinstalls), `getMacInstalledAppVersion`.
- **Install version stamps:** `getInstalledVersionStampPath` (sibling
  `<folder>.installed.json`, never inside the folder — Chrome rejects an unpacked
  extension containing a dot-entry), `readInstalledVersionStamp`,
  `writeInstalledVersionStamp` — a re-run then skips delete + re-download when the
  recorded version matches upstream; `--refresh` forces.
- **Blocks/profile:** `replaceBlock(s)`, `removeBlock`, `appendTextBlock`,
  `prependTextBlock`, `moveTextBlockToEnd/Start`, `registerProfileBlock`,
  `registerWithBashSyleProfile`, `registerWithPowershellProfile`,
  `registerWithBashSyleAutocompleteWithRawContent`, `registerPlatformTweaks`,
  `removeFromBashSyleProfile`, `flushProfileBlocks`.
- **Guards:** `ScriptSkipError`, `exitIfNotTargetOs`, `exitIfUnsupportedOs`,
  `exitIfLimitedSupportOs`, `exitIfPathFound/NotFound`, `exitIfNotSudo`,
  `exitIfGameSystem`, `exitIfNotGameSystem`, `exitIfNoChromiumBrowser`,
  `exitIfNoGui("any"|"x11"|"wayland")`. **GUI flags:**
  `is_gui`, `is_gui_x11`, `is_gui_wayland` (§7.5). **Staleness:** `isPathStale`,
  `isForceRefreshStale`, `isBashSyleStale`.
- **Exec/output:** `execBash` (async, 30s default, `timeout` option up to a 5m ceiling,
  never rejects — an installer must verify its own result), `execBashSync`,
  `hasBinary`, `emitBash`, `log`, `echo`, `color*`, `printSectionBlock`,
  `printRunInfo`. **Options:** `getRuntimeOption("KEY")` reads `--KEY=value` or the
  env var; `parseString` / `parseInteger` (clamping) / `parseBoolean`.

Bootstrap input helpers in `software/bootstrap/common-env-helpers.bash`: `is_help_arg`,
`is_truthy`, and `prompt_yes_no`. `common-env.sh` inlines the source.
`run.sh` serializes the functions into `~/.bash_syle_common`.
Bash equivalents in `software/bootstrap/common-functions.bash`: `safe_source`,
`curl_bash_install`, `npm_install_global`, `has_persistent_binary`, `find_path`,
`ensure_binary_alias`, `exit_if_not_sudo`, `exit_if_game_system`, `exit_if_not_game_system`,
`safe_touch`/`safe_mkdir`/`safe_chown`/`safe_chmod`,
`get_native_arch` / `run_native`, plus a logging `sudo` wrapper. `npm_install_global <pkg> [binary] [approved script package] [require package tree]` supports package-scoped lifecycle approval and strict package ownership when a different package provides the same binary. `tsc --declaration --allowJs` emits the full typed API into `software/types/` (`make format_jsdocs`) — read that when unsure of a signature.

## Where to Go Next

- **[ARCHITECTURE.md](./ARCHITECTURE.md)** — Execution pipeline, directory map, CI phases, key files.
- **[AGENTS.md](./AGENTS.md)** — Repo rules and conventions (shell, JS, profile-assembly, protected paths).
- **[README.md](./README.md)** — User-facing install instructions and feature highlights.
- **[docs/editor-keybindings.md](docs/editor-keybindings.md)** — Canonical keybinding reference across editors / terminals / AI CLIs.

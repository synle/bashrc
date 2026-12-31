# AGENTS.md — synle/bashrc

Rules for coding agents working in this repo, including Pi. This file is the **canonical repository-wide rules**; `ARCHITECTURE.md` + `DEV.md` are the **map**.
Read the map before applying the rules on unfamiliar work.
Edit this file for repository-wide context; `CLAUDE.md` and `GEMINI.md` are compatibility symlinks to it.
Read `theme/AGENTS.md` before changing theme sources.

## Instruction precedence and ownership

Non-overridable system, developer, and safety requirements take precedence over every repository instruction.
For task-level conflicts, apply this order: direct user task contract, the nearest applicable nested `AGENTS.md`, the active task skill, this root `AGENTS.md`, then factual maps and source configuration.
A task skill may specialize a root default only within the user's authorized scope; it cannot grant permissions or weaken safety gates.
This file owns repository-wide rules; nested `AGENTS.md` files own narrower directory rules.
Repo-local skills own task workflows, while `software/scripts/advanced/llm/_common/v_current/` owns shared LLM client instructions and skills consumed by deployment.
Per-client instruction files may contain verified harness-specific behavior only; generated client copies remain generator-owned.

Repo is `synle/bashrc`. Resolve the remote with `git remote get-url origin` — the local
folder name is not authoritative.

---

## 1. What this repo is

A cross-platform dotfiles / machine-provisioning system. One entry point, `run.sh`,
bootstraps Node and then streams a generated bash program into `bash`:

```
run.sh  →  node software/index.js  →  stdout is bash  →  | bash
```

`software/index.js` is dual-purpose: the utility library whose functions are globals in
every script, and the bootstrap entry that resolves which scripts to run and **emits bash
on stdout**. Discoverable scripts under `software/scripts/` are `.js` files defining
`doWork()` or executable `.sh` files. Manual `.bash` scripts and profile partials are not installer entries. The product is `~/.bash_syle` (the shell profile) plus
installed tools and written config files.

OS flags set by `run.sh` (detection order matters, §8): `is_os_mac`, `is_os_chromeos`,
`is_os_mingw64`, `is_os_android_termux`, `is_os_arch_linux`, `is_os_steamos`,
`is_os_redhat`, `is_os_ubuntu`, `is_os_windows`, `is_os_wsl`.

---

## 2. Golden rules

1. **stdout is sacred.** Only `emitBash()` writes to stdout; everything else uses `log()`
   / JavaScript `echo()` (stderr). A stray `console.log` corrupts the generated bash program.
2. **Idempotent or it's broken.** Every script must be safe to run N times — use the
   block/marker helpers and the `writeText` family, never blind appends.
3. **Reuse the helper API.** Before hand-rolling file IO, path lookup, download, or
   install logic, check `software/index.js` / `common-functions.bash` (§9).
4. **Run what you changed.** Follow §14.1 for local checks; CI owns routine discoverable-script execution and idempotency checks.
   When installer execution is explicitly requested, use `./run --files="<basename>"` for discoverable `.js`/`.sh` scripts.
   Manual scripts and profile partials use their documented entry points; never invent an installer selector.
5. **JSDoc everything you touch** — every function, constant, type. Script files open
   with `/** Description. */` (`/**`, not `/** *`).
6. **Never edit generated output — edit the generator.**

---

## 3. Protected content — do not touch

- **`.build/`** — generated artifacts; a PreToolUse hook hard-blocks writes there.
  `.build/profile_bashrc_*.sh` is gitignored (per-OS CI profile, mirrored to the
  `binary-cache` release). Never commit `dist/`, `coverage/`, or `software/types/`.
- **Owner/CI-managed `software/metadata/` files** — `autocomplete-complete-spec/*`
  (e.g. `git`, `docker`), `hosts-*.config.generated`.
- **`assets/`** — owner-managed. Release backups for `display-dj`, `sqlui-native`,
  `url-porter`, `skiff-files`, `proxie` live in the `binary-cache` rolling release
  (refreshed by `software/tools/ci-download-release-binaries.sh`). `assets/binaries/` is gitignored.
  Exception: owner-approved Decky ZIPs may live under `assets/steamos/decky_loader_plugins/`.
  `software/metadata/decky-packages.json` declares an exact `decky_loader_version` and
  `decky_packages`; repository ZIP entries require `path`, `name`, `version`, `created_at`,
  and `updated_at`. The timestamps use UTC ISO-8601 and record registry and pin history.
  The runtime validates and carries them with hashes, roots, kinds, and theme IDs;
  rich HTTPS/hash pins remain supported. Never accept an unpinned arbitrary remote ZIP.
  `make build_decky_bundle` generates the release bundle; the self-extracting installer
  includes the approved ZIP folder. Reruns reapply selected files, restart
  `plugin_loader.service`, and verify it is active. Preserve unrelated plugins/settings.
  CachyOS setup and the on-demand `decky-and-css-loader` script share one runtime.
- **Reserved archive paths:** `software/scripts/advanced/llm/_common/v1/` and `v2/` are absent from this checkout. `build-include.js`, `Makefile`, `.oxfmtrc.json`, and archive fixtures still protect these names; keep those guards aligned unless the archive contract is intentionally removed.
- **Content between `# BEGIN <key>` / `# END <key>`** — regenerated by
  `make format_build_include`. Edit the file the key names.
- **`SOURCE_BEGIN` / `SOURCE_END` blocks in generated profiles** — runtime includes,
  re-fetched every run. Repo sources should only ever carry the single-line
  `# SOURCE <path>` marker.
- **Locally-modified protected files** — if any of the above show as modified in
  `git status`, leave them alone: don't edit, revert, stage, or commit.

---

## Silent-failure gotchas and invariants

- **Generated includes:** edit the source named by a `# BEGIN` marker, then run `make format_build_include`; verify the generated diff.
- **Agent aliases:** keep `CLAUDE.md` and `GEMINI.md` pointing directly to `AGENTS.md`; verify with `test -L CLAUDE.md && test "$(readlink CLAUDE.md)" = AGENTS.md && test -L GEMINI.md && test "$(readlink GEMINI.md)" = AGENTS.md && test -e GEMINI.md`.
- **LLM guidance:** edit active `_common/v_current/` sources, not generated client copies; preserve the reserved archive-path guards in §3.
- **Skill links:** each `.agents/skills/<name>/SKILL.md` has a resolving `.claude/skills/<name>/SKILL.md` compatibility link; verify with `for skill in .agents/skills/*; do name=${skill##*/}; test -e ".claude/skills/$name/SKILL.md" || exit 1; done`.
- **Instruction verification:** run `git diff --check`; for LLM source or registry changes, run `npx vitest run --config vitest.config.js software/tests/llmInstructionsMigration.spec.js software/tests/llmInstructionsSplit.budget.spec.js software/tests/llmAgentRegistry.spec.js software/tests/llmCommandRegistry.spec.js software/tests/repoAgentsSymlink.spec.js`.
- **Runtime gate:** ordinary Markdown and shared guidance do not require `make validate`; use the scoped checks in §14.1 and run `make validate` only when explicitly requested.

## CodeGraph lifecycle

`software/scripts/advanced/llm/codegraph.sh` provisions a pinned CodeGraph executable; the shared MCP registry owns client configuration, not CodeGraph's installer. `codegraph_refresh <absolute-worktree-root>` initializes or incrementally syncs one local index and emits JSON readiness separately from Git success. `worktree_create` calls it on creation/reuse while keeping stdout path-only; `--path-only` never indexes. Active shared instructions and sync/merge skills require a final refresh after stable Git operations. Indexes must remain local and untracked; failed or deferred refresh requires direct source tools. Windows-mounted Linux worktrees are deferred to avoid sharing an index with Windows; use a Linux-native checkout. The installer skips Termux because no supported build exists.

## 4. Layout

Read `ARCHITECTURE.md` → Key Directories, Important Files, and Source ownership before choosing files or changing an ownership boundary.
Read `DEV.md` → Helper API Reference before implementing installation, file, network, or profile operations.

Active shared guidance lives in `software/scripts/advanced/llm/_common/v_current/`; runtime helpers and MCP configuration remain in `_common/`.
For LLM client settings, invocation, memory bridging, or compatibility helpers, read `software/scripts/advanced/llm/llm.md`.
For a local-memory or guidance audit, follow `DEV.md` → Reconciling local memory and guidance.

---

## 5. Running things

Use `./run` from the checkout root; it is an executable symlink to `run.sh`.

```bash
./run                             # profile refresh (default)
./run --setup --force             # full setup, install everything
./run --files="git.js"            # one exact script path or basename
./run --files="a.js,b.sh"         # several
./run git.js vim-config.js        # bare args as files
./run --refresh="fzf.js,fonts.js" # run + force-refresh those scripts
./run --force-refresh             # reinstall heavy items only if stale (>2 weeks)
./run @lightweight                # bare @ → strict preset lookup
./run --preset=editors,terminal   # presets union their file lists
./run --dryrun --setup            # no writes; .sh scripts skipped entirely
./run --remove --files="fzf.js"   # call undoWork() instead of doWork()
./run --debug --verbose           # keep temp files / bash tracing (set -x)
IS_CUSTOM_THEME_DISABLED=1 ./run  # stock built-in themes instead of Sy Dark/Sy Light
```

Flags take one or two dashes. Presets: `lightweight`, `heavyweight`, `editors`,
`emulators`, `apps`, `terminal`, `prompt`, `llm`, `llm-prompts`, `browsers`.

**CLI resolution.** `--files=<x>` searches only scripts; `--preset=<x>` and `@<x>` search only presets. Names match exactly, case-insensitively; scripts accept full paths, basenames, or basenames without extensions. Exact paths take priority. Bare `<x>` searches scripts first, then presets through `_resolveBareArgPresetFallback`. Missing matches fail before selected scripts execute. Multiple matches for one keyword require confirmation before any selected script executes. The red warning names `files` or `presets` and lists every match; Enter accepts, while No, EOF, timeout, or no terminal cancels. Explicit lists do not prompt merely because they contain several keywords.
The presence flag `--skip-prompt` (also `-skip-prompt`) defaults to false and bypasses only matching-name confirmation, running every eligible match without a terminal.
Warnings, missing-name errors, OS/work-profile guards, and unrelated prompts remain unchanged.

**Selector aliases.** `--file` / `--files` and `--preset` / `--presets` accept `=value` or a separate value; single-dash long forms remain supported.
No short selector aliases are added: `-f` remains force refresh, and `-p` is not a preset selector.
Only `@<name>` is a preset marker; hash-prefixed preset shorthand is unsupported.
Use `name*` for prefix matching, `*name` for suffix matching, and `*name*` for contains matching; internal stars are unsupported.
These wildcards work with file selectors, bare arguments, `--preset`, and `@`; quote them, such as `./run '@llm*'`, against shell expansion.
Missing separate values fail before selection; existing empty equals-values remain no-ops.

**When sharing a command, offer both forms when both apply** — narrow `--files=bash-keys` and broad `--preset=terminal`.

**Output lands in** `$BASHRC_TEMP_DIR` = `<temp root>/synle/bashrc/<YYYY_MM_DD_HH_MM>/`: `run.sh` (re-runnable emitted bash), `run.log`, `run_timing.json`, snapshots, `fullsetup.log`, `url_cache/`. Temp root `$BASHRC_TEMP_ROOT_DIR`; never hardcode `/tmp/...` (falls back to `$HOME/tmp` on locked-down hosts).

---

## 6. Script anatomy

### JS script (`foo.js`)

```js
/** One-line summary of what this installs/configures. */
async function doWork() {
  exitIfNotTargetOs(is_os_mac);            // guard early; throws ScriptSkipError

  const configPath = findPath([...]);      // reuse helpers
  await backupConfigFile(configPath);      // before touching a real user config
  await writeConfigToFile(configPath, content);

  await registerWithBashSyleProfile("foo-aliases", code`
    function foo_helper() {
      foo --bar "\$@"
    }
  `);
}

/** Undo everything doWork() did. Optional but preferred. */
async function undoWork() {
  await removeFromBashSyleProfile("foo-aliases");
}
```

No imports, no `require` — index.js helpers are already globals. `doWork` is required;
`undoWork` powers `--remove`. Throwing `ScriptSkipError` (what every `exitIf*` guard
does) is a clean skip, never a failure. Scaffold with
`make new-script name=foo os=mac type=js`.

### Per-script results

Report each selected script as `Success`, `Error`, or `Skipped`, regardless of bundle membership. Bundle headings do not replace per-script results.

Color status counts and rows green for `Success`, red for `Error`, and light gray for `Skipped`, unless `NO_COLOR` disables ANSI colors. Capitalize each displayed reason. Omit terminal punctuation when a result has no reason; keep the separator period before a displayed reason.

For JavaScript, throw `ScriptSkipError` for an intentional whole-script skip; its message supplies the reason. For Bash, call `skip_script "<reason>"`; printing a skip message and exiting `0` alone reports success.

A nonzero Bash exit reports `Error`. A skipped optional substep does not make the whole script `Skipped`; use `skip_script` only when the script itself stops intentionally. Use a concrete reason, such as `unsupported platform` or `gaming system`.

`software/tests/scriptBundling.shell-results.spec.js` covers individual and bundled shell results.

### Naming suffixes — these change behavior, not just style

| Suffix / path                                   | Meaning                                                                                                                |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `.js`                                           | Node script with `doWork()`; consecutive siblings bundle into one `node` heredoc                                       |
| `.sh`                                           | bash script; own heredoc; **skipped entirely under `--dryrun`**                                                        |
| `.personal.js` / `.personal.sh`                 | executable only when `is_work_profile=0`; explicit `--files` cannot bypass the profile guard                           |
| `.work.js` / `.work.sh`                         | executable only when `is_work_profile=1`; explicit `--files` cannot bypass the profile guard                           |
| `.su.js`                                        | runs under `sudo -E node`; **all** `.su.js` collapse into one sudo prompt; self-contained, no state from other scripts |
| `.su.sh`, `.sh.js`, `.su.sh.js`                 | never bundled                                                                                                          |
| `.common.js` / `.common.bash` / `.common.jsonc` | shared helper; excluded from discovery; pull in via `SOURCE`                                                           |
| `.standalone.js`                                | on-demand only; excluded from discovery                                                                                |
| `.profile.bash`                                 | profile partial inlined into `~/.bash_syle` by a `# SOURCE` marker; not standalone                                     |
| `_init.js`                                      | root one pinned first; per-OS ones run early                                                                           |
| `_full-setup.sh`                                | dependency installs; only with `--setup`                                                                               |
| `~name`                                         | post-script; runs last, never bundled                                                                                  |
| `<os>/`                                         | gated on `is_os_<os>`                                                                                                  |
| `advanced/`                                     | only when `IS_ADVANCED_PROFILE_ENABLED` (skipped on limited-support OSes)                                              |

Discovery order: root `_init` → OS `_init` → CachyOS `__prompts.sh` → `_full-setup`
→ alphabetical (`/advanced/` stripped from the sort key) → `~` post-scripts → pinned
`lastFiles`. Every `--files` run
auto-appends `~refresh-source.standalone.js` to refresh SOURCE blocks in `~/.bash_syle`;
full runs use `~cleanup.js`. Profile siblings sort common → personal → work
(`abc.js`, `abc.personal.js`, `abc.work.js`). Profile suffixes apply only to executable
`.js` / `.sh` scripts, not `.profile.bash`, PowerShell templates, or SOURCE helpers.

### Two marker systems — do not confuse them

- **`# BEGIN <key>` … `# END <key>` — build time.** Committed into the repo, regenerated
  by `make format_build_include`. When the key looks like a path, that file's content is
  inlined behind a `# <path> | <md5> | <size>` header. One source of truth, many consumers
  (`common-env.sh` inside `run.sh`, the CI binary list inside `action.yml`). Comment style
  auto-picked per target extension. Short forms `# BLOCK <key>` / `# BEGIN/END - <key>`
  expand to an empty long-form pair and act as fixed insertion slots.
- **`# SOURCE <path>` — run time.** Expanded on every `readText()` into
  `SOURCE_BEGIN`/`SOURCE_END`, re-fetched each run, never written back to repo sources.
  Section style: `# SOURCE | Human label | path/to/file.bash`. Expansion is keyed on
  file extension — a path with no known extension gets no expansion (why
  `~refresh-source.standalone.js` has to fake a `.sh` suffix for `~/.bash_syle`).

Profile registration is buffered: `registerProfileBlock` /
`registerWithBashSyleProfile` queue blocks (validating each with `bash -n`), and
`flushProfileBlocks()` writes once at the end, ordered removals → prepends → appends.

---

## 7. Conventions

### 7.1 Shell

- New `.sh`/`.bash` in `software/scripts/` start with `#!/usr/bin/env bash` and
  `# SOURCE software/bootstrap/common-functions.bash` (omit SOURCE only when no shared
  helper is used). `.profile.bash` partials need neither.
- **Bash functions use the `function` keyword** — `function foo() {`, never `foo() {`;
  bash 3.2 can fail to parse the bare form inside `if … then … fi`. Applies to scripts,
  partials, and bash emitted from JS `` code`…` ``.
- **Fixed-format printf — no shell echo.** Use a literal `printf` format for all shell output, including Makefile recipes and generated shell. Pass variable data as arguments. Never build a format string from data. Do not call shell `echo` in executable product code, even for literal-only output or `-n` / `-e` options. Echo option and backslash behavior varies across shells. Use `%b` only when escape processing is intentional. Test fixtures may contain `echo` only to verify this rule.

  For a prefix and a variable argument list, preserve each argument and join with spaces:

  ```bash
  (
    set -- "> Restore:" "$@"
    IFS=' '
    printf '%s\n' "$*"
  )
  ```

- **`"$HOME/"`, never `~/`** — `~` is not quote-safe.
- **`safe_touch` / `safe_mkdir`** for paths inside `$HOME` (fixes root ownership left by
  earlier `sudo`); `safe_mkdir` implies `-p`. Plain `touch`/`mkdir` fine elsewhere.
- **`safe_chown` / `safe_chmod`** instead of the raw commands — they skip missing and
  already-correct paths. One path per call; `safe_chown [-R] [user] <path>` defaults to `$USER`.
- **`safe_source`, never `source` / `.`** — `software/bootstrap/safe-source.bash` owns the full implementation; regenerate its common-functions and `run.sh` inclusions rather than editing those blocks.
  `run.sh` persists the full loader and profile-refresh runtime in `~/.bash_syle_common`.
  `.bashrc` sources `~/.bash_syle_common` directly; `.bash_profile` delegates with one direct `. '<bashrc>'` command.
  The full loader rejects file symlinks and protected requested or physical-parent paths before syntax checking and retains canonical symlink support.
  It remembers successful loads without resetting per-process state; duplicate requests warn and skip.
  Failed loads remain retryable; use `--reload` only for intentional repeat execution, including environment activation.
  Do not redirect warnings away. Exceptions: the common-env section of `run.sh` and `.bash_profile` delegation before the full helper exists.
- **`has_persistent_binary` (scripts) / `type -P` (shell)** for binary detection — never
  `which` or `command -v`. `has_persistent_binary` excludes `/tmp/` hits so the
  bootstrap node fallback can't short-circuit a real install. Plain `type -P` only in
  `profile-*.sh`, `common-functions.bash`, `run.sh`, `common-env.sh`.
- **`command <tool>`** to bypass shell aliases. **Always `command cat`** — a raw `cat`
  can be aliased to `bat` and mangle the byte stream. Only exception: the alias
  `c="command cat"`.
- **`((var))` for boolean flags.** Every flag (`is_os_*`, `IS_CI`, `IS_FORCE_REFRESH`) is `0`/`1`. Use `IS_CI`, not `$CI`. Use `is_truthy` (`1`, `true`, `y`, `yes`, case-insensitive) for user strings. `software/bootstrap/common-env-helpers.bash` owns `is_help_arg`, `is_truthy`, and `prompt_yes_no`. `common-env.sh` inlines that source, and `run.sh` persists the functions in dependency order.
- **Never put a literal `(` or `)` in a bash path/glob string** — bash 3.2 parses `*(`,
  `+(`, `?(`, `@(`, `!(` as extglob even inside double quotes. Write
  `"/mnt/c/Program*Files*86*/..."`. Enforced by `pathArrayValidation.spec.js`.
- **`find_path` / `find_path_list`** to resolve a candidate list (modes `--file`,
  `--folder`, `--exec`, `--any`; wildcards OK; pass an array). JS: `findPath` /
  `findPathList`. `find_existing` is deprecated.
- **`npm_install_global <pkg> [binary]`** for npm globals — skip-if-installed, installs
  under `$HOME/.local`, on WSL mirrors to Windows via `cmd.exe`. Pass the binary name
  when it differs (`npm_install_global @google/gemini-cli gemini`). **Never `rm` the
  launcher first to force a reinstall** — the freshness gate already treats a missing
  `~/.local/bin/<binary>` as broken; the manual wipe just re-downloads every run. Force
  with `--refresh` / `--force-refresh`.
- **Prefer `curl -fsSL <url> | bash` installers over package managers** for CLI tools;
  fall back to `npm_install_global` only when no official installer exists. **Exception:
  the LLM CLIs (`claude`, `copilot`, `gemini`, `opencode`) use `npm_install_global`
  anyway** — side-by-side Linux+Windows installs on WSL from one call, worth losing
  vendor self-update. `curl -fsSL` is the only accepted flag combo.
- **`ensure_binary_alias <canonical>`** when a package installs under a non-canonical
  name (apt's `batcat`, `fdfind`) — extend the inline `case`, call from the relevant
  Linux `_full-setup.sh`.
- **`exit_if_not_sudo`** as the first line of root-required shell scripts (JS analog
  `exitIfNotSudo()`). **`prompt_yes_no <prompt> [default]`** for interactive prompts.
- **`print_action_summary <target> [<binary> [<args>...]]`** whenever acting on a single
  file/folder (cd, view, edit, cat) — prints a copy-paste-runnable `PWD:` / `cd` /
  `<binary>` block (plus the WSL Windows path) before the side effect. Never hand-roll it;
  use the sibling `to_windows_path`, not `wslpath -m`.
  Extra arguments remain quoted; iterate positional arguments directly so empty input works under Bash 3.2 with `set -u`.
- **User-facing bash functions need inline `--help` via `is_help_arg`** —
  `if is_help_arg "${1:-}"; then …`, help as one multi-line fixed-format `printf`, first
  line `"funcname: short description"`, matching `#` comment above the function. Inline
  help is the source of truth.
- **`_full-setup.sh` package-manager calls end with
  `< /dev/null >> "$BASHRC_TEMP_DIR/fullsetup.log" 2>&1`.** `< /dev/null` stops the
  subprocess eating the heredoc's stdin; `>> … 2>&1` captures both streams for the CI
  log dump. **Never `&>>`** — bash 4.0+, a hard syntax error on the 3.2 floor (§8). Quote
  the path: `$BASHRC_TEMP_ROOT_DIR` falls back to `$HOME/tmp`, spaces on MinGW.
- **`> /dev/null` (not `&>`) for standalone install commands** so stderr stays visible.
  `&> /dev/null` is fine inside conditionals and checks.
- **Never nest a heredoc inside `$( ... )`** — see §8; read it into a variable first
  (`IFS= read -r -d '' js << 'JS_EOF' || true`, then `node -e "$js"`). Enforced by
  `profileSyntax.spec.js`.
- **Prefer one-liner `&&` guards** for `eval`/`init`/`source`:
  `type -P fnm &>/dev/null && eval "$(fnm env --use-on-cd --shell bash)"`.
- **grep patterns must work under both `grep` and `rg`** — `grep` may be aliased. Avoid
  `-E`; use basic regex (`[0-9][0-9]*`, not `[0-9]+`).
- **No `disown`** — use `( … ) &`. **No `"""`/`'''`** — bash has no triple quotes.
- **`LINE_BREAK_HASH` / `LINE_BREAK_SLASH` / `LINE_BREAK_EQUAL`** instead of hardcoded
  separator strings. One width everywhere: `LINE_BREAK_COUNT=80` — `run.sh`,
  `profile-core.sh`, and the `index.js` default must agree; never a literal
  `"======…"` of ad-hoc length. Printed banners use the one shape: divider in cyan
  (`\033[0;36m`), title/body lines in blue (`\033[0;34m`), divider again. Exception:
  **Makefile recipes and `software/tools/*.sh` stay plain** — use
  `printf '%s\n' "$(DIVIDER)"` and `printf '%s\n' "title"` (15 `=`), with no colors,
  wrapper macros, or profile functions (`hr`, `br`, `h1`..`h7`); they never source the profile.
  PowerShell uses `("=" * 80)`. Output meant to be copied, piped, or parsed
  (`print_action_summary`) colors only when `[ -t 1 ]`.
- **"folder", not "dir"/"directory"/"path", in function and variable names.**
- **POSIX only when the shebang says so.** If it's `#!/bin/sh` or `#!/system/bin/sh`:
  no arrays, no `function`, no `[[ ]]`, no `${var,,}`, no `(( ))`.
- **Never trust `uname -m`.** Under Rosetta 2 an Intel-launched process reports
  `x86_64` and every child inherits it. Use `get_native_arch` / `is_arch_translated` /
  `run_native <binary>`; gate "already installed" skips with `binary_arch_mismatch
<path>`; route `npm install -g` through `find_native_node`. `run_native` execs a real
  binary — pass `brew` / `npm` / `bash`, never a shell function. `run.sh` re-execs itself
  once via `arch -arm64` when translated, and resolves the bootstrap-node download arch
  from `hw.optional.arm64` rather than `uname -m` (the re-exec is skipped for piped
  `curl | bash` runs, which is exactly where a translated shell sneaks through — and an
  x86_64 bootstrap node makes `process.arch` lie for the rest of the run). Tests:
  `software/tests/nativeArch.spec.js`.

### 7.2 JS

- **Prefer tagged templates over function calls** — `code`, `list`, `set`, `json`,
  `readText`, `readJson` (the last two are async). Escape `${VAR}` as `\${VAR}` and
  backticks as `` \` ``.
- **Files read by `readText` must avoid `${` and backticks** (JS template semantics).
  Skip this for files over ~150 lines.
- **Never `console.log` / `console.error`** — use `log()` (stderr). `emitBash()` is the
  only stdout writer.
- **Never `os.arch()` / `process.arch` to pick a download — use `getNativeArch()`.**
  JS mirror of bash `get_native_arch`: on macOS the kernel's `hw.optional.arm64` wins
  over what the process reports, because a Rosetta-translated node reports `x64` on
  Apple Silicon and hands an arm64 Mac the Intel asset. When every probe is unreadable
  on a Mac, the answer is `arm64` — an arm64 asset on an Intel holdout fails loudly,
  the reverse installs translated silently. `downloadAndInstallBinary` also runs
  `isMacInstalledAppArchMismatched()` before honoring an "already installed" skip.
  Decision table + `isMachOArchMismatch` tested in `software/tests/nativeArchJs.spec.js`.
- **Never bare `fs.copyFileSync`** — its `FICLONE`/`copy_file_range` path fails `EPERM`
  on cross-device and SMB mounts. Wrap in try/catch falling back to
  `writeFileSync(dest, readFileSync(src))`, or use `copyFile`.
- **No `node:` prefix on built-in imports** — `require("fs")`, not `require("node:fs")`;
  the prefix breaks on older/Volta-pinned Node.
- **`getGitHubRawUrl(path)` / `get_github_raw_url <path>`** for GitHub raw URLs; always
  `https://raw.githubusercontent.com/{owner}/{repo}/HEAD/{path}` — `github.com/.../blob`
  has no CORS and `api.github.com/.../contents` returns JSON.
- **Terminal links: emit real OSC 8 hyperlinks on supported human output.**
  `log()` uses `formatTerminalLinks()` on stderr; stdout remains generated shell.
  Shell callers use `format_hyperlink <url> [label]`, available in
  `common-functions.bash` and `profile-core.sh`; keep their function bodies identical.
  Call directly, not inside `$(...)`: command substitution hides the final output TTY.
  Standalone `git.*.cjs` tools keep local renderers because they deploy independently.
  Gate on the actual output stream's TTY and a non-dumb `TERM`.
  Retain full destinations and color helper-rendered terminal link labels blue.
  Do not add link-clickability hints to terminal output or agent replies.
  Pipes, logs, JSON, clipboard data, `--links`, and other machine output stay escape-free and retain their existing contracts.
  Reject unsafe protocols and control bytes before constructing OSC 8; percent-encode local file paths.
  Keep native `ls`, `rg`, and `fd` unchanged. GNU `ll` enables `--hyperlink=auto`
  only when advertised; `rg_link` and `fd_link` probe support before adding flags.
  Delta uses its configured hyperlink target; `less -R` preserves links on supported versions.
  tmux keeps the append-only `hyperlinks` terminal feature; terminal mouse bypass remains documented.
  Agent replies use renderer-native links, never raw OSC 8; follow the shared Link Display rules for single-link and one-link-per-bullet formatting.
- **JSONC is data only.** `parseJsonWithComments` uses the dependency-free, string-aware `stripJsoncComments` scanner and `JSON.parse`.
  Comments and trailing commas are supported; unquoted keys and JavaScript expressions are rejected without evaluation.
  Parser errors must not include source content. MCP registry loading rejects failures before reconciliation; explicit empty inventories remain valid.
- **Lowercase hex colors** — `#1e1e1e`, not `#1E1E1E`.
- Async by default (`await execBash`, `await writeText`). Catch the narrowest error;
  never swallow silently in a diagnostic or rollback path. Two-space indent; `oxfmt`
  decides the rest.

### 7.3 Profile & config

- **Git defaults** keep Delta single-column in the source template. The bootstrap generates suffix-`2` twins, excluding `r*` and `patch*` families.
  Explicit `*1` compatibility aliases remain single-column; their generated twins reverse that override. Two-column diffs use unified input instead of word-diff markup.
  The shell `git()` wrapper adds `-w` to direct diffs, including calls with global options, and turns only a bare stash into `stash push -u`.
  Explicit stash subcommands and flags retain native behavior. Preserve `aac = !git aa && git c` and `auc = !git au && git c`; do not add `aau`.
  Patch transfer commands stage each accepted patch with indexed apply, then commit with `git c` without staging unrelated work.
  No skips the current patch; quit/cancel stops the bundle and leaves earlier accepted patches staged without committing.
  Existing staged work remains included in the final commit. Regression coverage lives in `gitPatchInteractive` and `gitPatchNewFiles`.
- **Clipboard diff** uses `pdiff [diff options] file` to compare a private `paste` snapshot on the left with the supplied file on the right.
  Keep explicit `pdiff_*` aliases beside their `diff_*` counterparts in `profile-advanced.sh`; reuse the existing dispatcher.
  Retain successful snapshots for asynchronous GUI readers, remove failed captures, and preserve failure status. Regression coverage lives in `software/tests/clipboardDiff.spec.js`.
- **Fuzzy folder navigation** tries native `cd` first, preserving options, exact paths, `CDPATH`, symlinks, previous-folder behavior, HOME, and failure status.
  Missing paths search from their longest existing folder prefix, including parent-relative and absolute inputs; unanchored relative queries search from the current folder.
  Breadth-first search stays capped at 3 levels below the anchor, 20,000 entries, and 2 seconds.
  Shared ignored-folder patterns exclude caches unless their path components are explicit exact matches.
  Unique results navigate directly; ambiguous results show at most five choices and require `/dev/tty`, never pipeline stdin. Keep parent aliases and native completion covered in `software/tests/nativeCd.spec.js` and fuzzy behavior in `software/tests/integration/fuzzyCd.spec.js`.
- **Native file listing** leaves `ls` unwrapped. Implement `ll` as a native-listing function that pipes through `filter_unwanted_and_gitignored` when available.
  Keep `filter_unwanted` unchanged; compose its shared patterns with native Git ignore rules, including inheritance, negations, and tracked-file retention.
  Preserve native output without the advanced filter, native failure status, and terminal styling. Keep sorting shortcuts as explicit aliases to `ll`.
  Cover listing behavior in `software/tests/nativeLs.spec.js`.
- **File search colors** default `LS_COLORS` to native ANSI palette slots in `profile-core.sh`, avoiding fd's fixed vivid fallback.
  Preserve custom and explicitly empty values; cover native fd output in `software/tests/fdColors.spec.js`.
- **Delta diff input** keeps `d`, `dh`, `ds`, and their layout variants on unified patches; Delta performs word highlighting itself.
  Git's `--word-diff` markup bypasses Delta's normal line rendering even when `core.pager=delta` is active.
  Log shortcuts disable graph prefixes for explicit patch flags so Delta recognizes patch headers; ordinary history retains its graph.
- **Windows Terminal folder inheritance** uses OSC 9;9 reporting from
  `_windows_terminal_report_folder` in `profile-advanced.sh` and
  `Write-WindowsTerminalWorkingFolder` in `powershell-profile.ps1.bash`. Keep both
  PowerShell prompt paths wired to the reporter. Duplicate actions retain the active
  profile and its reported folder; do not overwrite `startingDirectory` to simulate this.
  Targeted regression: `software/tests/windowsTerminalWorkingFolder.spec.js`.
- **Section markers**: `// --- Title ---` in JS/TS/JSONC, `# --- Title ---` in bash,
  `[section]` in git config. The old `////// Title //////` and `# ---- Title ----` styles
  fail `sectionMarkerStyle.spec.js` — convert when you touch a file. Read existing
  sections before adding code so related things cluster.
- **Pre-place empty markers for every registered block** (`# BEGIN/END - key`). Pre-core
  → top of `profile-core.sh`. Platform tweaks / post-profile → bottom of
  `profile-advanced.sh`. Autocomplete → `profile-advanced.sh` before post-profile.
  PowerShell → `powershell-profile.ps1.bash`.
- **No `/` in config key names** — the formatter injects stray blank lines. Use `-`.
- **Write to `BASH_SYLE_PATH` only through `registerWithBashSyleProfile` /
  `registerPlatformTweaks`** — direct reads/writes conflict with the buffered flush.
  Only `~cleanup.js` is exempt.
- **Never register comment-only content** — a bash `{ }` needs at least one command; add
  `: # no-op`.
- **One block per logical thing; a duplicate `configKey` throws.** For multiple blocks
  per platform pass a `subKey`:
  `registerPlatformTweaks(platform, content, subKey)` → `"<platform> OS-specific Tweaks - <subKey>"`.
  Precedent: `Browser Launchers - Brave`, `Editor Launchers - Vim`.
- **`isForceRefreshStale(path)` / `is_force_refresh_stale`**, never a raw
  `IS_FORCE_REFRESH` check — it should fire only when the target is actually stale
  (`DEFAULT_STALE_SECONDS` = 2 weeks).
- **`await backupConfigFile(path)` before writing any real user config** (Sublime, VS
  Code, Brave, Git, Vim) — creates `.bak_original` (never overwritten) and `.bak_latest`.
  Not needed for `writeBuildArtifact` or `BASH_SYLE_PATH`.
- **Theme source of truth.** Follow `theme/README.md` → Required workflow for new feature colors. Managed Sy colors belong in both `theme/sy/_palette_{dark,light}.jsonc` foundations and app template markers, never feature-local literals or a second palette in setup code. Reuse semantic roles/derived variants first; generate through `software/tools/build-include.js`, then load/render canonical sources into native output. Preserve baseline references and record unresolved native limits in the audit.
- **Theming goes through `shouldInstallCustomTheme()` and `getTheme()`** in
  `software/scripts/advanced/editor.common.js` — never a per-script `USE_CUSTOM_*` const.
  `shouldInstallCustomTheme()` keeps GUI gating; terminal callers pass `"terminal"` so SSH/headless interfaces remain supported.
  The shared opt-out is read lazily to preserve sandbox imports. When false, consumers name a theme
  from `APP_TO_THEMES_MAP` via `getTheme(app)` → `{ dark, light }` — only themes the app
  already ships, no extension dependency. That map is the single registry for theme names;
  never re-declare a fallback in a script. One-element entries (vim) normalize to both
  modes. Prebuilt artifacts stay on the custom path regardless
  (`is_prebuilt_config || shouldInstall…`).

### 7.4 Misc

- Git aliases: lowercase-with-hyphens (`clean-and-fetch`), POSIX shell (they run under
  MSYS2/MinGW `sh` on Windows).
- Zed keymaps use `-`, not `+` (`alt-q`).
- `EDITOR_CONFIGS` in `software/index.js` is the single source for ignored folders and
  binary file extensions.
- Config backups (`*.bak_original`, `*.bak_latest`, and `*.bak_*`) belong in editor and fuzzy-picker
  ignored files. Local LLM host discovery uses tags in `software/metadata/ip-address.config`.
  Ollama uses `OLLAMA_REMOTE` and `OLLAMA_DEFAULT_SERVER`.
  LM Studio uses `LM_STUDIO_REMOTE` and `LM_STUDIO_DEFAULT_SERVER`.
  `127.0.0.1` is always probed last. Only hosts whose
  `/v1/models` lists at least one chat model are registered; LM Studio embedding models
  are filtered out. `/v1/models` GETs bypass the URL disk cache so provider registration
  always checks live host inventory.
- Makefile uses `.ONESHELL`; escape shell `$` as `$$`. A target's helper script matches
  its name (`format_jsdocs` → `software/tools/format-jsdocs.js`).
- `install.sh` is the single source for GitHub Codespaces setup; codespace aliases live
  in `.devcontainer/codespaces-profile.sh`. `devcontainer.json` extensions are generated
  by `vs-code-ext.js` — don't hand-edit.
- Any keybinding change (editor, terminal, browser, CLI) also updates
  `docs/editor-keybindings.md`, the single source of truth.
- In `software/scripts/advanced/llm/_common/v_current/instructions.md`, **rules are named, not
  numbered** — bullets only, cross-reference by name. Never hand-edit the generated
  global `CLAUDE.md` / `AGENTS.md` / `GEMINI.md`; edit `_common/v_current/instructions.md`.

Before writing or cleaning guidance, read `software/scripts/advanced/llm/_common/v_current/skills/clean-instructions.md` for shared writing rules and focused cleanup. Use `clean-instructions-full.md` for a repository-wide evidence audit.

When editing current `_common/v_current/instructions*.md`, shared `_common/v_current/skills/*.md`, or refreshing guidance, preserve the established tone. Keep archive-path guards in §3 aligned with their formatter and generator tests.

- **Apply Writing Rules from `instructions.md`.**
- **One idea per sentence.**
- **ASD-STE100-inspired sentence limit.**
- **Meaning never dropped.**
- **No theater.**
- **Trim restatement, never a rule.**
- **Preserve named-rule names verbatim.**
- **Meaning has one home.**
- **The environment is a source of truth.**
- **Never invent a rule while cleaning.**

- **Never name a real repo, org, or service in instructional prose** —
  `_common/v_current/instructions.md`, `_common/v_current/skills/*.md`, `.agents/skills/*/SKILL.md`, any doc
  telling an agent what to do. Use mock names (`acme/widget-store`, `myapp-frontend`).
  Incident notes keep the behavior and drop the name. This file may name `synle/bashrc` —
  a repo's own rules file can't be wrong about its remote; `assets/` / §3 is inventory,
  not example.

### 7.4.1 System flags (battery / gaming / GPU)

`software/bootstrap/common-env.sh` owns system classification. `run.sh` stores the
resolved flags in `~/.bash_syle_common`, and `index.js` exposes them as globals.
Battery and GPU probes run once because they may spawn `powershell.exe` or `nvidia-smi`.
Hardware values accept runtime overrides for test rehearsals, such as
`--system_gpu_vram_mib=8192`. `is_system_gaming` has no override and is true only when
CachyOS OS detection matches.

| Flag                  | Meaning                                                                         |
| --------------------- | ------------------------------------------------------------------------------- |
| `is_system_laptop`    | A battery was found (macOS pmset, Linux sysfs, Windows CIM)                     |
| `is_system_desktop`   | No battery — inverse of `is_system_laptop`                                      |
| `is_system_gaming`    | CachyOS was detected; false on every other OS                                   |
| `is_system_gpu`       | NVIDIA (`nvidia-smi`, incl. WSL2), AMD (amdgpu sysfs), or Apple Silicon found   |
| `system_gpu_vram_mib` | Largest GPU's VRAM in MiB (Apple Silicon: 2/3 of RAM); `0` = none or unreadable |

`ollama-models.personal.js` selects a tier from `OLLAMA_MODELS_BY_VRAM` using
`system_gpu_vram_mib`. General-purpose installers use `exitIfGameSystem()` or
`exit_if_game_system`; gaming-only installers use their `exitIfNotGameSystem()` or
`exit_if_not_game_system` equivalents.

### 7.5 GUI / display detection

**One detector, three flags, no wrapper function.** `_detect_gui_flags()` in
`software/bootstrap/common-env.sh` is the only place allowed to read `$DISPLAY`,
`$WAYLAND_DISPLAY`, `$SSH_CONNECTION`, or `$SSH_CLIENT`. It exports three `0`/`1` flags
that both bash and node consume:

| Flag             | True when                                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------------------------ |
| `is_gui`         | Any GUI surface exists. mac/windows always; elsewhere needs X11 or Wayland. Always `0` inside an ssh session |
| `is_gui_x11`     | An X11 server is reachable — also covers XWayland, WSLg, and Termux:X11                                      |
| `is_gui_wayland` | A Wayland compositor is reachable                                                                            |

- **Bash:** `((is_gui))`, `((is_gui_x11))`, `((is_gui_wayland))` — same style as
  `is_os_*`. No `has_a_gui` function; a wrapper around a flag is a no-op wrapper (YAGNI).
- **JS:** the `is_gui` / `is_gui_x11` / `is_gui_wayland` globals, or the
  `exitIfNoGui("any"|"x11"|"wayland")` guard at the top of a GUI-only script.
- **Recomputed per shell, never baked in.** Unlike `is_os_*`, display presence is a
  property of the _session_ — the same box is headless over ssh and GUI on the console.
  `run.sh` writes `_detect_gui_flags` into `~/.bash_syle_common` and calls it there
  (after the `is_os_*` exports, since `is_gui` consults `is_os_mac` / `is_os_windows`),
  so every shell start re-derives it and node inherits the result as env vars. Never add
  these to the `os_flags` snapshot loop.
- **Override for testing:** `./run --setup --is_gui=0` rehearses a headless install
  on a GUI box (`--is_gui_x11=` / `--is_gui_wayland=` likewise). `run.sh`'s pre-scan maps
  these to `BASHRC_FORCE_IS_GUI*` env vars and `_detect_gui_flags` applies them **last,
  inside itself**. Do not "fix" this by exporting `is_gui` over the detected value —
  `$BASH_ENV` makes every non-interactive bash re-run `_detect_gui_flags`, recomputing the
  override away. Only `0` / `1` honored; re-run by hand after changing `$DISPLAY` live.
- Use `is_gui` to decide _whether_ to install a GUI app, and `is_gui_x11` /
  `is_gui_wayland` to pick _which_ server-specific tool (xclip vs wl-copy, wmctrl vs
  swaymsg). Never gate a GUI app on `is_gui_x11` alone — that skips Wayland desktops.

### 7.6 Work profile

`is_work_profile` defaults to `0`. On macOS only, `_detect_work_profile()` sets it to
`1` unless the lowercased hostname contains `.local` or `.lan`, or begins with
`macbookpro.`. Non-macOS hosts remain personal by default. A defined
`_IS_WORK_PROFILE_OVERRIDE` wins, including explicit `0`; rerun
`run.sh` after setting it so `~/.bash_syle_common` receives the resolved value.
The run-info block prints the resolved profile as `work_profile = work|personal`.

Use this flag to block automatic personal-network routing and local Ollama/LM Studio bootstrap:
copy-server patch sends, endpoint discovery, installs, model pulls, and generated editor
providers. Keep manual helpers available unless their invocation itself would be unsafe.

---

## 8. Portability constraints — these fail CI

- **bash 3.2 is the floor** (macOS `/bin/bash` 3.2.57, what `safe_source`'s `bash -n`
  runs). `make ci_test_shellcheck` hard-fails on `mapfile`, `readarray`, `wait -n`, or
  `&>>` anywhere in `software/bootstrap/` or `software/scripts/`. Also avoid
  `[[ -v VAR ]]` (use `[ -n "${VAR+x}" ]`), `${var,,}` / `${var^^}` (use `tr`),
  `declare -A`, `coproc`, `${var@Q}`. Replace `mapfile` with
  `while IFS= read -r line; do arr+=("$line"); done`.
- **Verify with `/bin/bash -n`, never a bare `bash -n`.** On macOS, PATH `bash` is
  Homebrew 5.x while `/bin/bash` is the 3.2.57 floor, and 5.x parses things 3.2 rejects —
  that gap is how a broken `~/.bash_syle` once shipped. `profileSyntax.spec.js` runs both,
  but only checks the oldest bash on the box, so on Linux CI (bash 5 everywhere) the
  textual lints below are the only guard.
- **Never `&>>` — bash 4.0+, a hard parse error on 3.2.** Write `>> "$log" 2>&1`. Bites
  hardest in `_full-setup.sh`, which a fresh Mac runs under `/bin/bash` 3.2 before
  Homebrew's bash exists. `&>` and `&> /dev/null` are fine — only appending `&>>` is bash 4.
- **Never open a heredoc inside a `$( ... )` command substitution.** bash 3.2 keeps
  scanning for the matching `)` and counts every `'` in the body as shell quoting — one
  odd apostrophe corrupts everything after it, surfacing as a syntax error hundreds of
  lines later (bash 4+ parses fine, so the reported line is a decoy). Read the body into
  a variable first, keeping the heredoc at top level:

  ```bash
  # WRONG — breaks bash 3.2 when the body has an odd apostrophe count
  node -e "$(
    command cat << 'JS_EOF'
  // body line
  JS_EOF
  )"

  # RIGHT — top-level heredoc, body literal on every bash
  local js
  IFS= read -r -d '' js << 'JS_EOF' || true
  // body line
  JS_EOF
  node -e "$js"
  ```

  `read -d ''` returns non-zero at EOF, hence `|| true`; `IFS=` keeps the body
  byte-exact. Same rule for any script-in-heredoc (`osascript`, `python -c`,
  `sqlite3`) — if it feeds stdin, pipe the variable in.

- **No GNU-only flags** — BSD `sed`/`find`/`stat` differ. Prefer node or POSIX forms.
- **Guard every OS-specific path** with the matching `is_os_*` flag or an `exitIf*`
  guard — scripts outside an `<os>/` folder must guard themselves.
- **`is_os_ubuntu` is the Debian-family catch-all and MUST stay last** in `run.sh`
  detection, gated on none of mac/chromeos/mingw64/termux/arch/steamos/redhat matching,
  so containerized Linux runners can't leak `is_os_ubuntu=1` onto Arch/RHEL/SteamOS. New
  OS flags go above it; `is_os_windows` / `is_os_wsl` stay below (WSL Ubuntu legitimately
  sets both).
- **Never assume a binary exists** — `hasBinary()` / `has_persistent_binary` first.
- **Quote paths.** Windows and macOS paths contain spaces.
- **Required binaries must not install in the background** — nothing from the `required`
  list in `ci-binaries.json` may appear in an `install*PackageInBackground` call in a
  `_full-setup.sh`. mac's background queue is skipped in CI; Linux background installs are
  waited on by `_waitForBackgroundPackages` and are fine.

---

## 9. Helper API

Full index — templates, write/backup, find, platform paths, install/download, version
stamps, block/profile registration, guards, staleness, exec/output, options — lives in
**`DEV.md` → Helper API Reference**, plus the bash equivalents in
`software/bootstrap/common-functions.bash`. Read it before hand-rolling anything (§2,
golden rule 3). The names you reach for daily: `readText` / `code` / `json`,
`writeText` / `writeConfigToFile` / `writeBuildArtifact`, `backupConfigFile`, `findPath`,
`downloadAsset`, `registerWithBashSyleProfile`, `registerPlatformTweaks`,
`exitIfNotTargetOs` / `exitIfNoGui`, `isForceRefreshStale`, `execBash`, `hasBinary`,
`log`, `emitBash`, `getRuntimeOption`, `hidePaths` (Windows Hidden attributes on WSL,
macOS `chflags`, Linux no-op).

`tsc --declaration --allowJs` emits the full typed API into `software/types/`
(`make format_jsdocs`) — read that when unsure of a signature.

`downloadAndInstallAppImage` atomically replaces its destination from a same-filesystem temporary folder. It writes the version/URL stamp only after replacement succeeds.

---

## 10. Make targets

Full annotated list in **`DEV.md` → Make Targets**. The agent-relevant ones:
`make format` (after touching BEGIN/END markers, the CI binary list, script indexes, or
JSDoc), `make lint` (oxlint; `.oxlintrc.json` disables `no-unused-vars`,
`no-useless-escape`, `no-control-regex` — SOURCE-inlined libs and bash/ANSI-generating
code make them noise), `make test_unit`, `make precommit` (light checks and tests related to uncommitted files),
`make precommit_full` (same checks and the complete default unit suite), `make test_profile`,
`make test_buildconfig`, `make test_dryrun`,
`make new-script name= os= type=`, `make doctor`, and `make validate` (the full gate; CI-owned
for routine agent work; §14.1). The formatter is **oxfmt** (`npm run format`), not prettier,
despite the `format_prettier` target name; shell formatting is `shfmt -w -i 2 -bn -sr`.
The Makefile uses `.ONESHELL`; escape shell `$` as `$$`.

---

## 11. Testing

Suites, vitest configs, the VM-sandbox helpers (`getIndexFunction` / `getIndexConstant`,
`fileSystem`, `fetchResponses`), coverage, and VS Code debug configs: **`DEV.md` →
Testing / Vitest configs / Coverage**. Two rules that live here: register every new `.sh`
file in `profileSyntax.spec.js`, and add or update unit tests whenever you touch
`software/index.js` or `software/tools/build-include.js`.

- **Unit/integration boundary.** Put long-running or resource-sensitive subprocess, browser, native-tool, and network tests under `software/tests/integration/`.
  This includes the audited tmux, autocomplete VCS, Git/Delta, Vim, and fuzzy-navigation fixtures, alongside browser and live URL checks.
  Keep fast, isolated unit fixtures in the default suite; do not place new slow suites beside unit specs or rely on a `.slow.spec.js` suffix for exclusion.
  The default unit configuration excludes the integration tree, so neither precommit target runs integration tests.
  `make precommit` selects related unit tests; `make precommit_full` runs the complete default unit suite.
  `make validate` runs `test_integration_local`; explicit live/local integration targets and CI retain the heavier checks.
  Moving tests does not fix their subprocess deadlines or resource-isolation defects.
- **Prefer inline snapshots.** Use `toMatchInlineSnapshot` for stable structured output instead of `toMatchObject`, external `toMatchSnapshot`, or bulky literal-object assertions.
  Include stable arrays and ordered field projections instead of handwritten `toEqual([...])` expectations or incidental `toHaveLength` checks.
  Snapshot the relevant collection, not only its length; a complete collection snapshot also verifies cardinality, so remove counts that duplicate it.
  Sort inventory or set-like arrays by name before snapshotting; sort projected records by their stable identity key without mutating the source collection.
  Preserve order when source lines, navigation, command arguments, ranking, or execution sequences make it part of the tested contract.
  Keep snapshots small and behavior-focused; project relevant fields and normalize only nondeterministic values.
  Good candidates include stable projections replacing `toMatchObject` or bulky object `toEqual` checks, complete collections checked with `toHaveLength` and content assertions, and long arrays.
  Stable rendered or generated output, such as parsed config or UI labels, and verbose mock-call arguments also qualify when their values are stable and useful to review.
  Prefer `toMatchInlineSnapshot` for stable results, including scalar values, predicate results, absence values, and round-trip results.
  Keep explicit retention limits, byte/width contracts, input-preservation relationships, and generated-keybinding bounds; do not snapshot binaries merely to replace a length check.
  Do not place inline snapshots inside `it.each`, `test.each`, or `describe.each` callbacks. Repeated cases share one source location and can collide.
  Do not use `it.each`, `test.each`, or `describe.each` when the case array has fewer than 5 items. Write separate test or describe declarations so names, failures, and snapshots stay explicit.
  Keep parameterized expectations explicit. Use separate test declarations when each case needs a snapshot.
- **Snapshot command parity.** Every new test suite type must add a matching `resetTestSnapshots:<type>` npm script in the same change.
  Include its snapshot coverage in the aggregate `resetTestSnapshots` command; an existing equivalent suite may cover an alternate execution mode without running duplicate tests.
  Keep `make resetTestSnapshots` as a proxy to the aggregate npm script.
  Document the new command, prerequisites, and alternate-mode coverage in `DEV.md` → Inline snapshots.
- **Investigate inline-snapshot failures.** For every `toMatchInlineSnapshot` failure, read the diff and trace actual output to its source, generator, and test setup before changing expectations.
  Classify the mismatch as a regression, an intended behavior change, a stale snapshot, or nondeterministic input.
  A hash-only diff is not proof of harmless drift; inspect the content and source revision represented by each changed hash.
  Refresh stale snapshots when reviewed static or live-generated content legitimately changed; verify titles, links, counts, error states, and behavior remain correct.
  Fix regressions in code or fixtures instead of accepting their output; never update snapshots to hide failures.
  Record which source or generator change justifies the refresh in the commit or wrap-up; add an inline comment only for a non-obvious invariant.
  Use the owning suite's scoped update command from `DEV.md` → Inline snapshots; `npm run test:update -- <spec>` applies only to the default unit suite.
  Review every changed expectation, preserve ASCII-only test source with Unicode escapes, then rerun the same specs without update mode.
  If output keeps drifting, investigate its inputs and normalize only nondeterministic metadata; never discard meaningful content or weaken assertions.
- **Generated `.build/` configuration tests.** Test structured config outputs only; exclude shell-like scripts, archives, binaries, and previews. Group files by application across OS variants, and give each artifact its own `describe(".build/<filename>")` block with its assertions and snapshots.
  Parse JSON/JSONC with `jsonc-parser`; parse `.build/windows-classic-start-menu.xml` and other XML with `fast-xml-parser`; parse YAML with `yaml`; parse TOML with `@iarna/toml`. Snapshot the parsed JavaScript values. Use app-native handling for custom formats; do not treat Ghostty's repeated-key config as standard TOML.
  Snapshot compact objects whole; split large objects into meaningful property groups. For keyboard-binding counts, hard-code each minimum as `floor(0.5 × current count)` and maximum as `ceil(1.5 × current count)` inline. Snapshot representative bindings; never assert exact counts alone.
  Never snapshot private hostnames, IP addresses, or environment-specific paths. After intentional config changes, run `npm run test:buildconfig:update`, review every changed snapshot against its generator and source, then rerun `npm run test:buildconfig` without update mode.
- **ASCII-only test source.** Never write test source containing literal non-ASCII characters, including emoji and typographic punctuation.
  This applies to code, identifiers, test names, comments, test helpers, text fixtures, and snapshots.
  Unicode behavior is not an exception: represent required characters with ASCII escape sequences or construct their bytes at runtime.
  Preserve meaningful Unicode coverage; never delete or weaken assertions merely to satisfy this rule.
  Before finishing, scan changed test sources for non-ASCII characters and remove every literal occurrence.

### Enforced conventions — one spec each

Before changing convention-specific behavior, read `DEV.md` → Enforced conventions for its invariant and owning spec.

---

## 12. CI/CD

Phases, artifacts, and the publish/deploy flow: **`ARCHITECTURE.md` → Build & Release
Flow** (`.github/workflows/build-main.yml` = decky-bundle → prep → build-{ubuntu,rhel,arch,debian,mac}
→ publish → test; `arch` / `debian` are `continue-on-error`). What matters here:

- Publish amends HEAD and force-pushes, so the SHA on `main` changes after CI —
  `git pull --rebase` before pushing again.
- **The prep patch carries content updates only, never `.build/` deletions.**
  `clean_artifacts` wipes `.build/` and dry-run only simulates the writes, so before
  `git add -A` the workflow restores worktree-deleted tracked files under `.build/` from
  the index — otherwise the patch deletes them downstream and specs reading tracked repo
  files die with ENOENT.
- **Adding/removing a CLI tool: edit `software/metadata/ci-binaries.json`**, then
  `make format_ci_binaries`. Only non-GUI command-line binaries belong there.
  `check_binary_required` fails the build — reserve it for binaries present on _every_
  platform, installed in the foreground on mac (`installBrewPackage`), since mac's
  background queue is skipped in CI. `check_binary_warn` never fails — use it for
  GitHub-release fallbacks, AUR-only packages, and anything backgrounded on mac.
- **Agent hooks** (`.claude/settings.json`): PreToolUse blocks any `Write`/`Edit` under
  `/.build/`; PostToolUse prints a `./run --files="…"` reminder after editing a
  `software/scripts/` `.js`/`.sh` (excluding `.common.js`, `index.js`, `build-include.js`,
  `bootstrap/*`, and `_`-prefixed basenames).

---

## 13. Skills

Load these instead of improvising the workflow. Each is
`.agents/skills/<name>/SKILL.md` — the canonical repo-local source. Pi, OpenCode,
and Copilot CLI discover this location directly; `.claude/skills/` contains per-skill
symlinks for Claude Code. Project trust may be required.
Do not recreate `.pi/skills` or duplicate skill bodies. Discovery does not guarantee
a slash command: Pi uses `/skill:<name>`; OpenCode's global command mirror does not
include repo-local skills.

| Skill                                   | Use when                                                                                      |
| --------------------------------------- | --------------------------------------------------------------------------------------------- |
| `/bashrc-add-package`                   | Adding a CLI tool / package across platforms                                                  |
| `/bashrc-remove-package`                | Dropping a tool                                                                               |
| `/bashrc-add-os`                        | Onboarding a new distro / platform                                                            |
| `/bashrc-remove-os`                     | Dropping OS support                                                                           |
| `/bashrc-run`                           | Resolving a script name to its `./run --files=…` command and running it                       |
| `/bashrc-test-snapshot-refresh`         | Manually triggering and verifying the test-snapshot refresh workflow                          |
| `/bashrc-test-inline-snapshot-convert`  | Auditing and converting existing tests to focused inline snapshots                            |
| `/bashrc-check`                         | Verifying session changes survived a merge/rebase/hook                                        |
| `/bashrc-plan-and-commit`               | Multi-file change worth recording — writes `~/_extra/ai_llm/plans/bashrc-<feature>.{md,diff}` |
| `/bashrc-refresh-llm-guidance`          | Distilling upstream agent guidance into this repo's context and local skills                  |
| `/bashrc-refresh-cachyos-decky-plugins` | Verifying Decky plugin/theme pins and rebuilding the generated binary-cache bundle            |

**One skill = one folder = one `SKILL.md`.** Do not use flat
`.agents/skills/<name>.md` files; standalone Markdown support varies by loader.
Folder name is kebab-case and must equal the frontmatter
`name`. Adding a skill: folder + `SKILL.md` + a row here, same commit.

### 13.0 Portability contract — a `SKILL.md` is tool-agnostic

One `SKILL.md` is shared across CLIs — write to the open Agent Skills lowest common denominator.

- **Frontmatter is exactly two keys:** `name` (kebab-case, no leading/trailing/double
  hyphen, equals folder name) and
  `description`. No `model`, `agent`, `tools`, `permissions`, `allowed-tools`,
  `context`, `argument-hint`. Vendor-specific behavior goes in a supporting file beside `SKILL.md`.
- **`description` is the trigger** — what + when in one sentence-pair ("Synchronize …
  Use when …"), not documentation.
- **Never name an agent/CLI or vendor tool syntax** (`Task(...)`, `mcp__*`,
  `claude --flag`). Say what must happen; the harness picks the call.
- **Never instruct running a `/name`** — it resolves differently per CLI, silently. Name
  the operation instead. Hand off by behavior ("run whatever pull-request workflow the
  environment provides").
- **`$ARGUMENTS` degrades, doesn't depend** — reference once, immediately name the fallback.
- **Four required sections, in order:** `## Purpose`, `## Steps`, `## Safety` (a
  `Never:` list closing with the stop-and-ask condition), `## Verification`. Optional
  `## Rules` / `## Notes` / `## Artifacts` / `## Reference: …` may sit between them.
  Missing `## Safety` = destructive steps guarded by nothing.
- **Invariants bluntly stated; verification demands quoted command output**, never paraphrase.
- **Policy prose stays precise.** Write rules, instructions, skills, prompts, and
  agent definitions in concise standard English. The chat persona applies to user
  replies, not these artifacts; retain conditions, ordering, exceptions, and exact values.
- **Split into `references/` / `scripts/` only on genuine weight or third reuse** (YAGNI).
- **Hard size limits:** `name` ≤64 chars; `description` ≤1024 chars with no `<` or `>` (placeholders never belong there); `SKILL.md` body under 500 lines — past that, split.

### 13.1 The global `/sy-*` corpus — one registry, never a per-CLI list

Repo-local skills are separate from the machine-wide `/sy-*` corpus. Command behavior lives in
`_common/v_current/skills/<name>.md`; `LLM_COMMAND_DEPLOY_MAP` in `llm-common.js` owns
command inventory. Every CLI's `setup.js` reads that map via
`// SOURCE software/scripts/advanced/llm/llm-common.js`; keys are extension-less so one map
serves file- and folder-based CLIs. Deployment prunes stale shared skills only when their
`SKILL.md` files carry a Sy marker.

Upstream-backed bodies retain only local differences and name immutable provider resources through generated path tokens.
`software/tools/refresh-llm-upstream-skills.js` owns provider selections and pins; regenerate `software/metadata/llm-upstream-skills.common.js`, never edit it manually.
The shared `llm-upstream.common.js` deployer verifies exact bytes before publishing adapters and never executes downloaded code.
Provider revisions live outside discovery roots under the shared LLM home's `upstream/`; preserve their complete selected folders, licenses, and relative resources.
Read the shared adapter contract before applying upstream procedure. A dependency reference never grants wider execution or publication authority.

PR creation and promotion live in `_common/v_current/instructions-pr-workflow.md` → PR publication milestones, not separate creation skills.
Apply its three author states and existing publication authority; a writing component supplies prose, never permission to publish or merge.
Provider cache identity includes the selected-resource fingerprint as well as the upstream commit; preserve old snapshot folders rather than mutating them.

Review and babysitting rank explicit targets once and run in the foreground. Review visits each target once. Babysitting shares one configurable repair and CI wait deadline.
Preserve SQLite PR ledger history and per-PR memories. Treat legacy Markdown dispatcher ledgers as historical records, not live status. `git-functions.js` installs the `pr_ledger` CLI into `~/.local/bin` beside `list_prs`.
`sy-execute-plan` uses `sy-loop` for implementation and shared milestones for publication. Neither owns ad hoc PR watching.

Deploy = one physical copy plus symlinks: `deploySharedLLMSkills()` writes
`~/_extra/ai_llm/skills/<key>/SKILL.md` once, then links it into each folder in
`LLM_SKILL_LINK_FOLDERS` (`~/.claude/skills/<key>`, `~/.copilot/skills/<key>`,
`~/.config/opencode/skills/<key>` + commands mirror, `~/.agents/skills/<key>`,
plus shell wrappers). Gemini reads `~/.agents/skills` directly; no duplicate Gemini link is deployed.
Gemini setup removes same-named entries from `~/.gemini/skills` only when the canonical skill exists.
It unlinks duplicate symlinks, backs up real entries outside discovery, and preserves Gemini-only skills.

- **Per-skill links, never a folder symlink** — a wholesale link hijacks the
  destination and would destroy plugin/hand-authored skills on next deploy. The pass
  skips non-symlinks and prunes only its own stale links.
- **Never add a second list** — no command name in any per-CLI array/map/if/setup.js;
  per-CLI files hold shape differences only (filename vs folder), never which commands
  exist. Shared constants (`LLM_COMMAND_SOURCE_FOLDER`, `LLM_SKILL_MARKER(S)`,
  `readLLMCommandSource()`) are read, never re-declared.
- **Shell dispatchers have their own single registry: `_SY_LLM_SPECS`** in `_common/sy-commands.profile.bash`.
  The registry owns interactive/run arguments and separate native routes for both surfaces; read its field comments before editing.
  Add a CLI with one record; `_SY_SUPPORTED_LLMS` and `_SY_DEFAULT_LLM` derive from it.
  One registration loop creates `sy_llm_run_interactive__<name>`, `sy_llm_run_print__<name>`, and the CLI-pinned skill wrappers. Legacy `sy-<name>` and `sy-run-<name>` remain compatible.
  Keep CLI names inside the registry; `software/tests/syCommandsDispatcher*.spec.js` enforce this boundary.
- **`inline` is reserved and is the raw-prompt path.** Raw wrappers read no skill body; skill wrappers share the registry-driven execution helpers.
  Keep transport (`SY_SKILL_INLINE`) separate from execution (`SY_LLM_NON_INTERACTIVE`); both default to `0`.
  Run wrappers force non-interactive execution without forcing inline transport. Skip a deployed `sy-inline` skill with a warning to prevent recursion.
- **A native route is a claim about a binary — verify or leave empty.** Verify interactive and run routes independently.
  An empty route falls back to inline transport; an unverified slash route can silently send a skill name as ordinary prose.
  Read `llm.md` → Shell dispatchers for the current route matrix; do not duplicate version-specific evidence here.

### 13.2 Retired named agents

The PR worker personas are retired; `LLM_AGENT_DEPLOY_MAP` is empty.
Keep all prior worker names in `LLM_AGENT_RETIRED_NAMES` and retain `deploySharedLLMAgents()` in every client setup for cleanup.

- Preserve foreign files, folders, and symlinks. Remove client regular files only when their body carries a managed marker.
- Use the existing shared cleanup helpers; never remove an entire client agents folder.
- Shared skills select available workers by behavior, not retired names.
- Worker retirement does not remove the chat-style persona or its hooks.
- Destination and native-format metadata remain for cleanup compatibility; deployment details live in `llm.md`.

### 13.3 The shared LLM home folder — `~/_extra/ai_llm/`

Everything LLM tooling owns outside a checkout lives under one root, created by
`deploySharedLLMInstructions()` in `llm-common.js` (called by each CLI setup):

| Path                            | Holds                                                        |
| ------------------------------- | ------------------------------------------------------------ |
| `~/_extra/ai_llm/instructions/` | On-demand instruction files (`LLM_SHARED_INSTRUCTION_FILES`) |
| `~/_extra/ai_llm/skills/`       | ONE copy of every `/sy-*` skill (§13.1)                      |
| `~/_extra/ai_llm/agents/`       | Retired managed-agent artifacts; normally empty (§13.2)      |
| `~/_extra/ai_llm/plans/`        | Flat plan artifacts + sidecars                               |
| `~/_extra/ai_llm/pr_reviews/`   | Durable context for reviews of other people's PRs            |
| `~/_extra/ai_llm/pr_babysits/`  | Durable context for maintaining owned PRs                    |

- **Location decided in one place: `LLM_ROOT_FOLDER` in `software/bootstrap/common-env.sh`** —
  it alone reaches both surfaces (inlined into `run.sh`, re-exported into
  `~/.bash_syle_common`). Adding a shared var there is silently insufficient unless the
  hand-written export block in `run.sh` lists it too.
- **Consumers derive, never re-spell:** `${LLM_ROOT_FOLDER}` bash,
  `process.env.LLM_ROOT_FOLDER` node — read directly, **no `:-` / `||` default** (a
  default is a second declaration; unset means `run.sh` never ran and should fail visibly).
- **Deployed docs use `<<LLM_ROOT_FOLDER>>` placeholders**, resolved at deploy time by
  `resolveLLMDocPlaceholders()`; token name matches the env var exactly. Every deployed
  doc goes through `readLLMDocSource()` — never bare `readText` on a doc that ships.
  Repo-local docs (`AGENTS.md`, `docs/`, `llm.md`, `.agents/skills/*/SKILL.md`) keep
  literal paths; `<<SY_ROOT_FOLDER>>` comes from `COMMON_PLACEHOLDERS`.
- **Moving the folder = two edits:** the `LLM_ROOT_FOLDER` line plus a row in
  `LLM_LEGACY_FOLDERS` (with its own `destination`). Nothing auto-moves:
  `warnAboutLegacyLLMFolders()` prints a one-time warning naming the exact
  `rsync … && rm -rf`; never throws; empty leftovers ignored. The symlink-ownership
  helpers (`isSharedLLMArtifactTarget()`, `isUnderSharedLLMHome()`) match every root we
  have ever used on a path boundary, so pre-move dangling links stay recognized as ours.
- **The always-loaded block has a hard size budget:** keep shared `instructions.md` under 39,500 characters.
  Generated markers must also fit below the 40,000-character limit.
  Split a section rather than trim rules; custom appended work documents increase the final client file size separately.
  Conditional PR-workflow, debugging, testing, readability, review-guardrail, and performance rules live in
  `_common/v_current/instructions-{pr-workflow,debugging,testing,readability,review-guardrails,performance}.md`.
  - Reference split files as a backticked path, **never `@path`** (an `@`-import
    re-inflates the budget; `software/tests/llmInstructionsSplit.budget*.spec.js` enforce this boundary).
  - New split file = one `LLM_SHARED_INSTRUCTION_FILES` entry + a pointer in
    `instructions.md`. Never a per-CLI edit.
  - CLIs that can't read the shared folder get symlinks via
    `LLM_SHARED_INSTRUCTION_LINK_FOLDERS` (renamed to that folder's `suffix`, e.g.
    copilot's `.instructions.md` glob); non-symlink entries untouched. Claude/Gemini
    absent deliberately (they'd always-load and blow the budget).
  - `~persona.md` is the one split file also inlined back into `instructions.md` (BEGIN
    block filled by `make format_build_include`; `inlined: true` in
    `SPLIT_EXPECTATIONS`). `instructions.md` closes with a short **Persona Check**
    section — last thing read. It MUST also load last in opencode's ordered
    `instructions: [...]`: the `~` prefix sorts after every letter, and
    `getSharedLLMInstructionFilePaths()` forces it to the end
    (`LLM_PERSONA_INSTRUCTION_FILE`). Mid-list, the rule prose after it drowns the voice.

Persona mode resolution uses `_common/persona-runtime.common.js` and canonical `instructions-persona*.md` sources.
Default Caveman prose is grammatical; ultracave requires explicit activation.
OpenCode receives full active rules per request. Pi receives a hidden tail message and explicit post-compaction refresh.
Claude session and subagent hooks load full rules and prompt hooks resolve mode switches. Gemini loads mode context instead of a prompt reminder.
Copilot retains session-start reinforcement.
`LLM_PERSONA_REMINDER` remains the Copilot session-start reminder.
Restart clients after deployment; existing sessions retain loaded configuration.
These adapters reinforce instructions but do not guarantee model compliance.

**Work instructions and path-keyed blocks refresh on every deploy.** After upserting the common block, all five clients call `refreshPathKeyedBlocks()` in `llm-common.js`.
It discovers `~/.work_*_instructions.md` in lexical order and appends `Custom Work Prompt | ~/filename` HTML BEGIN/END blocks.
Existing blocks refresh in place, including sources already included under another label or expanded home path.
Unrelated user content and repository-owned blocks remain unchanged.
Missing, empty, non-file, outside-home, credential-shaped, or `.secret.` sources retain the old body and emit diagnostics.
Validate both requested and resolved paths before reading; symlinks cannot bypass these checks.
Invalid, duplicate, or reversed markers and source bodies containing their own delimiters also leave content unchanged.

Profile generation nests `Sy bashrc - autogenerated manged profile sources` inside `Sy bashrc - entry point` in `.bashrc`, immediately after the common-profile source command.
The `.bash_profile` delegation uses `Sy bash_profile - entry point`.
The cached list loads common, main profile, cache, then eligible `~/.work*.bash` files in lexical order; do not broaden core discovery to backup-matching globs.
`software/bootstrap/profile-sources.bash` owns `refresh_profiles` and `_PROFILE_REFRESH_INTERVAL_HOURS=8`.
Automatic refresh checks the block's successful-refresh epoch, not `.bashrc` modification time; fresh shells perform no work-file discovery.
Manual refresh bypasses age gating; regenerated lists apply to later shell starts without rerunning loaded scripts.
Refreshes exclude protected or control-character paths, validate candidate syntax, preserve unrelated content and permissions, serialize writers, and reject concurrent content changes before atomic replacement.
Both discovery paths use `safe_source` and exclude requested or resolved `.secret.` files.
These shell overlays are not instruction documents; source-once state must survive repeated startup definitions.
Do not add automatic migration or rename logic for legacy local work files.

After corpus changes, run focused instruction/skill registry and budget tests.
Deploy through every configured client after satisfying Secret Handling; full setup can access credential stores.
If approval is missing, report deployment blocked rather than editing generated global files.

The shared deployment command is:

```bash
./run --files="software/scripts/advanced/llm/claude/setup.js,software/scripts/advanced/llm/copilot/setup.js,software/scripts/advanced/llm/gemini/setup.js,software/scripts/advanced/llm/opencode/setup.js,software/scripts/advanced/llm/pi/setup.js"
```

Run twice: same count both runs, no `Removed prior Sy skill` lines on the second.
Renaming or deleting a command needs no name ledger; deployment prunes stale shared skills only when their `SKILL.md` files carry a Sy marker.

---

## 14. Working agreement

**Before you finish:**

- Document touched functions, constants, and types in the language's native style.
- Leave changed discoverable-script execution and idempotency checks to CI/CD for routine work.
  Manual scripts and profile partials use their own validation paths in §14.1.
  Report unavailable target-host checks explicitly; do not provision an unrelated host.
- Regenerate affected BEGIN/END blocks, CI binary lists, script indexes, and JSDoc output through their existing generators.
  Use `make format` when those changes require its full generation chain; keep unrelated generated churn out of commits.
- Choose checks, formatting, and commit-time validation from §14.1.
  Shared-instruction Markdown and its include directives follow §13.3 instead.
- Update this file when changing `software/index.js`, `run.sh`, `common-env.sh`, or `.github/actions/ci-build/action.yml`.
  Update `docs/editor-keybindings.md` for every keybinding change.

`run.sh` exports `IS_SETUP=0|1` during its pre-scan so emitted `.sh` scripts see the same
setup intent as Node. Its `node | tee | bash | tee` pipeline must preserve every
`PIPESTATUS` entry; otherwise a generated-shell failure becomes a false-success exit.
Before closeout, `run.sh` formats existing `~/.*.bash`, `~/.*.sh`, `~/.bashrc`, and `~/.bash_profile` files with `shfmt -w -i 2 -bn -sr` when available.
The same loop formats generated `.bash_syle`, `.bash_syle_common`, and `.bash_syle_cache` files through their configured path variables.
Unmatched globs and `.secret.` files are skipped.
Dry runs skip formatting. Formatting failures return nonzero without replacing an earlier pipeline failure.

### 14.1 Validation cadence — fast local gate, heavier suites in CI

Use the scope table below to select local checks; ordinary Markdown and shared guidance have separate validation paths.
For `build-main` triage, §14.2 overrides local reproduction and runtime-gate requirements unless the user explicitly requests local execution.
For routine, incremental code changes, run `make precommit` after the final edit and before each commit. It runs lint, formatting, tool-bundle builds, and Vitest's changed-test selection for uncommitted files.
Vitest selects tests through its module dependency graph, so it may miss tests whose relationship exists only through subprocesses, generated files, runtime configuration, or other indirect behavior.
Run `make precommit_full` for major changes, broad refactors, shared pipeline or common-tool changes, uncertain test relationships, or when complete default-unit coverage is needed. It runs the same non-test checks and every test in the default unit suite.
After each commit, run only fast, focused unit tests for changed behavior.

Both precommit targets use dot reporting and show console logs for failing tests.
`make test_unit` and `make validate` retain verbose reporting.
The default unit suite includes short isolated subprocess fixtures, but excludes `software/tests/integration/**`.
Audited native-process tests and browser checks run only through explicit integration targets, full validation, or CI.
CI/CD owns additional build, integration, profile, dry-run, and shellcheck suites.
Routine agent work must not run `make validate`; use it only for an explicit local request.

| Rung | Command                                                                 | Cost    | When                                            |
| ---- | ----------------------------------------------------------------------- | ------- | ----------------------------------------------- |
| 1    | `/bin/bash -n <file>.sh` / `node --check <file>.js`                     | instant | Right after editing one file                    |
| 2    | `npx vitest run --config vitest.config.js software/tests/<one>.spec.js` | ~1s     | After one file or one concern                   |
| 3    | `make precommit`; use `make precommit_full` for broad changes           | varies  | Routine default; full suite when scope warrants |
| 4    | `make validate`                                                         | minutes | Explicit local request only; otherwise CI       |

Rung 2 accepts several specs and a name filter, so one call covers a related group:

```bash
npx vitest run --config vitest.config.js software/tests/{presets,osDetection}.spec.js
npx vitest run --config vitest.config.js -t "should return defaults when BASHRC_RAW_ARGS is empty"
```

Validation by scope; use focused local checks and leave heavier suites to CI/CD:

| Touched                                                 | Required local checks                                                                                      |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| A `software/scripts/` script                            | Focused unit spec, then `make precommit`; installer execution is CI-owned                                  |
| `software/index.js`, `run.sh`, `bootstrap/`             | Focused specs, syntax checks, then `make precommit_full`; full integration gate is CI-owned                |
| A `.sh` / `.bash` / profile partial                     | `/bin/bash -n <file>`, focused specs, then `make precommit`; assembled profile checks are CI-owned         |
| BEGIN/END markers, `ci-binaries.json`, script indexes   | Regenerate affected sources; focused specs and `make precommit`; buildconfig checks are CI-owned           |
| `presets.jsonc`                                         | `npx vitest run --config vitest.config.js software/tests/presets.spec.js`, then `make precommit`           |
| Ordinary `.md` / project maps                           | Scoped formatting, link/source verification, and diff review; no runtime gate                              |
| Shared instructions / skills / their include directives | Focused registry/budget tests, scoped include regeneration where needed, and §13.3 deployment verification |

For `build-main` failures, follow §14.2.
For other CI failures, reproduce only that failure locally, fix it, and rerun `make precommit` before committing.

**Do not:**

- Edit generated output instead of the generator.
- Add a dependency, wrapper, or abstraction without a concrete caller (YAGNI).
- Introduce bash 4+ syntax — including `&>>` and any heredoc nested inside `$( ... )`.
  Confirm with `/bin/bash -n <file>`; a bare `bash -n` is Homebrew 5.x on macOS and
  will not catch it (§8).
- Delete a `function foo() {` header without removing its whole body. An orphaned body
  (stray `}`, unmatched `if`/`fi`) still parses as "almost function definitions" to a
  careless reader, but breaks `source ~/.bash_syle` at startup — caught by
  `profileShellSyntax` (§11), which is why every partial edit ends with `bash -n`.
- `console.log` in a JS script.
- Commit `.build/`, `dist/`, `coverage/`, or `software/types/` churn as hand-written work.

**Git:** branches are `<username>/<feature>`; PR titles are `[bashrc] <description>`.
Use **squash merges only** for PRs, never merge commits or rebase merges.
Sync feature branches by merging the resolved default branch; never rebase a shared feature branch.
Before an authorized default-branch push, use `git pull --rebase`, then fast-forward push.
This solo+bots repo normally uses direct default-branch pushes, but pushing still requires authorization.
For requested build/CI/test triage in this personal repository, work in the primary checkout on `main`; do not create a worktree or feature branch. Preserve unrelated changes, and do not push unless explicitly authorized.

`worktree_create <branch>` owns worktree creation, recovery, reuse, and branch-derived paths.
`git create-worktree <branch>` and `git worktree-path <branch>` are compatibility wrappers, not slot-based creators.
Canonical output is `$HOME/.worktrees/<owner>/<repo>/<sanitized-branch>`; stdout contains only the path.
`worktree_create --path-only <branch>` resolves the path without creating or indexing anything.
Preserve existing legacy worktree locations instead of moving them to match the new layout.

### 14.2 Upstream-first main-build triage

When asked to debug, fix, or triage `build-main` errors, inspect the latest upstream run before changing files.

- Read the failed jobs and their logs; record the run URL, commit SHA, failing tests, and first actionable errors.
- Target only failures reported by that run and changes necessary to address their verified causes.
- Do not run local builds, installers, test suites, snapshot-reset commands, `make precommit`, or `make validate` unless the user explicitly requests local execution.
  Review upstream evidence, source, and diffs instead; leave runtime verification to CI.
- For snapshot mismatches, inspect the source, generator, test setup, and upstream actual output before refreshing expectations.
  Refresh only failing expectations supported by that evidence; use a scoped reset only when local execution is authorized.
  Review every changed expectation for legitimate staleness rather than accepting regressions or unexplained hash changes.
- If reviewed snapshot updates fully explain the reported failures, stop there; do not change production code or expand the investigation.
- For genuine failures, fix the verified root cause rather than weakening assertions, adding retries, or resetting snapshots to hide it.
- Report exactly what changed and which checks were not run.
  A local edit is not proof of upstream success; report CI verification as pending until a new run confirms it.

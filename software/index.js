/**
 * @file software/index.js - Bootstrap & utility library for the bashrc software setup system.
 *
 * This file serves two purposes:
 * 1. **Utility library** - Provides shared functions (file I/O, text processing, network,
 *    platform detection, console output) that individual setup scripts depend on.
 * 2. **Bootstrap entry point** - When executed directly, discovers and orchestrates the
 *    execution of platform-specific setup scripts via bash pipelines.
 *
 * Individual scripts (software/scripts/*.js) are fetched and evaluated with this file
 * pre-loaded, giving them access to all exported utilities as globals.
 *
 * @module software/index
 */

/**
 * Parses a value to a trimmed string, defaulting to empty string.
 * @param {*} v - The value to parse
 * @returns {string} The trimmed string representation
 */
const parseString = (v) => (v || "").trim();

/**
 * Parses a value to an integer.
 * With 2 arguments: (v, defaultValue) - returns parsed int or defaultValue on failure.
 * With 3 arguments: (v, minValue, maxValue) - clamps result between min and max (defaultValue is minValue).
 * @param {*} v - The value to parse
 * @param {number} [defaultValueOrMin] - Fallback value (2 args) or minimum value (3 args)
 * @param {number} [maxValue] - Maximum value (only when 3 args are provided)
 * @returns {number}
 */
const parseInteger = function (v) {
  let defaultValue, minValue, maxValue;
  if (arguments.length === 3) {
    // 3 arguments: (v, minValue, maxValue)
    minValue = arguments[1];
    maxValue = arguments[2];
    defaultValue = minValue;
  } else {
    // 2 arguments: (v, defaultValue)
    defaultValue = arguments[1];
  }

  let parsed = parseInt(parseString(v)) || defaultValue;
  if (minValue !== undefined) {
    parsed = Math.max(parsed, minValue);
  }
  if (maxValue !== undefined) {
    parsed = Math.min(parsed, maxValue);
  }
  return parsed;
};

/**
 * Parses a value to a boolean. Recognizes "true" (case-insensitive) and "1".
 * @param {*} v - The value to parse
 * @returns {boolean}
 */
const parseBoolean = (v) => parseString(v).toLowerCase() === "true" || parseInteger(v, 0) === 1;

/**
 * Retrieves a runtime option by key. Checks command-line arguments first (--key=value or -key=value),
 * then falls back to process.env. Uses the provided parse function to coerce the value.
 * @param {string} optionKey - The option key to look up
 * @param {function} [parseFunc=parseString] - Parser function to apply to the raw value
 * @returns {*} The parsed option value
 */
const getRuntimeOption = (optionKey, parseFunc = parseString) => {
  // check CLI args first: --optionKey=value or -optionKey=value
  for (const arg of process.argv.slice(2)) {
    const match = arg.match(new RegExp(`^--?${optionKey}=(.*)$`));
    if (match) {
      return parseFunc(match[1]);
    }
  }
  // fallback to environment variable
  return parseFunc(process.env[optionKey] || "");
};

// --- Arg Parsing (from BASHRC_RAW_ARGS) ---

/**
 * Strips JSONC syntax extensions (line `//` comments, `/* *\/` block comments, and
 * trailing commas before `}` / `]`) from a text blob so the result is plain JSON
 * suitable for `JSON.parse`. Comment markers inside string literals are preserved
 * (the scanner tracks string state and respects backslash escapes).
 *
 * Dependency-free so registry, presets, and configuration reads also work before
 * node_modules exists. Comment removal preserves token boundaries.
 *
 * @param {string} text - Raw JSONC text
 * @returns {string} Equivalent text with comments and trailing commas removed
 * @throws {SyntaxError} When a block comment is unterminated; never includes input bytes.
 */
function stripJsoncComments(text) {
  let out = "";
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    const next = i + 1 < n ? text[i + 1] : "";
    if (c === '"') {
      // String literal — copy through verbatim, honoring backslash escapes so an
      // escaped quote (\") doesn't terminate the string early.
      out += c;
      i++;
      while (i < n) {
        const cc = text[i];
        out += cc;
        if (cc === "\\" && i + 1 < n) {
          out += text[i + 1];
          i += 2;
          continue;
        }
        i++;
        if (cc === '"') break;
      }
    } else if (c === "/" && next === "/") {
      // Line comment — skip to end-of-line.
      while (i < n && text[i] !== "\n" && text[i] !== "\r") i++;
      out += " ";
    } else if (c === "/" && next === "*") {
      // Block comment — skip to closing "*/".
      i += 2;
      while (i < n && !(text[i] === "*" && i + 1 < n && text[i + 1] === "/")) i++;
      if (i >= n) throw new SyntaxError("Unterminated JSONC block comment");
      i += 2;
      out += " ";
    } else {
      out += c;
      i++;
    }
  }
  // Remove trailing commas only outside strings; literal text such as ",}" is data.
  let result = "";
  let inString = false;
  let previous = "";
  for (let offset = 0; offset < out.length; offset++) {
    const character = out[offset];
    if (inString && character === "\\") {
      result += character + (out[++offset] || "");
      continue;
    }
    if (character === '"') inString = !inString;
    if (!inString && character === ",") {
      let nextOffset = offset + 1;
      while (/\s/.test(out[nextOffset] || "") && nextOffset < out.length) nextOffset++;
      if ((out[nextOffset] === "}" || out[nextOffset] === "]") && previous && !"[{,:".includes(previous)) continue;
    }
    result += character;
    if (!/\s/.test(character)) previous = character;
  }
  return result;
}

/**
 * Loads the presets map from the PRESETS_JSON env var (set by run.sh from software/metadata/presets.jsonc).
 * Each preset is a named bundle of either a direct `files[]` list and/or a `presets[]` list of
 * other preset names to compose recursively. The env var holds raw JSONC; we strip comments
 * and trailing commas before `JSON.parse` so the .jsonc file can carry inline documentation.
 * @returns {Record<string, { description?: string, files?: string[], presets?: string[] }>}
 */
function loadPresets() {
  const raw = process.env.PRESETS_JSON || "{}";
  try {
    const parsed = JSON.parse(stripJsoncComments(raw));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Recursively expands a preset into its full, flattened, deduplicated file list.
 * Walks `presets[]` references depth-first (referenced presets contribute their files
 * first, this preset's own `files[]` appended after) and detects cycles eagerly so a
 * misconfigured `presets.jsonc` (self-reference or A → B → A loops) fails fast at parse
 * time with a readable chain instead of recursing forever.
 *
 * Sub-preset references must match by exact name; explicit CLI wildcards do not
 * apply to entries inside `presets.jsonc`.
 *
 * @param {string} name - Canonical preset name to expand (already resolved against the map)
 * @param {Record<string, { description?: string, files?: string[], presets?: string[] }>} presetMap - Full preset map (from loadPresets)
 * @param {Set<string>} visited - Names currently on the resolution stack; passed through recursion to detect cycles
 * @param {string[]} [chain] - Ordered chain of preset names visited along the current path, used to render a useful error on cycle
 * @returns {string[]} Flattened, deduplicated file list (order: referenced presets first, then own files)
 * @throws {Error} When `name` is unknown, when a cycle is detected, or when a sub-preset reference points at an unknown name
 */
function expandPresetFiles(name, presetMap, visited = new Set(), chain = []) {
  const nextChain = [...chain, name];
  if (visited.has(name)) {
    throw new Error(
      `Preset cycle detected in presets.jsonc: ${nextChain.join(" -> ")}. ` +
        `A preset must not reference itself, directly or transitively.`,
    );
  }
  const preset = presetMap[name];
  if (!preset || typeof preset !== "object") {
    const ctx = chain.length ? ` (referenced from "${chain[chain.length - 1]}")` : "";
    throw new Error(`Unknown preset "${name}"${ctx}.`);
  }
  visited.add(name);
  const out = [];
  if (Array.isArray(preset.presets)) {
    for (const ref of preset.presets) {
      if (!ref || typeof ref !== "string") continue;
      const refFiles = expandPresetFiles(ref, presetMap, visited, nextChain);
      for (const f of refFiles) out.push(f);
    }
  }
  if (Array.isArray(preset.files)) {
    for (const f of preset.files) {
      if (f) out.push(f);
    }
  }
  visited.delete(name);
  // Dedup while preserving first-seen order so a file shared across multiple referenced
  // presets is run once at its earliest position.
  const seen = new Set();
  const dedup = [];
  for (const f of out) {
    if (!seen.has(f)) {
      seen.add(f);
      dedup.push(f);
    }
  }
  return dedup;
}

/**
 * Matches literal names case-insensitively, allowing stars only at either edge.
 * @param {string} value - Candidate name.
 * @param {string} selector - Exact name, prefix*, *suffix, *contains*, or *.
 * @returns {boolean} Whether the candidate matches; internal stars are invalid.
 */
function _matchesSelector(value, selector) {
  const leading = selector.startsWith("*");
  const trailing = selector.endsWith("*");
  const token = selector.replace(/^\*|\*$/g, "").toLowerCase();
  if (token.includes("*")) return false;
  const candidate = value.toLowerCase();
  if (leading && trailing) return candidate.includes(token);
  if (leading) return candidate.endsWith(token);
  if (trailing) return candidate.startsWith(token);
  return candidate === token;
}

/**
 * Resolves an exact, case-insensitive preset name without implicit substring matching.
 * @param {string} name - User-supplied literal preset name.
 * @param {Record<string, *>} presetMap - Known presets.
 * @returns {string|null} Canonical exact name, or null when absent.
 */
function _resolvePresetName(name, presetMap) {
  return Object.keys(presetMap).find((key) => key.toLowerCase() === name.toLowerCase()) || null;
}

/**
 * @typedef {{ keyword: string, mode: "files"|"presets", matches: string[] }} SelectorConfirmation
 * Multiple matches that require approval before script emission.
 */

/**
 * Parses the raw CLI arguments passed from run.sh via the BASHRC_RAW_ARGS env var.
 * Sets process.env variables (TEST_SCRIPT_FILES, IS_FORCE_REFRESH, etc.)
 * so that subsequent getRuntimeOption() calls pick them up.
 * Must be called before any getRuntimeOption() reads of flag env vars.
 * File/preset aliases accept `=value` or a separate value; edge stars opt into broader matching.
 * @returns {{ files: string, forceRefresh: boolean, refreshFiles: string, debug: boolean, dryrun: boolean, remove: boolean, skipPrompt: boolean, presets: string[], setup: boolean, bareArgs: string[], confirmations: SelectorConfirmation[] }}
 * @throws {Error} When selector values are missing or preset names are unknown or cyclic.
 */
function parseRawArgs() {
  const rawJson = process.env.BASHRC_RAW_ARGS || "[]";
  let args;
  try {
    args = JSON.parse(rawJson);
  } catch {
    args = [];
  }

  let files = "";
  let refreshFiles = "";
  let forceRefresh = false;
  let setup = false;
  let debug = false;
  let dryrun = false;
  let remove = false;
  /** @type {boolean} Explicit consent to every selector match, not unrelated prompts. */
  let skipPrompt = false;
  /** @type {string[]} Preset names or edge-wildcard selectors requested by the caller. */
  const presetRequests = [];
  /** @type {SelectorConfirmation[]} Multiple-match requests deferred until runner preflight. */
  const confirmations = [];
  /** @type {string[]} Canonical preset names actually expanded (one per request, in order). */
  const presets = [];
  /**
   * @type {string[]} Plain bare-arg names (no leading @, no file flag) — eligible for
   *   the script→preset fallback in `_resolveBareArgPresetFallback`. `--files=` values and
   *   preset-expanded files are NOT included; only those entries fall back to preset lookup
   *   when script resolution fails.
   */
  const bareArgs = [];

  for (let index = 0; index < args.length; index++) {
    let arg = args[index];
    // Normalize selector aliases once so every spelling shares value handling and validation.
    const selector = arg.match(/^-{1,2}(files?|presets?)(?:=|$)/);
    if (selector) {
      const flag = selector[1].startsWith("f") ? "--files=" : "--preset=";
      let value;
      if (arg.includes("=")) {
        value = arg.slice(arg.indexOf("=") + 1);
      } else {
        value = args[index + 1];
        if (value === undefined || !value.trim() || value.startsWith("-")) throw new Error(`${arg} requires a value.`);
        index++;
      }
      arg = `${flag}${value}`;
    }
    if (arg.startsWith("--files=")) {
      const val = arg.slice("--files=".length).trim();
      if (val) files = files ? `${files},${val}` : val;
    } else if (/^-?-refresh=/.test(arg)) {
      const val = arg.replace(/^-?-refresh=/, "").trim();
      if (val) {
        files = files ? `${files},${val}` : val;
        refreshFiles = refreshFiles ? `${refreshFiles},${val}` : val;
      }
      forceRefresh = true;
    } else if (/^-?-(force-refresh|force|f)$/.test(arg)) {
      forceRefresh = true;
    } else if (/^-?-presets?=/.test(arg)) {
      const val = arg.replace(/^-?-presets?=/, "").trim();
      if (val) {
        for (const name of val
          .split(/[,;\s]/)
          .map((s) => s.trim())
          .filter(Boolean)) {
          presetRequests.push(name.replace(/^@/, ""));
        }
      }
    } else if (/^-?-(setup|is-setup)$/.test(arg)) {
      setup = true;
    } else if (/^-?-(debug|D)$/.test(arg)) {
      debug = true;
    } else if (/^-?-(dryrun|dry-run)$/.test(arg)) {
      dryrun = true;
    } else if (/^-?-remove$/.test(arg)) {
      remove = true;
    } else if (/^-?-skip-prompt$/.test(arg)) {
      skipPrompt = true;
    } else if (/^-?-no-color$/.test(arg)) {
      process.env.NO_COLOR = "1";
    } else if (arg.startsWith("@")) {
      // The at-sign marker bypasses script lookup.
      const stripped = arg.slice(1).trim();
      if (stripped) presetRequests.push(stripped);
    } else if (!arg.startsWith("-")) {
      // Plain bare arg → tentatively a file (script-first priority). If script
      // resolution later returns not_found, `_resolveBareArgPresetFallback`
      // retries it as a preset.
      files = files ? `${files},${arg}` : arg;
      bareArgs.push(arg);
    }
  }

  // Expand presets last so explicit --files= and presets compose.
  // Files: union (preset files appended in order).
  // Literal names match exactly; explicit edge stars expand all matching names.
  if (presetRequests.length > 0) {
    const presetMap = loadPresets();
    const known = Object.keys(presetMap);
    for (const name of presetRequests) {
      const resolvedNames = name.includes("*")
        ? known.filter((key) => _matchesSelector(key, name))
        : [_resolvePresetName(name, presetMap)].filter(Boolean);
      if (resolvedNames.length === 0) {
        const list = known.length ? known.join(", ") : "(none defined)";
        throw new Error(`Unknown preset "${name}". Available presets: ${list}`);
      }

      if (resolvedNames.length > 1) confirmations.push({ keyword: name, mode: "presets", matches: resolvedNames });

      for (const resolvedName of resolvedNames) {
        // Track canonical names and reuse recursive expansion, including its cycle checks.
        presets.push(resolvedName);
        const expandedFiles = expandPresetFiles(resolvedName, presetMap);
        for (const f of expandedFiles) {
          if (f) files = files ? `${files},${f}` : f;
        }
      }
    }
  }

  if (files) process.env.TEST_SCRIPT_FILES = files;
  if (refreshFiles) process.env.REFRESH_FILES = refreshFiles;
  if (forceRefresh) process.env.IS_FORCE_REFRESH = "1";
  if (setup) process.env.IS_SETUP = "1";
  if (debug) process.env.IS_DEBUG = "1";
  if (dryrun) process.env.IS_DRY_RUN = "1";
  if (remove) process.env.IS_REMOVE_MODE = "1";
  // Propagate bare-arg list to downstream resolution (_resolveBareArgPresetFallback).
  // Only plain bare args (no leading `@`, no file flag) are fallback-eligible —
  // explicit flags stay strict so typos surface loudly.
  if (bareArgs.length > 0) process.env.BASHRC_BARE_ARGS = bareArgs.join(",");

  return {
    files,
    forceRefresh,
    refreshFiles,
    debug,
    dryrun,
    remove,
    skipPrompt,
    presets,
    setup,
    bareArgs,
    confirmations,
  };
}

/** @type {ReturnType<typeof parseRawArgs>} */
const _parsedArgs = parseRawArgs();

// --- Global Imports & Path Constants ---
process.env.TZ = "UTC";
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const { exec, execSync } = require("child_process");
/** @type {string} Base home directory path for the current user. Read from env var set by run.sh before any sudo runs. RHEL/Fedora sudoers has `always_set_home` which resets $HOME to /root even with `sudo -E`, and os.homedir() reads /etc/passwd which also returns /root. This custom env var survives sudo because sudoers only resets HOME, not arbitrary vars. Falls back to os.homedir() for non-run.sh contexts (tests, direct invocation). */
const BASE_HOMEDIR_LINUX = process.env.BASE_HOMEDIR_LINUX || process.env.HOME || os.homedir();

/** @type {string} Personal root folder — one visible folder under $HOME owning everything this setup creates for the user rather than for a tool (the custom-tweaks staging, tmux workspace configs, the LLM home). Declared once in `software/bootstrap/common-env.sh` as SY_ROOT_FOLDER and re-exported by run.sh into ~/.bash_syle_common, so bash and JS resolve the same path. Derive a subfolder from this; never write a second $HOME literal. Read DIRECTLY with no `||` default: the default belongs to the single declaration, and a second one here would keep resolving to a stale path long after the real root moved. Undefined means run.sh never ran, which throws at the first path.join — loudly, where you can see it. */
const SY_ROOT_FOLDER = process.env.SY_ROOT_FOLDER;

/** @type {string} Path to the main ~/.bash_syle profile file */
const BASH_SYLE_PATH = getRuntimeOption("BASH_SYLE_PATH");
/** @type {string} Path to the ~/.bash_syle_common shared config file */
const BASH_SYLE_COMMON_PATH = getRuntimeOption("BASH_SYLE_COMMON_PATH");
/** @type {string} Path to the ~/.bash_syle_cache dynamic-alias cache file (sourced last from the entry point) */
const BASH_SYLE_CACHE_PATH = getRuntimeOption("BASH_SYLE_CACHE_PATH");
/** @type {string} Path to the ~/.powershell_syle working copy of the PowerShell profile */
const POWERSHELL_SYLE_PATH = path.join(BASE_HOMEDIR_LINUX, ".powershell_syle");

/** @type {string} Target Node.js version for fnm to install */
const NODE_JS_VERSION = getRuntimeOption("NODE_JS_VERSION");
/** @type {string} Path to the fnm (Fast Node Manager) installation directory */
const FNM_DIR = getRuntimeOption("FNM_DIR");
/** @type {string} Path to the default Node.js binary managed by fnm */
const FNM_DEFAULT_NODE_PATH = getRuntimeOption("FNM_DEFAULT_NODE_PATH");
/** @type {string} Base URL for fetching raw files from the repo (e.g. GitHub raw content URL) */
const BASH_PROFILE_CODE_REPO_RAW_URL = getRuntimeOption("BASH_PROFILE_CODE_REPO_RAW_URL");
/** @type {string} GitHub owner of this repo and of personal repos (e.g. "synle"), set in common-env.sh */
const REPO_OWNER = getRuntimeOption("REPO_OWNER");
/** @type {string} GitHub repo identifier in "owner/repo" format */
const REPO_PATH_IDENTIFIER = getRuntimeOption("REPO_PATH_IDENTIFIER");
/** @type {string} Git branch name to fetch remote content from */
const REPO_BRANCH_NAME = getRuntimeOption("REPO_BRANCH_NAME");
/** @type {string} Hardcoded build output directory for writeBuildArtifact */
const BUILD_DIR = ".build";
/** @type {string} Comma-separated list of specific script files to run (empty for full run) */
const TEST_SCRIPT_FILES = getRuntimeOption("TEST_SCRIPT_FILES");
/** @type {boolean} When true, prints active OS detection flags at startup */
const SHOULD_PRINT_OS_FLAGS = getRuntimeOption("SHOULD_PRINT_OS_FLAGS", parseBoolean);
/** @type {boolean} When true, deletes and re-downloads resources before installing */
const IS_FORCE_REFRESH = getRuntimeOption("IS_FORCE_REFRESH", parseBoolean);
/** @type {boolean} When true, reads files from disk instead of fetching remotely. Auto-detected from CWD. */
const IS_LOCAL_REPO = fs.existsSync("software/index.js");
/** @type {boolean} When true, runs setup mode (bootstrap dependencies + software scripts) */
const IS_SETUP = getRuntimeOption("IS_SETUP", parseBoolean);
/** @type {boolean} When true, keeps temp scripts and shows retry commands in progress output */
const IS_DEBUG = getRuntimeOption("IS_DEBUG", parseBoolean);
/**
 * Checks whether ~/.bash_syle is missing or older than two weeks.
 * @returns {boolean} True when ~/.bash_syle is missing or older than two weeks
 */
function isBashSyleStale() {
  return isPathStale(BASH_SYLE_PATH);
}
/** @type {boolean} When true, shows what would change without writing any files or executing commands */
const IS_DRY_RUN = getRuntimeOption("IS_DRY_RUN", parseBoolean);
/** @type {boolean} When true, runs undoWork() to remove a script's config blocks instead of doWork() */
const IS_REMOVE_MODE = getRuntimeOption("IS_REMOVE_MODE", parseBoolean);
/** @type {Set<string>} Set of script basenames targeted for refresh (bypasses staleness checks) */
const REFRESH_FILES = new Set(
  getRuntimeOption("REFRESH_FILES")
    .split(/[,;\s]/)
    .map((s) => s.trim())
    .filter((s) => !!s),
);
/** @type {boolean} When true, bypasses staleness checks so isPathStale/isForceRefreshStale always return true. Set per-script by _runScripts via IS_REFRESH_MODE env var. */
const IS_REFRESH_MODE = getRuntimeOption("IS_REFRESH_MODE", parseBoolean);

/**
 * Checks whether a script file is targeted by --refresh=.
 * Matches against REFRESH_FILES by basename or full path.
 * @param {string} file - The script file path or basename to check
 * @returns {boolean} True if the file is in the refresh list
 */
function _isRefreshTarget(file) {
  if (REFRESH_FILES.has(file)) return true;
  const basename = path.basename(file);
  if (REFRESH_FILES.has(basename)) return true;
  for (const entry of REFRESH_FILES) {
    if (file.endsWith(entry) || basename === path.basename(entry)) return true;
  }
  return false;
}

/** @type {boolean} When true, indicates running in a CI environment (GitHub Actions sets CI=true automatically) */
const IS_CI = getRuntimeOption("CI", parseBoolean);
/** @type {boolean} When true, disables ANSI color codes in log output (follows no-color.org convention) */
const IS_NO_COLOR = getRuntimeOption("NO_COLOR", parseBoolean);
/** @type {string} Current system username (falls back to USER env var or "unknown") */
const CURRENT_USER = process.env.USER || process.env.USERNAME || "unknown";
/** @type {string} Hardcoded repo owner username, set in common-env.sh */
const REPO_USER_NAME = getRuntimeOption("REPO_USER_NAME") || "syle";
/** @type {string} Git global user email, resolved from git config at shell time via common-env.sh */
const REPO_USER_EMAIL = getRuntimeOption("REPO_USER_EMAIL");
/** @type {string} Full URL prefix for raw GitHub content (derived from BASH_PROFILE_CODE_REPO_RAW_URL) */
const REPO_PREFIX_URL = `${BASH_PROFILE_CODE_REPO_RAW_URL}/`;

/**
 * Constructs a GitHub raw content URL for a file in this repo.
 * Appends ?raw=1 to the blob URL so GitHub returns raw file content.
 * @param {string} filePath - Relative path within the repo (e.g. "software/bootstrap/setup.sh")
 * @returns {string} Full raw content URL
 */
function getGitHubRawUrl(filePath) {
  return `${REPO_PREFIX_URL}${filePath}?raw=1`;
}

/** @type {string} Temp directory for the current run (set by common-env.sh, e.g. /tmp/synle/bashrc/2026_03_24_14_00) */
const BASHRC_TEMP_DIR = getRuntimeOption("BASHRC_TEMP_DIR");
/** @type {string} Stable temp root (set by run.sh; prefers /tmp, falls back to mktemp-derived writable root) */
const BASHRC_TEMP_ROOT_DIR = getRuntimeOption("BASHRC_TEMP_ROOT_DIR") || "/tmp/synle/bashrc";
/** @type {string} Prefix for all temp script files written during execution (inside BASHRC_TEMP_DIR or BASHRC_TEMP_ROOT_DIR fallback) */
const TEMP_SCRIPT_PREFIX = BASHRC_TEMP_DIR ? `${BASHRC_TEMP_DIR}/sw_` : `${BASHRC_TEMP_ROOT_DIR}/sw_`;
/** @type {string} Path to the download asset metadata log file for tracking download status */
const DOWNLOAD_ASSET_METADATA_PATH = `${TEMP_SCRIPT_PREFIX}download_asset_metadata.log`;
/** @type {number} Console line break width for separator lines (default 80) */
const LINE_BREAK_COUNT = getRuntimeOption("LINE_BREAK_COUNT", (v) => parseInteger(v, 80));
/**
 * @type {number} Code print width for formatting (default 140).
 * KEEP IN SYNC with `--print-width 140` in the `format` script in package.json
 * — that value sets Prettier's wrap point, this one drives editor rulers and
 * the wordWrapColumn in vs-code.js / sublime-text.js, so when one changes the
 * other must too (otherwise Prettier-formatted files won't line up with the
 * editor ruler). Override at runtime via the PRINT_WIDTH_BREAK_COUNT env var.
 */
const PRINT_WIDTH_BREAK_COUNT = getRuntimeOption("PRINT_WIDTH_BREAK_COUNT", (v) => parseInteger(v, 140));

/**
 * Tracks the processing status of each script file during execution.
 * @type {Array<{file: string, path: string, script: string, tempFileCommand: string, status: 'success'|'error'|'skipped', fileMatchState: string|undefined, description: string, bundleLabel: string}>}
 */
const scriptProcessingResults = [];

/** @type {number} Auto-incrementing counter for bundle IDs (only used for multi-script bundles). */
let _bundleIdCounter = 0;

/** @type {{ file: string, isRefresh: boolean, pct: string, bundleLabel: string, fn: { doWork?: Function, undoWork?: Function } }[]} */
const _bundled_scripts = [];

/**
 * Registers a script into the bundle by executing its scope function and extracting doWork/undoWork.
 * @param {string} file - The script file path
 * @param {boolean} isRefresh - Whether this is a refresh target
 * @param {string} pct - Progress percentage string
 * @param {string} bundleLabel - Bundle label for logging
 * @param {() => { doWork?: Function, undoWork?: Function }} scopeFn - Callback that returns the script's exports
 */
function _registerBundledScript(file, isRefresh, pct, bundleLabel, scopeFn) {
  const fn = scopeFn() || {};
  _bundled_scripts.push({ file, isRefresh, pct, bundleLabel, fn });
}

/** @type {Record<string, Promise>} In-memory promise cache for cacheInMemory. */
const _inMemoryCache = {};

/**
 * Caches the result of an async callback in memory by key. Returns the cached value on subsequent calls with the same key.
 * On failure, clears the cache entry so the next call retries, and returns the fallback value.
 * @param {string} key - Cache key
 * @param {function(): Promise} fn - Async callback to execute on cache miss
 * @param {*} [fallback] - Value to return on error
 * @returns {Promise} Cached result or fallback on error
 */
async function cacheInMemory(key, fn, fallback) {
  if (!_inMemoryCache[key]) _inMemoryCache[key] = fn();
  try {
    const result = await _inMemoryCache[key];
    _resolvedCache[key] = result;
    return result;
  } catch (_) {
    delete _inMemoryCache[key];
    return fallback;
  }
}

/** @type {Record<string, *>} Resolved cache values for synchronous access via getCachedValue. */
const _resolvedCache = {};

/**
 * Synchronously retrieves a previously cached value from cacheInMemory. Returns undefined if not yet cached or resolved.
 * @param {string} key - Cache key to look up
 * @returns {*} The cached value, or undefined if not available
 */
function getCachedValue(key) {
  return _resolvedCache[key];
}

// --- Editor Configuration ---
/** @type {number} Default editor font size */
const DEFAULT_FONT_SIZE = 16;
/** @type {number} Editor font size (min 10, default 16). Override with FONT_SIZE env var */
const fontSize = getRuntimeOption("FONT_SIZE", (v) => parseInteger(v, DEFAULT_FONT_SIZE));
/**
 * @type {number} Editor tab / indentation size (default 2). Single source of
 * truth for indent width across the codebase. KEEP IN SYNC with:
 *   - `shfmt -i 2` in Makefile (shell-script formatter indent)
 *   - `--tab-width 2` (or the TAB_SIZE env var) in the `format` script in
 *     package.json (Prettier's indent — its default is also 2, but we set it
 *     explicitly so changing one value here propagates everywhere).
 *   - `EDITOR_CONFIGS.tabSize` below — consumed by vs-code.js, sublime-text.js,
 *     sublime-merge.js, zed.js (sets `editor.tabSize` / `tab_size`).
 * Override at runtime via the TAB_SIZE env var.
 */
const TAB_SIZE = getRuntimeOption("TAB_SIZE", (v) => parseInteger(v, 2));
/** @type {string} Editor font family (default 'Fira Code'). Override with FONT_FAMILY env var */
const fontFamily = getRuntimeOption("FONT_FAMILY") || "Fira Code";
/** @type {string} Editor font weight keyword (default 'bold'). Override with FONT_WEIGHT_KEYWORD env var */
const fontWeightKeyword = getRuntimeOption("FONT_WEIGHT_KEYWORD") || "bold";
/** @type {number} Editor font weight number (default 700). Override with FONT_WEIGHT_NUMBER env var */
const fontWeightNumber = getRuntimeOption("FONT_WEIGHT_NUMBER", (v) => parseInteger(v, 700));

/**
 * Editor configuration object containing font settings, tab size, max line length,
 * and ignore lists for files, folders, and binaries.
 * @type {Object}
 * @property {number} fontSize - Editor font size (min 10, default 16). Override with FONT_SIZE env var
 * @property {string} fontFamily - Editor font family (default 'Fira Code'). Override with FONT_FAMILY env var
 * @property {string} fontWeightKeyword - Editor font weight keyword (default 'bold'). Override with FONT_WEIGHT_KEYWORD env var
 * @property {number} fontWeightNumber - Editor font weight number (default 700). Override with FONT_WEIGHT_NUMBER env var
 * @property {number} tabSize - Editor tab/indentation size (min 2, default 2). Override with TAB_SIZE env var
 * @property {number} maxLineSize - Print/ruler column width in the editor (default 140)
 * @property {string[]} junkFiles - File patterns to delete during cleanup (macOS metadata, OS artifacts, patch rejects)
 * @property {string[]} junkDirs - Directory names to delete during cleanup (macOS/OS artifact directories)
 * @property {string[]} ignoredFiles - Glob patterns for files hidden from the editor (e.g. '*.exe', '.DS_Store')
 * @property {string[]} ignoredFolders - Directory names excluded from the editor file tree (e.g. 'node_modules', '.git')
 * @property {string[]} ignoredFoldersRegex - Regex patterns of folder paths to skip in shell file walking (used by bash-fzf)
 * @property {string[]} ignoredFilesRegex - Regex patterns ($-anchored) for files to exclude from the fuzzy picker
 * @property {string[]} textFilesRegex - Regex allowlist ($-anchored) for the fuzzy picker `text_files` mode
 */
const EDITOR_CONFIGS = {
  fontSize,
  fontFamily,
  fontWeightKeyword,
  fontWeightNumber,
  fontSizeDefaultFallback: DEFAULT_FONT_SIZE,
  fontFamilyDefaultFallback: "Courier New",
  /** Editor tab/indent size — see the TAB_SIZE constant above for the canonical
   *  cross-reference list (Makefile shfmt, Prettier, all editor scripts). */
  tabSize: TAB_SIZE,
  /** Print/ruler column width in the editor — see PRINT_WIDTH_BREAK_COUNT
   *  above for the canonical cross-reference list. */
  maxLineSize: PRINT_WIDTH_BREAK_COUNT,
  /** Terminal scrollback buffer size in lines @type {number} */
  terminalScrollback: 200000,
  /** Max depth for nested autocomplete tokens and cleanup searches @type {number} */
  maxNestedDepth: 3,
  /** Junk files to delete during cleanup (macOS metadata, OS artifacts, patch rejects) @type {string[]} */
  junkFiles: [
    "._*",
    ".AppleDouble",
    ".DS_Store",
    ".LSOverride",
    "*.Identifier",
    "*.orig",
    "*.rej",
    "Desktop.ini",
    "ehthumbs.db",
    "Icon?",
    "Thumbs.db",
  ],
  /** Junk directories to delete during cleanup @type {string[]} */
  junkDirs: [".Spotlight-V100", ".Trashes", ".fseventsd", "__MACOSX"],
  /**
   * File glob patterns hidden from the editor entirely (sidebar + search).
   * - Sublime Text: file_exclude_patterns (hidden from sidebar and Goto Anything)
   * - VS Code: files.exclude + search.exclude (hidden from sidebar and search)
   * - Zed: file_scan_exclusions (hidden from file scan)
   * - Shell: used by _fuzzy_list_all text_files mode (hardcoded fallback in bash-fzf.profile.bash)
   * @type {string[]}
   */
  ignoredFiles: [
    // OS junk
    "._*", // macOS resource fork files
    ".AppleDouble", // macOS AppleDouble files
    ".DS_Store", // macOS folder metadata
    ".LSOverride", // macOS Launch Services override
    ".Spotlight-*", // macOS Spotlight index
    ".Trashes", // macOS Trash metadata
    "Desktop.ini", // Windows folder config
    "ehthumbs.db", // Windows thumbnail cache
    "Thumbs.db", // Windows thumbnail cache

    // Editor/IDE artifacts
    "*.code-search", // VS Code search results
    "*.Identifier", // MSVC identifier file
    "*.sublime-workspace", // Sublime Text workspace state
    "*.suo", // Visual Studio user options
    "*.swp", // Vim swap file
    "*.bak_original", // Original config backups written by backupConfigFile()
    "*.bak_latest", // Latest config backups written by backupConfigFile()
    "*.bak_*", // Other named backup variants

    // Lint/build caches
    ".eslintcache", // ESLint cache
    "*.stylelintcache", // Stylelint cache
    "*.tsbuildinfo", // TypeScript incremental build cache

    // Source maps and minified
    "*.js.map", // JavaScript source map
    "*.map", // generic source map
    "*.min.js", // minified JavaScript

    // Lock files
    "bun.lockb", // Bun binary lock file
    "package-lock.json", // npm lock file
    "pnpm-lock.yaml", // pnpm lock file
    "yarn.lock", // Yarn lock file

    // VCS merge artifacts
    "*.orig", // merge original backup
    "*.rej", // patch reject file

    // Process files
    "*.pid", // process ID file
    "*.pid.lock", // process ID lock file

    // Python
    "*.egg", // Python egg package
    "*.egg-info", // Python egg metadata
    "*.py[cod]", // Python compiled/optimized/debug
    "*.pyc", // Python compiled bytecode
    "*.pyo", // Python optimized bytecode
    "*.seed", // Python seed file

    // Binary/compiled (hidden from sidebar and search)
    "*.7z", // 7-Zip archive
    "*.a", // static library (C/C++)
    "*.aac", // audio
    "*.apk", // Android package
    "*.avi", // video
    "*.bmp", // bitmap image
    "*.bz2", // bzip2 archive
    "*.class", // Java compiled class
    "*.db", // database file
    "*.dds", // DirectDraw Surface texture
    "*.deb", // Debian package
    "*.dll", // Windows dynamic library
    "*.dmg", // macOS disk image
    "*.doc", // Word document (legacy)
    "*.docx", // Word document
    "*.dylib", // macOS dynamic library
    "*.eot", // Embedded OpenType font
    "*.exe", // Windows executable
    "*.flac", // lossless audio
    "*.flv", // Flash video
    "*.gif", // animated/static image
    "*.gz", // gzip archive
    "*.heic", // Apple HEIF image
    "*.ico", // icon file
    "*.idb", // MSVC incremental linker database
    "*.jar", // Java archive
    "*.jpeg", // JPEG image
    "*.jpg", // JPEG image
    "*.lib", // Windows static library
    "*.mkv", // Matroska video
    "*.mov", // QuickTime video
    "*.mp3", // audio
    "*.mp4", // video
    "*.msi", // Windows installer
    "*.ncb", // MSVC IntelliSense database
    "*.o", // compiled object file (C/C++)
    "*.obj", // compiled object file (Windows)
    "*.ogg", // Ogg audio/video
    "*.pdb", // MSVC program database
    "*.pdf", // PDF document
    "*.png", // PNG image
    "*.ppt", // PowerPoint (legacy)
    "*.pptx", // PowerPoint
    "*.psd", // Photoshop document
    "*.rar", // RAR archive
    "*.rpm", // Red Hat package
    "*.sdf", // MSVC SQL Server Compact database
    "*.so", // Unix shared library
    "*.sqlite", // SQLite database
    "*.svg", // SVG image (often large/generated)
    "*.swf", // Shockwave Flash
    "*.tar", // tape archive
    "*.tga", // Targa image
    "*.tiff", // TIFF image
    "*.ttf", // TrueType font
    "*.wasm", // WebAssembly binary
    "*.wav", // uncompressed audio
    "*.webp", // WebP image
    "*.wmv", // Windows Media video
    "*.woff", // Web Open Font Format
    "*.woff2", // Web Open Font Format v2
    "*.xls", // Excel (legacy)
    "*.xlsx", // Excel
    "*.xz", // xz archive
    "*.zip", // ZIP archive
  ],
  /**
   * Folder names hidden from the editor entirely (sidebar + search).
   * - Sublime Text: folder_exclude_patterns (hidden from sidebar and Goto Anything)
   * - VS Code: files.exclude + search.exclude + files.watcherExclude (hidden from sidebar, search, and file watcher)
   * - Zed: file_scan_exclusions (hidden from file scan)
   * - Shell: used by _fuzzy_list_all folder filtering (hardcoded fallback in bash-fzf.profile.bash)
   * @type {string[]}
   */
  ignoredFolders: [
    ".angular", // Angular CLI cache
    ".astro", // Astro build cache
    ".bundle", // Ruby Bundler cache
    ".cache", // generic tool cache (eslint, prettier, etc.)
    ".docusaurus", // Docusaurus build cache
    ".ebextensions", // AWS Elastic Beanstalk config
    ".eggs", // Python setuptools eggs
    ".generated", // auto-generated code output
    ".git", // Git repository data
    ".gradle", // Gradle build cache (Java/Kotlin/Android)
    ".hg", // Mercurial repository data
    ".hypothesis", // Python Hypothesis test cache
    ".idea", // JetBrains IDE config (IntelliJ, WebStorm, PyCharm)
    ".mypy_cache", // Python mypy type checker cache
    ".next", // Next.js build output
    ".nox", // Python Nox test runner sessions
    ".nuxt", // Nuxt.js build output
    ".nx", // Nx monorepo cache
    ".parcel-cache", // Parcel bundler cache
    ".pnpm-store", // pnpm package store
    ".pytest_cache", // Python pytest cache
    ".ruff_*", // Python Ruff linter versioned caches
    ".ruff_cache", // Python Ruff linter cache
    ".sass-cache", // Sass/SCSS compiler cache
    ".serverless", // Serverless Framework build output
    ".svelte-kit", // SvelteKit build output
    ".svn", // Subversion repository data
    ".terraform", // Terraform providers and state
    ".tox", // Python Tox test runner environments
    ".turbo", // Turborepo build cache
    ".uv", // Python uv package manager cache
    ".venv", // Python virtual environment
    ".yarn", // Yarn Berry (v2+) cache and plugins
    "__pycache*", // Python bytecode cache (glob)
    "__pycache__", // Python bytecode cache
    "__pypackages__", // Python PDM local packages
    "bower_components", // Bower package dependencies (legacy)
    "build", // common build output directory
    "coverage", // test coverage reports
    "CVS", // CVS version control data
    "dist", // distribution/build output
    "htmlcov", // Python coverage.py HTML report
    "node_modules", // Node.js package dependencies
    "target", // Rust/Maven/Gradle build output
    "tmp", // temporary files
    "vendor", // Go/PHP vendored dependencies
    "venv", // Python virtual environment (alternate name)
    "webpack-dist", // Webpack build output
  ],
  /**
   * Regex patterns for folder paths to skip in shell file walking.
   * Curated subset of `ignoredFolders` — smaller, perf-tuned regex used by the
   * fuzzy file picker and the `filter_unwanted` pipe filter. Editor configs use
   * the broader `ignoredFolders` glob list above.
   * Used by:
   * - bash-fzf `filter_unwanted` (joined with `|` for `grep -v -E`)
   * - bash-fzf `_fuzzy_list_all` (passed as JSON to inline node BFS)
   * Emitted into the live profile by `software/scripts/advanced/fuzzy-patterns.js`.
   * @type {string[]}
   */
  ignoredFoldersRegex: [
    "\\.DS_Store",
    "\\.angular/", // Angular CLI cache
    "\\.cache/",
    "\\.git/",
    "\\.gradle/",
    "\\.hg/",
    "\\.idea/",
    "\\.ipynb_checkpoints/", // Jupyter auto-save
    "\\.mypy_cache/",
    "\\.next/",
    "\\.nuxt/",
    "\\.parcel-cache/",
    "\\.pyc",
    "\\.pytest_cache/",
    "\\.ruff_",
    "\\.sass-cache/",
    "\\.svelte-kit/", // SvelteKit build
    "\\.svn/",
    "\\.terraform/", // Terraform provider plugins / state
    "\\.tox/",
    "\\.turbo/",
    "\\.uv/",
    "\\.venv/",
    "\\.yarn/",
    "__pycache",
    "bower_components",
    "node_modules",
    "/build/",
    "/coverage/",
    "/cov/",
    "/DerivedData/", // Xcode build cache
    "/dist/",
    "/htmlcov/",
    "/out/",
    "/Pods/", // iOS CocoaPods
    "/target/",
    "/vendor/",
  ],
  /**
   * Regex patterns (anchored with `$` for filename suffixes) for files to exclude
   * from the fuzzy file picker.
   * Used by bash-fzf `_fuzzy_list_all` (paths/files modes).
   * Emitted into the live profile by `software/scripts/advanced/fuzzy-patterns.js`.
   * @type {string[]}
   */
  ignoredFilesRegex: [
    "\\.DS_Store$",
    "Thumbs\\.db$",
    "desktop\\.ini$",
    "\\.Spotlight-",
    "\\.Trashes$",
    "\\.fseventsd$",
    "\\.com\\.apple\\.",
    "\\.localized$",
    "\\.a$",
    "\\.class$",
    "\\.dll$",
    "\\.dylib$",
    "\\.exe$",
    "\\.lib$",
    "\\.o$",
    "\\.obj$",
    "\\.pyc$",
    "\\.pyo$",
    "\\.so$",
    "\\.swo$", // vim swap file (companion to .swp)
    "\\.swp$", // vim swap file
    "\\.bak_original$", // Original config backups written by backupConfigFile()
    "\\.bak_latest$", // Latest config backups written by backupConfigFile()
    "\\.bak_[^/]*$", // Other named backup variants (filename only)
    "\\.wasm$",
  ],
  /**
   * Regex allowlist (anchored with `$`) for the `text_files` mode of the fuzzy
   * file picker. Files whose name does not match any of these patterns are
   * filtered out. Covers extensions and well-known config filenames.
   * Used by bash-fzf `_fuzzy_list_all` (text_files mode).
   * Emitted into the live profile by `software/scripts/advanced/fuzzy-patterns.js`.
   * @type {string[]}
   */
  textFilesRegex: [
    "\\.bash$",
    "\\.c$",
    "\\.cfg$",
    "\\.clj$",
    "\\.cmake$",
    "\\.coffee$",
    "\\.conf$",
    "\\.cpp$",
    "\\.cs$",
    "\\.css$",
    "\\.csv$",
    "\\.dart$",
    "\\.diff$",
    "\\.dockerfile$",
    "\\.el$",
    "\\.elm$",
    "\\.env$",
    "\\.erl$",
    "\\.ex$",
    "\\.fish$",
    "\\.go$",
    "\\.graphql$",
    "\\.groovy$",
    "\\.h$",
    "\\.hpp$",
    "\\.hs$",
    "\\.html$",
    "\\.ini$",
    "\\.java$",
    "\\.js$",
    "\\.json$",
    "\\.jsonc$",
    "\\.jsx$",
    "\\.kt$",
    "\\.less$",
    "\\.lisp$",
    "\\.log$",
    "\\.lua$",
    "\\.m$",
    "\\.md$",
    "\\.mk$",
    "\\.ml$",
    "\\.nim$",
    "\\.nix$",
    "\\.php$",
    "\\.pl$",
    "\\.proto$",
    "\\.ps1$",
    "\\.py$",
    "\\.r$",
    "\\.rb$",
    "\\.rs$",
    "\\.rst$",
    "\\.sass$",
    "\\.scala$",
    "\\.scss$",
    "\\.sh$",
    "\\.sql$",
    "\\.svelte$",
    "\\.swift$",
    "\\.tcl$",
    "\\.tex$",
    "\\.tf$",
    "\\.toml$",
    "\\.ts$",
    "\\.tsx$",
    "\\.txt$",
    "\\.v$",
    "\\.vim$",
    "\\.vue$",
    "\\.xml$",
    "\\.yaml$",
    "\\.yml$",
    "\\.zig$",
    "\\.zsh$",
    "Dockerfile$",
    "Makefile$",
    "Rakefile$",
    "Gemfile$",
    "Vagrantfile$",
    "\\.gitignore$",
    "\\.gitattributes$",
    "\\.editorconfig$",
    "\\.eslintrc$",
    "\\.prettierrc$",
    "\\.babelrc$",
  ],
};

// --- Host Config ---
/**
 * Flattened array of IP-to-hostname entries loaded from .build/ip-address.config.hostnamesFlattened.
 * Populated at bootstrap time; empty array on failure.
 * @type {Array<*>}
 */
let HOME_HOST_NAMES = [];

/** Filename for the Windows-side staging copy of a WSL-prepared hosts file. */
const WINDOWS_HOSTS_STAGING_FILENAME = "hosts";

/**
 * Looks up the IP address for a given hostname from `software/metadata/ip-address.config`.
 * Returns the IP as a string, or `null` if the hostname is not found or the file cannot be read.
 * Generic, reusable across every script that needs to resolve a home-network host (zed.js,
 * llm/llm-common.js, etc.). Never throws — returns `null` on any I/O or parse failure.
 * @param {string} hostname - The hostname to look up (e.g. "my-desktop").
 * @returns {Promise<string|null>} The IP address associated with the hostname, or `null` if not found.
 */
async function getHomeIpAddress(hostname) {
  try {
    const content = await readText`software/metadata/ip-address.config`;
    for (const line of content.split("\n")) {
      const trimmed = line.split("#", 1)[0].trim();
      if (!trimmed) continue;
      const tokens = trimmed
        .split(/[\:,|]/gim)
        .map((s) => s.trim())
        .filter((s) => s);
      if (tokens.slice(1).some((n) => n === hostname)) return tokens[0];
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Lists every host in `software/metadata/ip-address.config` carrying a tag (a bare
 * `|`-separated token such as `OLLAMA_REMOTE`), in file order. Hosts are addressed by
 * tag, never by machine name, so code carries no hostname. Never throws — returns
 * `[]` on any I/O failure.
 * @param {string} tag - Exact tag token (e.g. "OLLAMA_REMOTE").
 * @returns {Promise<Array<{ip: string, hostname: string, tags: string[]}>>} Matching hosts;
 *   `hostname` is the first non-tag token on the line.
 */
async function getHomeHostsByTag(tag) {
  try {
    const content = await readText`software/metadata/ip-address.config`;
    const hosts = [];
    for (const line of content.split("\n")) {
      const trimmed = line.split("#", 1)[0].trim();
      if (!trimmed) continue;
      const [ip, ...rest] = trimmed
        .split(/[\:,|]/gim)
        .map((s) => s.trim())
        .filter((s) => s);
      if (!ip || !rest.includes(tag)) continue;
      const tags = rest.filter((t) => HOME_HOST_TAG_PATTERN.test(t));
      const hostname = rest.find((t) => !HOME_HOST_TAG_PATTERN.test(t)) || ip;
      hosts.push({ ip, hostname, tags });
    }
    return hosts;
  } catch {
    return [];
  }
}

/**
 * A tag token in ip-address.config: all-caps with underscores (`NO_SSH`, `ANDROID`,
 * `WINDOWS_REMOTE`, `OLLAMA_REMOTE`, `LM_STUDIO_REMOTE`). Hostnames are lowercase,
 * so they never match.
 * @type {RegExp}
 */
const HOME_HOST_TAG_PATTERN = /^[A-Z][A-Z0-9_]*$/;

/**
 * Loopback host shared by every tagged local LLM runtime — always the last entry of
 * `getTaggedLlmHosts()`, and the default when ip-address.config tags no remote server.
 * @type {{ip: string, hostname: string, tags: string[]}}
 */
const LOCAL_LLM_HOST = { ip: "127.0.0.1", hostname: "local", tags: [] };

/**
 * Every host a tagged local LLM runtime may use, default first: remote servers from
 * ip-address.config, then `127.0.0.1`. A remote carries `remoteTag` (a host tagged only
 * `defaultTag` counts too). The default carries `defaultTag` (at most one — the first
 * wins, with a warning, if several are tagged), else the first `remoteTag` in file
 * order, else `127.0.0.1`. Hosts are chosen by tag, never by hostname.
 *
 * @param {string} remoteTag - Tag marking a personal-network server, e.g. `OLLAMA_REMOTE`.
 * @param {string} defaultTag - Tag marking the preferred server, e.g. `OLLAMA_DEFAULT_SERVER`.
 * @returns {Promise<Array<{ip: string, hostname: string, tags: string[], isDefault: boolean, isLocal: boolean}>>}
 *   Default at index 0, `127.0.0.1` always last (and first when it is the only host).
 */
async function getTaggedLlmHosts(remoteTag, defaultTag) {
  const remotes = await getHomeHostsByTag(remoteTag);
  const defaults = await getHomeHostsByTag(defaultTag);
  if (defaults.length > 1) {
    log(`>> WARN ip-address.config: ${defaults.length} hosts tagged ${defaultTag}; using ${defaults[0].ip}`);
  }
  const all = [...remotes];
  for (const d of defaults) if (!all.some((h) => h.ip === d.ip)) all.push(d);
  const local = { ...LOCAL_LLM_HOST };
  const defaultIp = (defaults[0] || all[0] || local).ip;
  const ordered = [...all.filter((h) => h.ip === defaultIp), ...all.filter((h) => h.ip !== defaultIp), local];
  return ordered.map((h) => ({ ...h, isDefault: h.ip === defaultIp, isLocal: h === local }));
}

/** Loopback Ollama host, exposed for callers that need the legacy name. */
const OLLAMA_LOCAL_HOST = LOCAL_LLM_HOST;

/**
 * Every Ollama host this machine may use, default first. See {@link getTaggedLlmHosts}.
 * @returns {Promise<Array<{ip: string, hostname: string, tags: string[], isDefault: boolean, isLocal: boolean}>>}
 */
async function getOllamaHosts() {
  return getTaggedLlmHosts("OLLAMA_REMOTE", "OLLAMA_DEFAULT_SERVER");
}

/** Loopback LM Studio host, exposed for callers that need the runtime-specific name. */
const LM_STUDIO_LOCAL_HOST = LOCAL_LLM_HOST;

/**
 * Every LM Studio host this machine may use, default first. Hosts carrying
 * `LM_STUDIO_REMOTE` (or only `LM_STUDIO_DEFAULT_SERVER`) come from ip-address.config;
 * `127.0.0.1` is always appended. See {@link getTaggedLlmHosts}.
 * @returns {Promise<Array<{ip: string, hostname: string, tags: string[], isDefault: boolean, isLocal: boolean}>>}
 */
async function getLmStudioHosts() {
  return getTaggedLlmHosts("LM_STUDIO_REMOTE", "LM_STUDIO_DEFAULT_SERVER");
}

// --- OS Flags ---
/**
 * OS detection flags and script path mappings.
 *
 * Flags are set by software/bootstrap/common-env.sh based on platform detection and exported
 * as environment variables (e.g. `is_os_mac=1`). This section reads them into JS.
 *
 * Convention: each flag follows the pattern `is_os_<name>`, where `<name>` maps
 * directly to a folder under `software/scripts/<name>/` containing OS-specific scripts.
 *
 * Flag               | Env Variable          | Script Folder                     | Platforms
 * -------------------|-----------------------|-----------------------------------|------------------------------
 * is_os_mac          | is_os_mac=1           | software/scripts/mac/             | macOS (darwin)
 * is_os_ubuntu       | is_os_ubuntu=1        | software/scripts/ubuntu/          | Ubuntu, Debian, Mint
 * is_os_chromeos     | is_os_chromeos=1      | software/scripts/chromeos/        | ChromeOS
 * is_os_mingw64      | is_os_mingw64=1       | software/scripts/mingw64/         | MSYS2 / Cygwin / MinGW64
 * is_os_android_termux | is_os_android_termux=1 | software/scripts/android_termux/ | Android Termux
 * is_os_arch_linux   | is_os_arch_linux=1    | software/scripts/arch_linux/      | Arch Linux, SteamOS
 * is_os_steamos      | is_os_steamos=1       | software/scripts/steamos/         | SteamOS
 * is_os_redhat       | is_os_redhat=1        | software/scripts/redhat/          | Fedora, RHEL, CentOS, Rocky
 * is_os_windows       | is_os_windows=1        | software/scripts/windows/         | Windows (WSL /mnt/c detected)
 * is_os_wsl          | is_os_wsl=1           | software/scripts/wsl/             | Windows Subsystem for Linux
 *
 * Flags without a script folder are still used for conditional logic in individual scripts
 * (e.g. `exitIfUnsupportedOs()`, platform-specific file paths).
 *
 * OS_SCRIPT_PATHS is built dynamically: for each `is_os_*` env var, the corresponding
 * `software/scripts/<name>/` path is added as [flagValue, folderPath].
 * This is used by getSoftwareScriptFiles() to exclude non-matching OS folders.
 */

/** @type {Array<[boolean, string]>} OS flag values paired with their script folder paths */
const OS_SCRIPT_PATHS = [];
Object.keys(process.env)
  .filter((envKey) => envKey.indexOf("is_os_") === 0)
  .forEach((envKey) => {
    global[envKey] = getRuntimeOption(envKey, parseBoolean);
    const scriptPath = `software/scripts/${envKey.replace("is_os_", "")}`;
    OS_SCRIPT_PATHS.push([global[envKey], scriptPath]);
  });

// Explicit const declarations so tsc emits these in the .d.ts (see table above)
/** @type {boolean} macOS (darwin) */ const is_os_mac = !!global.is_os_mac;
/** @type {boolean} Ubuntu, Debian, Mint */ const is_os_ubuntu = !!global.is_os_ubuntu;
/** @type {boolean} ChromeOS */ const is_os_chromeos = !!global.is_os_chromeos;
/** @type {boolean} MSYS2 / Cygwin / MinGW64 */ const is_os_mingw64 = !!global.is_os_mingw64;
/** @type {boolean} Android Termux */ const is_os_android_termux = !!global.is_os_android_termux;
/** @type {boolean} Arch Linux, SteamOS */ const is_os_arch_linux = !!global.is_os_arch_linux;
/** @type {boolean} SteamOS */ const is_os_steamos = !!global.is_os_steamos;
/** @type {boolean} Fedora, RHEL, CentOS, Rocky */ const is_os_redhat = !!global.is_os_redhat;
/** @type {boolean} Windows (WSL /mnt/c detected) */ const is_os_windows = !!global.is_os_windows;
/** @type {boolean} Windows Subsystem for Linux */ const is_os_wsl = !!global.is_os_wsl;

// --- Machine Profile ---
/** @type {boolean} Managed/work profile; detected for macOS by common-env.sh, with `_IS_WORK_PROFILE_OVERRIDE` as an escape hatch */
const is_work_profile = getRuntimeOption("is_work_profile", parseBoolean);
global.is_work_profile = is_work_profile;

// --- GUI / Display Flags ---
/**
 * Display-surface flags, the JS half of the single detection source.
 *
 * `_detect_gui_flags()` in software/bootstrap/common-env.sh is the ONLY place that
 * inspects $DISPLAY / $WAYLAND_DISPLAY / $SSH_CONNECTION / $SSH_CLIENT. It runs from
 * ~/.bash_syle_common on every shell start and exports these three 0/1 env vars, so
 * bash (`((is_gui))`) and node (the consts below) always agree on the same verdict.
 *
 * Flag           | True when
 * ---------------|--------------------------------------------------------------
 * is_gui         | Any GUI surface exists — mac/windows always, elsewhere X11 or
 *                | Wayland. Zero inside an ssh session. Gate GUI app installs on this.
 * is_gui_x11     | An X11 server is reachable (also XWayland, WSLg, Termux:X11).
 * is_gui_wayland | A Wayland compositor is reachable.
 *
 * Read through getRuntimeOption so a run can be forced either way for testing:
 * `./run --setup --is_gui=0` rehearses a headless install on a GUI box.
 */
/** @type {boolean} A GUI display surface is available (mac/windows always; elsewhere needs X11 or Wayland; never over ssh) */
const is_gui = getRuntimeOption("is_gui", parseBoolean);
/** @type {boolean} An X11 server is reachable ($DISPLAY set) — also true for XWayland, WSLg and Termux:X11 */
const is_gui_x11 = getRuntimeOption("is_gui_x11", parseBoolean);
/** @type {boolean} A Wayland compositor is reachable ($WAYLAND_DISPLAY set) */
const is_gui_wayland = getRuntimeOption("is_gui_wayland", parseBoolean);
global.is_gui = is_gui;
global.is_gui_x11 = is_gui_x11;
global.is_gui_wayland = is_gui_wayland;

// --- System Classification (battery / gaming / GPU) ---
/**
 * System flags, the JavaScript half of the single detection source in
 * software/bootstrap/common-env.sh. run.sh bakes the resolved values into
 * ~/.bash_syle_common, so bash and node read the same verdict.
 *
 * Flag                | Meaning
 * --------------------|-----------------------------------------------------------
 * is_system_laptop    | A battery was found (macOS pmset, Linux sysfs, Windows CIM).
 * is_system_desktop   | No battery found — inverse of is_system_laptop.
 * is_system_gaming    | CachyOS was detected; all other operating systems are false.
 * is_system_gpu       | An NVIDIA, AMD, or Apple Silicon GPU was found.
 * system_gpu_vram_mib | Largest GPU's VRAM in MiB (Apple Silicon: 2/3 of unified
 *                     | memory). 0 when no GPU, or when VRAM is unreadable.
 *
 * Hardware values use getRuntimeOption, so `./run --system_gpu_vram_mib=8192`
 * rehearses a smaller card. Gaming classification comes only from the CachyOS OS detector.
 */
/** @type {boolean} A battery was detected (laptop / handheld) */
const is_system_laptop = getRuntimeOption("is_system_laptop", parseBoolean);
/** @type {boolean} No battery was detected (desktop / server) */
const is_system_desktop = getRuntimeOption("is_system_desktop", parseBoolean);
/** @type {boolean} CachyOS was detected as a gaming system */
const is_system_gaming = process.env.is_system_gaming === "1";
/** @type {boolean} A usable GPU (NVIDIA, AMD, or Apple Silicon) was detected */
const is_system_gpu = getRuntimeOption("is_system_gpu", parseBoolean);
/** @type {number} Largest GPU's VRAM in MiB; 0 when absent or unreadable. Clamped to [0, 1 TiB]. */
const system_gpu_vram_mib = getRuntimeOption("system_gpu_vram_mib", (v) => parseInteger(v, 0, 1048576));
global.is_system_laptop = is_system_laptop;
global.is_system_desktop = is_system_desktop;
global.is_system_gaming = is_system_gaming;
global.is_system_gpu = is_system_gpu;
global.system_gpu_vram_mib = system_gpu_vram_mib;

// --- CPU Arch Detection ---
/**
 * Maps a Node `process.arch` value onto the arch spelling used by `uname -m`
 * and by release asset names. Anything not listed passes through unchanged.
 * @type {Record<string, string>}
 */
const NODE_ARCH_TO_NATIVE_ARCH = {
  arm64: "arm64",
  x64: "x86_64",
  ia32: "i386",
};

/** @type {string|null} Memoized getNativeArch() result — CPU arch cannot change mid-run. */
let _nativeArchCache = null;

/**
 * Pure resolver behind getNativeArch(). Decides the machine's REAL CPU arch from a set of
 * already-collected probes, so the decision table is unit-testable without any hardware.
 *
 * Why it can't just read `process.arch`: on Apple Silicon every process started by an
 * Intel binary runs translated under Rosetta 2, and a translated process reports x86_64
 * from `uname -m`, `os.arch()`, and `process.arch` alike. Picking a download that way
 * hands an arm64 Mac the Intel build (the `Display.DJ_<ver>_x64.dmg` instead of
 * `Display.DJ_<ver>_aarch64.dmg` bug), which then runs translated forever.
 *
 * Mac decision order, most authoritative first:
 *   1. `hw.optional.arm64` — the kernel's own answer about the silicon. Rosetta does not
 *      fake it, so "1" is proof of Apple Silicon and "0" is proof of Intel.
 *   2. An arm64 node build — an arm64 binary cannot run on Intel hardware at all.
 *   3. `sysctl.proc_translated` = 1 — Rosetta 2 exists only on Apple Silicon, so being
 *      translated is itself proof of arm64 hardware.
 *   4. An Intel CPU brand string — only an Intel Mac reports one.
 *   5. Unknown → arm64. Every Mac Apple still ships is Apple Silicon, and an arm64 asset
 *      on the (long-discontinued) Intel Mac that somehow blocked every probe above fails
 *      loudly at install time, whereas the reverse silently installs a translated app.
 *
 * Off macOS there is no translation layer to lie about the arch, so `process.arch` wins.
 *
 * @param {object} probe - Collected arch probes
 * @param {boolean} probe.isMac - True when running on macOS
 * @param {string} [probe.processArch] - `process.arch` of the running node (arm64, x64, ...)
 * @param {string} [probe.armHardware] - `sysctl -n hw.optional.arm64` output ("1", "0", or "" when unreadable)
 * @param {string} [probe.translated] - `sysctl -n sysctl.proc_translated` output ("1" under Rosetta 2)
 * @param {string} [probe.cpuBrand] - `sysctl -n machdep.cpu.brand_string` output
 * @returns {string} The machine's native arch spelled uname-style ("arm64", "x86_64", ...)
 */
function resolveNativeArch({ isMac, processArch, armHardware, translated, cpuBrand }) {
  /** @type {string} process.arch translated into uname spelling. */
  const fromProcess = NODE_ARCH_TO_NATIVE_ARCH[processArch] || processArch || "";

  if (!isMac) return fromProcess;

  if (armHardware === "1") return "arm64";
  if (armHardware === "0") return "x86_64";
  if (fromProcess === "arm64") return "arm64";
  if (translated === "1") return "arm64";
  if (/\bintel\b/i.test(cpuBrand || "")) return "x86_64";
  return "arm64";
}

/**
 * Returns the machine's real CPU arch — the JS mirror of bash `get_native_arch`.
 * Memoized: the answer is a property of the hardware and cannot change mid-run.
 *
 * Use this (never `process.arch` / `os.arch()`) to pick a download for the current
 * machine. See resolveNativeArch() for the decision table and the Rosetta 2 rationale.
 * @returns {string} "arm64", "x86_64", or whatever `process.arch` reports off macOS
 */
function getNativeArch() {
  if (_nativeArchCache) return _nativeArchCache;

  /** @type {object} Probes for resolveNativeArch — the sysctl trio is macOS-only. */
  const probe = { isMac: !!is_os_mac, processArch: process.arch, armHardware: "", translated: "", cpuBrand: "" };
  if (probe.isMac) {
    probe.armHardware = _readSysctl("hw.optional.arm64");
    probe.translated = _readSysctl("sysctl.proc_translated");
    probe.cpuBrand = _readSysctl("machdep.cpu.brand_string");
  }

  _nativeArchCache = resolveNativeArch(probe);
  if (
    probe.isMac &&
    probe.armHardware !== "1" &&
    probe.armHardware !== "0" &&
    _nativeArchCache !== NODE_ARCH_TO_NATIVE_ARCH[probe.processArch]
  ) {
    log(`>> Could not read hw.optional.arm64 — assuming ${_nativeArchCache} (process reports ${probe.processArch})`);
  }
  return _nativeArchCache;
}

/**
 * Reads a single sysctl value, returning "" when the key does not exist (Intel Macs have
 * no hw.optional.arm64 oid, and `sysctl` exits non-zero for an unknown key).
 * @param {string} key - The sysctl key (e.g. "hw.optional.arm64")
 * @returns {string} The trimmed value, or "" when unreadable
 */
function _readSysctl(key) {
  try {
    return execBashSync(`sysctl -n ${key} 2> /dev/null`);
  } catch (e) {
    return "";
  }
}

/**
 * Decides whether a `file -L <binary>` description describes a Mach-O binary with NO slice
 * for the given native arch — i.e. an Intel-only build sitting on Apple Silicon. JS mirror
 * of bash `binary_arch_mismatch`.
 *
 * Universal binaries list every slice they contain, so they never mismatch. Anything that
 * is not Mach-O (a shell/node launcher script, an unreadable path, an ELF binary) is
 * arch-independent as far as we're concerned and reports no mismatch.
 * @param {string} fileDescription - Output of `file -L <path>`
 * @param {string} nativeArch - The machine's native arch from getNativeArch()
 * @returns {boolean} True when the binary has no slice for nativeArch
 */
function isMachOArchMismatch(fileDescription, nativeArch) {
  if (!fileDescription || !nativeArch) return false;
  if (fileDescription.indexOf("Mach-O") === -1) return false;
  return fileDescription.indexOf(nativeArch) === -1;
}

/**
 * List of OS flags considered limited-support platforms. Scripts calling
 * `exitIfLimitedSupportOs()` will exit early when running on any of these.
 * @type {string[]}
 */
const LIMITED_SUPPORT_OSES = (process.env.LIMITED_SUPPORT_OSES || "").split(",").filter(Boolean);

/** @type {boolean} When true, the current OS supports advanced profile features (any is_os_* flag set and not in LIMITED_SUPPORT_OSES). */
const IS_ADVANCED_PROFILE_ENABLED =
  Object.keys(process.env).some((k) => k.indexOf("is_os_") === 0 && global[k]) && LIMITED_SUPPORT_OSES.every((k) => !global[k]);

/** @type {string} WSL path to Windows Program Files (64-bit) */
const BASE_PROGRAM_FILES_WINDOW = "/mnt/c/Program Files";
/** @type {string} WSL path to Windows Program Files (32-bit). Edge and many older Chrome installs live here. */
const BASE_PROGRAM_FILES_X86_WINDOW = "/mnt/c/Program Files (x86)";

/**
 * Resolves OS_KEY based on current platform flags.
 * @param {object} keys - Object with { windows, mac, linux } key values
 * @returns {string} The resolved OS key
 */
function resolveOsKey(keys) {
  if (is_os_mac) return keys.mac;
  if (is_os_windows) return keys.windows;
  return keys.linux;
}

/**
 * @type {boolean} True when a Chromium-based browser (Chrome, Brave, Edge, Chromium) is installed.
 * Windows branch probes 64-bit Program Files, 32-bit Program Files (x86), AND per-user installs
 * under %LOCALAPPDATA%. Brave/Chrome default installers are per-user (no admin) so checking only
 * "Program Files" silently misses them — that's the bug this branch guards against.
 */
const hasChromiumBrowser = resolveOsKey({
  mac: () =>
    pathExists("/Applications", /^Google Chrome\.app$/) ||
    pathExists("/Applications", /^Brave Browser\.app$/) ||
    pathExists("/Applications", /^Microsoft Edge\.app$/),
  windows: () => {
    const chromiumSubPaths = ["Google/Chrome", "BraveSoftware/Brave-Browser", "Microsoft/Edge"];
    // System-wide installs (Program Files / Program Files (x86))
    for (const root of [BASE_PROGRAM_FILES_WINDOW, BASE_PROGRAM_FILES_X86_WINDOW]) {
      for (const sub of chromiumSubPaths) {
        if (pathExists(`${root}/${sub}`, /Application/)) return true;
      }
    }
    // Per-user installs under {WindowsUserHome}/AppData/Local — wrapped because
    // getWindowAppDataLocalUserPath() throws when getWindowUserBaseDir() returns undefined
    // (no resolvable Windows host from WSL).
    try {
      const localAppData = getWindowAppDataLocalUserPath();
      if (localAppData) {
        for (const sub of chromiumSubPaths) {
          if (pathExists(`${localAppData}/${sub}`, /Application/)) return true;
        }
      }
    } catch (e) {
      // No Windows host reachable — fall through.
    }
    return false;
  },
  linux: () =>
    pathExists("/usr/bin", /^google-chrome$/) ||
    pathExists("/usr/bin", /^brave-browser$/) ||
    pathExists("/usr/bin", /^brave/) ||
    pathExists("/usr/bin", /^microsoft-edge$/) ||
    pathExists("/usr/bin", /^chromium$/) ||
    pathExists("/usr/bin", /^chromium-browser$/),
})();

// --- Formatting Constants ---
/** @type {string} Hash-character line break for section separators (e.g. "####...####") */
const LINE_BREAK_HASH = "".padStart(LINE_BREAK_COUNT, "#");
/** @type {string} Slash-character line break for section separators (e.g. "////...////") */
const LINE_BREAK_SLASH = "".padStart(LINE_BREAK_COUNT, "/");
/** @type {string} Equal-character line break for section separators (e.g. "====...====") */
const LINE_BREAK_EQUAL = "".padStart(LINE_BREAK_COUNT, "=");
/** @type {number} Max depth for __nested_*__ autocomplete tokens (fd --max-depth / find -maxdepth). */
const MAX_NESTED_DEPTH = EDITOR_CONFIGS.maxNestedDepth;

// BEGIN software/common.js
/** Core shared constants and block-manipulation utilities (replaceBlock, appendTextBlock, etc.). Inlined into index.js via BEGIN/END markers. */
/** @type {string} Opening delimiter for managed text blocks */
const TEXT_BLOCK_START_MARKER = "BEGIN";
/** @type {string} Closing delimiter for managed text blocks */
const TEXT_BLOCK_END_MARKER = "END";
/** @type {string} Short-form combined marker prefix (e.g. "# BEGIN/END key" or "# BEGIN/END - key") */
const TEXT_BLOCK_SHORT_MARKER = `${TEXT_BLOCK_START_MARKER}/${TEXT_BLOCK_END_MARKER}`;
/** @type {string} Alternate short-form marker keyword (e.g. "# BLOCK key" or "# BLOCK - key") */
const TEXT_BLOCK_ALIAS_MARKER = "BLOCK";
/** @type {string} Runtime source-include marker keyword (e.g. "# SOURCE path/to/file.bash" or "# SOURCE - path/to/file.bash"). Ignored by build-include, resolved at runtime by ~cleanup.js. */
const TEXT_BLOCK_SOURCE_MARKER = "SOURCE";
/** @type {string} Opening delimiter for source-include blocks (e.g. "# SOURCE_BEGIN path/to/file.bash"). Persists across runs so content is always re-fetched. */
const TEXT_BLOCK_SOURCE_START_MARKER = "SOURCE_BEGIN";
/** @type {string} Closing delimiter for source-include blocks (e.g. "# SOURCE_END path/to/file.bash"). */
const TEXT_BLOCK_SOURCE_END_MARKER = "SOURCE_END";

/**
 * Expand short-form markers into long-form BEGIN/END pairs.
 * Supported forms: "# BEGIN/END key", "# BEGIN/END - key", "# BLOCK key", "# BLOCK - key".
 * The dash separator is optional and surrounding whitespace around it is flexible.
 * @param {string} content - The text content to expand
 * @param {string} commentPrefix - Comment prefix (e.g. '#', '//')
 * @param {string} [commentSuffix=''] - Comment suffix
 * @returns {string} Content with short-form markers expanded to BEGIN/END pairs
 */
function _expandShortFormMarkers(content, commentPrefix, commentSuffix = "") {
  const escaped = commentPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedSuffix = commentSuffix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const keywords = `${TEXT_BLOCK_SHORT_MARKER}|${TEXT_BLOCK_ALIAS_MARKER}`;
  const pattern = new RegExp(`${escaped} (?:${keywords})\\s+[^a-zA-Z0-9]*([^\\r\\n]+?)\\s*${escapedSuffix}$`, "gm");
  return content.replace(pattern, (_, key) => {
    const begin = `${commentPrefix} ${TEXT_BLOCK_START_MARKER} ${key}${commentSuffix}`;
    const end = `${commentPrefix} ${TEXT_BLOCK_END_MARKER} ${key}${commentSuffix}`;
    return `${begin}\n${end}`;
  });
}

/**
 * Expand SOURCE markers into SOURCE_BEGIN/SOURCE_END pairs and collect the referenced file paths.
 * Also collects file paths from existing SOURCE_BEGIN/SOURCE_END blocks so content is always re-fetched.
 * SOURCE markers are runtime-only includes (ignored by build-include, resolved at runtime).
 * @param {string} content - The text content to expand
 * @param {string} commentPrefix - Comment prefix (e.g. '#', '//')
 * @param {string} [commentSuffix=''] - Comment suffix
 * @returns {{ content: string, sourceFiles: string[] }} Expanded content and list of source file paths
 */
function _expandSourceMarkers(content, commentPrefix, commentSuffix = "") {
  const escaped = commentPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedSuffix = commentSuffix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  // Step 1: Expand short-form "# SOURCE path" into "# SOURCE_BEGIN path\n# SOURCE_END path"
  const shortPattern = new RegExp(`${escaped} ${TEXT_BLOCK_SOURCE_MARKER}\\s+.*?(\\S+\\/\\S+?)\\s*${escapedSuffix}$`, "gm");
  content = content.replace(shortPattern, (_, key) => {
    const trimmedKey = key.trim();
    const begin = `${commentPrefix} ${TEXT_BLOCK_SOURCE_START_MARKER} ${trimmedKey}${commentSuffix}`;
    const end = `${commentPrefix} ${TEXT_BLOCK_SOURCE_END_MARKER} ${trimmedKey}${commentSuffix}`;
    return `${begin}\n${end}`;
  });

  // Step 2: Collect all file paths from SOURCE_BEGIN markers (including freshly expanded ones)
  /** @type {string[]} */
  const sourceFiles = [];
  const beginPattern = new RegExp(`${escaped} ${TEXT_BLOCK_SOURCE_START_MARKER}\\s+(\\S+)\\s*${escapedSuffix}$`, "gm");
  let match;
  while ((match = beginPattern.exec(content)) !== null) {
    sourceFiles.push(match[1].trim());
  }

  return { content, sourceFiles };
}

/**
 * Replace content between BEGIN/END markers for multiple key/content pairs in a single pass.
 * Short-form markers are expanded once upfront. Each entry in the blockMap is applied sequentially.
 * @param {string} content - The full text content
 * @param {Object<string, string>} blockMap - Map of marker keys to their new content
 * @param {string} commentPrefix - Comment prefix (e.g. '#', '//')
 * @param {string} [commentSuffix=''] - Comment suffix (e.g. ' -->', '')
 * @param {'append'|'prepend'|null} [insertMode] - Where to insert if block not found. null/undefined returns content as-is.
 * @returns {string} The modified content with all blocks replaced
 */
function replaceBlocks(content, blockMap, commentPrefix, commentSuffix = "", insertMode) {
  content = _expandShortFormMarkers(content, commentPrefix, commentSuffix);

  for (const [key, sourceContent] of Object.entries(blockMap)) {
    const trimmed = sourceContent.trim();
    const BEGIN = `${commentPrefix} ${TEXT_BLOCK_START_MARKER} ${key}${commentSuffix}`;
    const END = `${commentPrefix} ${TEXT_BLOCK_END_MARKER} ${key}${commentSuffix}`;
    const block = `${BEGIN}\n${trimmed}\n${END}`;

    const beginIdx = content.indexOf(BEGIN);
    let endIdx = content.indexOf(END);

    if (beginIdx !== -1) {
      // Use lastIndexOf to find the LAST END marker — content between markers
      // may accidentally contain the END marker text (e.g. backtick-quoted
      // references in documentation), and indexOf would match that first.
      endIdx = content.lastIndexOf(END);
      if (endIdx !== -1 && endIdx > beginIdx) {
        content = content.slice(0, beginIdx) + block + content.slice(endIdx + END.length);
      }
    } else if (insertMode === "append") {
      content = `${content}\n\n${block}\n`;
    } else if (insertMode === "prepend") {
      content = `\n${block}\n\n${content}\n`;
    }
  }

  return content;
}

/**
 * Replace content between BEGIN/END markers.
 * Short-form markers ("# BEGIN/END key" or "# BEGIN/END - key") are expanded first.
 * If markers are not found, behavior depends on insertMode:
 * 'append' adds to end, 'prepend' adds to beginning, null/undefined returns content as-is.
 * Delegates to replaceBlocks with a single-entry map.
 * @param {string} content - The full text content
 * @param {string} key - The marker key
 * @param {string} sourceContent - The new content for the block
 * @param {string} commentPrefix - Comment prefix (e.g. '#', '//')
 * @param {string} [commentSuffix=''] - Comment suffix (e.g. ' -->', '')
 * @param {'append'|'prepend'|null} [insertMode] - Where to insert if block not found. null/undefined returns content as-is.
 * @returns {string} The modified content, or original content if markers not found and no insertMode
 */
function replaceBlock(content, key, sourceContent, commentPrefix, commentSuffix = "", insertMode) {
  return replaceBlocks(content, { [key]: sourceContent }, commentPrefix, commentSuffix, insertMode);
}

/**
 * Remove a BEGIN/END block (markers + content + a single trailing newline) from `content`.
 * Mirrors `replaceBlock`'s signature so callers can pass any comment style — bash (`#`/``),
 * JS (`//`/``), HTML (`<!--`/` -->`), etc. Returns the input unchanged when markers are
 * absent (idempotent), so it's safe to call on every run for legacy-marker cleanup.
 * Uses the same `lastIndexOf(END)` strategy as `replaceBlock` to tolerate END marker text
 * appearing inside the block body (e.g. quoted in documentation).
 * @param {string} content - The full text content
 * @param {string} key - The marker key to remove
 * @param {string} commentPrefix - Comment prefix (e.g. '#', '//', '<!--')
 * @param {string} [commentSuffix=''] - Comment suffix (e.g. ' -->', '')
 * @returns {string} The content with the block removed, or the original content if not found
 */
function removeBlock(content, key, commentPrefix, commentSuffix = "") {
  if (!content) return content;
  const BEGIN = `${commentPrefix} ${TEXT_BLOCK_START_MARKER} ${key}${commentSuffix}`;
  const END = `${commentPrefix} ${TEXT_BLOCK_END_MARKER} ${key}${commentSuffix}`;
  const beginIdx = content.indexOf(BEGIN);
  const endIdx = content.lastIndexOf(END);
  if (beginIdx === -1 || endIdx === -1 || endIdx <= beginIdx) return content;
  let cutEnd = endIdx + END.length;
  // Swallow exactly one trailing newline so we don't leave a blank line where the block was.
  if (content[cutEnd] === "\n") cutEnd += 1;
  return content.slice(0, beginIdx) + content.slice(cutEnd);
}

// --- Text Processing Utilities ---
/**
 * Collapses runs of 3+ consecutive newlines into double newlines and trims the result.
 * @param {string} text - The text to clean up
 * @returns {string} The cleaned text with excess whitespace removed
 */
function cleanupExtraWhitespaces(text) {
  return text.replace(/[\r\n][\r\n][\n]+/g, "\n\n").trim();
}

// --- Text Block Management ---
/**
 * Appends a delimited text block to the end of a text body (or replaces it if it already exists).
 * @param {string} content - The full text content to modify
 * @param {string} key - The identifier for the text block
 * @param {string} sourceContent - The new content for the block
 * @param {string} [commentPrefix='#'] - The comment character/prefix
 * @returns {string} The modified text content
 */
function appendTextBlock(content, key, sourceContent, commentPrefix = "#") {
  return cleanupExtraWhitespaces(replaceBlock(content, key, sourceContent, commentPrefix, "", "append"));
}

/**
 * Prepends a delimited text block to the beginning of a text body (or replaces it if it already exists).
 * @param {string} content - The full text content to modify
 * @param {string} key - The identifier for the text block
 * @param {string} sourceContent - The new content for the block
 * @param {string} [commentPrefix='#'] - The comment character/prefix
 * @returns {string} The modified text content
 */
function prependTextBlock(content, key, sourceContent, commentPrefix = "#") {
  return cleanupExtraWhitespaces(replaceBlock(content, key, sourceContent, commentPrefix, "", "prepend"));
}

/**
 * Strips an existing block (if present), then appends it to the end of the content.
 * Guarantees the block is always at the bottom of the file regardless of prior position.
 * @param {string} content - The full text content to modify
 * @param {string} key - The identifier for the text block
 * @param {string} sourceContent - The new content for the block
 * @param {string} [commentPrefix='#'] - The comment character/prefix
 * @returns {string} The modified text content
 */
function moveTextBlockToEnd(content, key, sourceContent, commentPrefix = "#") {
  content = _stripTextBlock(content, key, commentPrefix);
  return appendTextBlock(content, key, sourceContent, commentPrefix);
}

/**
 * Strips an existing block (if present), then prepends it to the start of the content.
 * Guarantees the block is always at the top of the file regardless of prior position.
 * @param {string} content - The full text content to modify
 * @param {string} key - The identifier for the text block
 * @param {string} sourceContent - The new content for the block
 * @param {string} [commentPrefix='#'] - The comment character/prefix
 * @returns {string} The modified text content
 */
function moveTextBlockToStart(content, key, sourceContent, commentPrefix = "#") {
  content = _stripTextBlock(content, key, commentPrefix);
  return prependTextBlock(content, key, sourceContent, commentPrefix);
}

/**
 * Removes a BEGIN/END block from content, returning the content without the block.
 * @param {string} content - The full text content
 * @param {string} key - The identifier for the text block
 * @param {string} [commentPrefix='#'] - The comment character/prefix
 * @returns {string} The content with the block removed
 */
function _stripTextBlock(content, key, commentPrefix = "#") {
  const BEGIN = `${commentPrefix} ${TEXT_BLOCK_START_MARKER} ${key}`;
  const END = `${commentPrefix} ${TEXT_BLOCK_END_MARKER} ${key}`;
  const beginIdx = content.indexOf(BEGIN);
  const endIdx = content.indexOf(END);
  if (beginIdx !== -1 && endIdx !== -1) {
    content = content.slice(0, beginIdx) + content.slice(endIdx + END.length);
  }
  return content;
}

// Only export when required as a module (e.g. by build-include.js).
// Skip when this file is inlined into index.js via BEGIN/END markers,
// where index.js runs as the main module (require.main === module).
if (typeof module !== "undefined" && require.main !== module) {
  module.exports = {
    TEXT_BLOCK_START_MARKER,
    TEXT_BLOCK_END_MARKER,
    TEXT_BLOCK_SHORT_MARKER,
    TEXT_BLOCK_ALIAS_MARKER,
    TEXT_BLOCK_SOURCE_MARKER,
    TEXT_BLOCK_SOURCE_START_MARKER,
    TEXT_BLOCK_SOURCE_END_MARKER,
    _expandSourceMarkers,
    replaceBlock,
    replaceBlocks,
    removeBlock,
    cleanupExtraWhitespaces,
    appendTextBlock,
    prependTextBlock,
    moveTextBlockToEnd,
    moveTextBlockToStart,
  };
}
// END software/common.js

/**
 * Replace content between SOURCE_BEGIN/SOURCE_END markers for multiple key/content pairs.
 * Similar to replaceBlocks but uses SOURCE_BEGIN/SOURCE_END delimiters which persist across runs.
 * @param {string} content - The full text content
 * @param {Object<string, string>} blockMap - Map of marker keys to their new content
 * @param {string} commentPrefix - Comment prefix (e.g. '#', '//')
 * @param {string} [commentSuffix=''] - Comment suffix
 * @returns {string} The modified content with all source blocks replaced
 */
function _replaceSourceBlocks(content, blockMap, commentPrefix, commentSuffix = "") {
  for (const [key, sourceContent] of Object.entries(blockMap)) {
    const trimmed = sourceContent.trim();
    const BEGIN = `${commentPrefix} ${TEXT_BLOCK_SOURCE_START_MARKER} ${key}${commentSuffix}`;
    const END = `${commentPrefix} ${TEXT_BLOCK_SOURCE_END_MARKER} ${key}${commentSuffix}`;
    const block = `${BEGIN}\n${trimmed}\n${END}`;

    const beginIdx = content.indexOf(BEGIN);
    const endIdx = content.indexOf(END);

    if (beginIdx !== -1 && endIdx !== -1) {
      content = content.slice(0, beginIdx) + block + content.slice(endIdx + END.length);
    }
  }

  return content;
}

// --- Path Search Utilities ---

/**
 * Searches a directory for entries matching a regex pattern and returns all matches.
 * @param {string} srcDir - The directory to search in
 * @param {RegExp|string} targetMatch - Regex pattern or exact string to match entry names against
 * @param {object} [options] - Search options
 * @param {"file"|"folder"|"any"} [options.type="any"] - Filter by entry type
 * @param {boolean} [options.recursive=false] - Search subdirectories recursively
 * @returns {string[]} Array of matching paths, or empty array if none found
 */
function findPathList(srcDir, targetMatch, options = {}) {
  const { type = "any", recursive = false } = options;
  const matcher = typeof targetMatch === "string" ? (name) => name === targetMatch : (name) => name.match(targetMatch);
  try {
    const entries = fs.readdirSync(srcDir, { withFileTypes: true });
    const results = [];
    for (const entry of entries) {
      const fullPath = path.join(srcDir, entry.name);
      if (matcher(entry.name)) {
        if (type === "any" || (type === "file" && entry.isFile()) || (type === "folder" && entry.isDirectory())) {
          results.push(fullPath);
        }
      }
      if (recursive && entry.isDirectory()) {
        results.push(...findPathList(fullPath, targetMatch, options));
      }
    }
    return results;
  } catch (err) {
    return [];
  }
}

// --- Placeholder Resolution ---

/**
 * @type {RegExp} The one shape a placeholder name may take: SCREAMING_SNAKE_CASE,
 * starting with a letter. Digits and underscores allowed after the first
 * character, nothing lowercase, no hyphens, no dots. Enforced by
 * {@link resolvePlaceholders} so one convention holds across every template.
 */
const PLACEHOLDER_NAME_PATTERN = /^[A-Z][A-Z0-9_]*$/;

/**
 * @type {RegExp} Matches one `<<SCREAMING_SNAKE>>` token in template content.
 * The doubled brackets are the collision guard: a single `<NAME>` is ordinary
 * prose in a doc and a redirection in a shell, whereas `<<NAME>>` appears
 * nowhere by accident.
 */
const PLACEHOLDER_TOKEN_PATTERN = /<<([A-Z][A-Z0-9_]*)>>/g;

/**
 * The tokens every template gets for free, resolved on THIS machine.
 *
 * A repo source cannot hardcode `~/_extra/...`: that is a second spelling of a
 * folder already declared once in `software/bootstrap/common-env.sh`, so it goes
 * stale the day the root moves and is outright wrong on a machine whose home
 * layout differs. It cannot carry `$SY_ROOT_FOLDER` either — a config file, a
 * markdown doc, or a tmux binding has no shell expanding anything, and an
 * unexpanded variable inside a path is a write at the filesystem root.
 *
 * The placeholder is the resolution: sources stay symbolic and reviewable, and
 * {@link resolvePlaceholders} bakes the absolute path in at write time. Token
 * names match the env var names exactly, so `<<<SY_ROOT_FOLDER>>>` in a template
 * and `$SY_ROOT_FOLDER` in a script are visibly the same thing.
 *
 * Add a token here only when more than one consumer needs it; anything scoped
 * to one area belongs in that area's own map, passed as the second argument —
 * `<<<LLM_ROOT_FOLDER>>>` lives in `llm-common.js` for exactly that reason.
 * @type {Object<string, string>}
 */
const COMMON_PLACEHOLDERS = {
  SY_ROOT_FOLDER,
  HOME: BASE_HOMEDIR_LINUX,
};

/**
 * Substitutes `<<TOKEN>>` placeholders into template content — the ONE resolver
 * for every "repo source carries a token, the written file carries a value"
 * case in this repo.
 *
 * **The delimiter is doubled on purpose.** A single `<NAME>` is not a safe
 * marker: it is ordinary prose in a markdown doc (`<repo>`, `<number>`,
 * `<CLI>`), it is a redirection operator in shell, and it is a tag in anything
 * XML-shaped. `<<NAME>>` occurs nowhere by accident, so the token can never
 * collide with content that merely looks like one. `<<NAME>>` still reads as the
 * `$NAME` env var it usually stands for.
 *
 * ONE destination still cannot take it: a bash source that must stay parseable.
 * `<<` is the heredoc operator, so a token in a function name
 * (`function __spec_complete_<<COMMAND>>()`) is a hard syntax error under
 * `/bin/bash`, where the brace form parses fine. That is why
 * `bash-autocomplete-complete-spec-skeleton.bash` keeps `{{TOKEN}}` and
 * substitutes inline instead of calling here. Everything else — configs read
 * only by their own tool, markdown docs, the PowerShell profile — takes `<<>>`.
 *
 * {@link COMMON_PLACEHOLDERS} is merged in first, so every caller gets
 * `<<<SY_ROOT_FOLDER>>>` and `<<<HOME>>>` without declaring them. A caller's own
 * entry of the same name wins.
 *
 * Keys may be written bare (`RESIZE_PANE_CELLS`) or fully delimited
 * (`<<<RESIZE_PANE_CELLS>>>`) — both normalize to the same token, so a caller
 * never has to repeat the brackets on every line of a map.
 *
 * **Token names are SCREAMING_SNAKE_CASE, always.** `<<<RESIZE_PANE_CELLS>>>`,
 * never `<<resizePaneCells>>` or `<<Resize_Pane_Cells>>`. One casing keeps a
 * token visibly a token, and matches the `$SCREAMING_SNAKE` env var it usually
 * stands for. A name that breaks the convention is reported on stderr and
 * skipped, so the typo shows up as an unresolved token in the output rather
 * than a silent half-substitution.
 *
 * Substitution is map-driven, never pattern-driven: a well-formed token with no
 * map entry is left exactly as written, so a doc may name a token it does not
 * expect this caller to resolve without losing it.
 *
 * Resolution is a SINGLE pass over the original content, so the result never
 * depends on map order and a substituted value containing `<<TOKEN>>` text can
 * never inject a further substitution — which matters most where the value is a
 * large blob, like the spec body pasted into the autocomplete template.
 *
 * The replacement runs through a function, so a value containing `$&`,
 * `` $` ``, `$'`, or `$1` is inserted verbatim rather than being interpreted as
 * a regex replacement pattern.
 *
 * @param {string} content - Template content with `<<TOKEN>>` placeholders intact.
 * @param {Object<string, string|number>} [tokenMap={}] - Token name (bare or bracketed) → replacement value. Merged over {@link COMMON_PLACEHOLDERS}.
 * @returns {string} The content with every known token replaced.
 */
function resolvePlaceholders(content, tokenMap = {}) {
  if (!content) return content;

  /** @type {Object<string, string>} Bare uppercase name → replacement, common tokens first so a caller's own entry wins. */
  const resolvedMap = {};
  for (const [name, value] of Object.entries({ ...COMMON_PLACEHOLDERS, ...tokenMap })) {
    if (!name || value == null) continue;

    const bareName = name.startsWith("<<") && name.endsWith(">>") ? name.slice(2, -2) : name;
    if (!PLACEHOLDER_NAME_PATTERN.test(bareName)) {
      log(`>> WARNING placeholder name is not SCREAMING_SNAKE_CASE, skipped: ${name}`);
      continue;
    }
    resolvedMap[bareName] = String(value);
  }

  // Single pass over the ORIGINAL content: a value that happens to contain
  // `<<TOKEN>>` text is never rescanned, so the result cannot depend on map
  // order and a substituted blob can never inject a further substitution.
  return content.replace(PLACEHOLDER_TOKEN_PATTERN, (token, bareName) =>
    Object.prototype.hasOwnProperty.call(resolvedMap, bareName) ? resolvedMap[bareName] : token,
  );
}

/**
 * Searches a directory for the first entry matching a regex pattern.
 * Delegates to findPathList and returns the first result.
 * @param {string} srcDir - The directory to search in
 * @param {RegExp|string} targetMatch - Regex pattern or exact string to match entry names against
 * @param {object} [options] - Search options
 * @param {"file"|"folder"|"any"} [options.type="any"] - Filter by entry type
 * @param {boolean} [options.recursive=false] - Search subdirectories recursively
 * @returns {string|null} The first matching path, or null if none found
 */
function findPath(srcDir, targetMatch, options = {}) {
  return findPathList(srcDir, targetMatch, options)[0] || null;
}

/**
 * Iterates a list of [directory, regex] pairs and returns the first matching path.
 * @param {Array<[string, RegExp|string]>} findProps - Array of [srcDir, targetMatch] tuples to search
 * @param {object} [options] - Search options passed to findPath
 * @returns {string|null} The first matching path, or null if none found
 */
function findPathFromList(findProps, options = {}) {
  for (const [src, match] of findProps) {
    const result = findPath(src, match, options);
    if (result) {
      return result;
    }
  }
  return null;
}

/**
 * Checks whether a path exists. Without targetMatch, checks if targetPath itself exists.
 * With targetMatch, checks if a matching child entry exists inside targetPath.
 * @param {string} targetPath - The path to check, or the directory to search in when targetMatch is provided
 * @param {RegExp|string} [targetMatch] - Regex pattern or exact string to match names against. If omitted, checks if targetPath itself exists.
 * @param {"file"|"folder"} [type] - Optional filter: "file" matches only files, "folder" matches only directories. Omit to match either.
 * @returns {boolean} True if a match is found
 */
function pathExists(targetPath, targetMatch, type) {
  try {
    if (targetMatch === undefined) {
      if (!type) return fs.existsSync(targetPath);
      const stat = fs.statSync(targetPath);
      if (type === "file") return stat.isFile();
      if (type === "folder") return stat.isDirectory();
      return true;
    }
    return findPath(targetPath, targetMatch, { type: type || "any" }) !== null;
  } catch (err) {
    return false;
  }
}

/**
 * @deprecated Use findPathList(srcDir, targetMatch, { type: "folder" }) instead.
 * @param {string} srcDir - The directory to search in
 * @param {RegExp} targetMatch - Regex pattern to match directory names against
 * @param {boolean} [returnFirstMatch=false] - If true, returns only the first matching path
 * @returns {string[]|string|null} Array of matching directory paths, or the first match if returnFirstMatch is true
 */
function findDirList(srcDir, targetMatch, returnFirstMatch) {
  if (returnFirstMatch) {
    return findPath(srcDir, targetMatch, { type: "folder" });
  }
  return findPathList(srcDir, targetMatch, { type: "folder" });
}

/**
 * @deprecated Use findPath(srcDir, targetMatch, { type: "folder" }) instead.
 * @param {string} srcDir - The directory to search in
 * @param {RegExp} targetMatch - Regex pattern to match directory names against
 * @returns {string|null} The first matching directory path, or null if none found
 */
function findDirSingle(srcDir, targetMatch) {
  return findPath(srcDir, targetMatch, { type: "folder" });
}

/**
 * @deprecated Use findPath(srcDir, targetMatch, { type: "file", recursive: true }) instead.
 * @param {string} srcDir - The directory to start searching from
 * @param {RegExp} targetMatch - Regex pattern to match file names against
 * @returns {string|null} The full path of the first matching file, or null if none found
 */
function findFileRecursive(srcDir, targetMatch) {
  return findPath(srcDir, targetMatch, { type: "file", recursive: true });
}

/**
 * @deprecated Use findPathFromList(findProps, { type: "folder" }) instead.
 * @param {Array<[string, RegExp|string]>} findProps - Array of [srcDir, targetMatch] tuples to search
 * @returns {string|null} The first matching directory path, or null if none found
 */
function findFirstDirFromList(findProps) {
  return findPathFromList(findProps, { type: "folder" });
}

// --- File I/O Utilities ---
/**
 * Writes text content to a file. Skips writing if the trimmed content hasn't changed or if override is false.
 * @param {string} filePath - The file path to write to
 * @param {string} text - The text content to write
 * @param {boolean} [override=true] - Whether to overwrite existing content. If false, skips writing when file exists
 * @param {boolean} [suppressError=false] - Whether to suppress the "skipped" log message
 * @returns {Promise<void>}
 */
async function writeText(filePath, text, override = true, suppressError = false) {
  const pathToUse = filePath;
  const newContent = (text || "").trim();
  const oldContent = (await readText`${pathToUse}`).trim();

  // strip everything before and including the LINE_BREAK_HASH line so timestamp-only changes don't trigger a write
  const oldContentStripped = oldContent.trim();
  const newContentStripped = newContent.trim();

  if (oldContentStripped === newContentStripped || override !== true) {
    // if content don't change, then don't save
    // if override is set to false, then don't override
    if (suppressError !== true) {
      log(`<<<< Skipped [NotModified] oldContent=${oldContent.length} newContent=${newContent.length}`, pathToUse);
    }
  } else if (IS_DRY_RUN) {
    log(`<<<< [DryRun] Would update newContent=${newContent.length}`, pathToUse);
  } else {
    log(`<<<< Updated [Modified] newContent=${newContent.length}`, pathToUse);
    await _atomicWrite(pathToUse, newContent);
  }
}

/**
 * Writes content to a file atomically via a tmp file + rename, falling back to direct write.
 * Adds a small random delay (50-300ms) after writing to avoid filesystem race conditions.
 * @param {string} filePath - The file path to write to
 * @param {string} content - The content to write
 */
async function _atomicWrite(filePath, content) {
  if (IS_DRY_RUN) {
    log(`<<<< [DryRun] Would update (atomicWrite)`, filePath);
    return;
  }
  const tmpPath = filePath + ".tmp." + Date.now();
  try {
    fs.writeFileSync(tmpPath, content);
    fs.renameSync(tmpPath, filePath);
  } catch (_e) {
    // fallback: direct write (e.g. mock filesystem in tests)
    fs.writeFileSync(filePath, content);
  }
  const delay = Math.floor(Math.random() * 251) + 50;
  await new Promise((r) => setTimeout(r, delay));
}

/**
 * Writes a JSON object to a file, optionally prepending comments.
 * @param {string} filePath - The file path to write to
 * @param {object} json - The JSON object to serialize and write
 * @param {string} [comments=''] - Optional comment text to prepend before the JSON content
 */
async function writeJson(filePath, json, comments = "") {
  let content = comments + "\n" + JSON.stringify(json, null, 2);
  await writeText(filePath, content.trim());
}

/**
 * Safely writes content to a file with backup validation.
 * Throws if new content is empty or less than 10% of the existing backup content size.
 * @param {string} targetPath - The file path to write to
 * @param {string} newContent - The new content to write
 * @param {string} [backupContent] - Optional existing content to validate against
 * @param {number} [minRatio=0.1] - Minimum ratio of new content size to backup size (0-1)
 */
async function safeWriteText(targetPath, newContent, backupContent, minRatio = 0.1) {
  if (!newContent || newContent.trim().length === 0) {
    throw new Error(`generated content is empty, keeping backup: ${targetPath}`);
  } else if (backupContent && newContent.length < backupContent.length * minRatio) {
    throw new Error(`generated content is <${Math.round(minRatio * 100)}% of backup size, keeping backup: ${targetPath}`);
  } else {
    await writeText(targetPath, newContent);
  }
}

/**
 * Creates a symbolic link, logging a warning on failure instead of throwing.
 * @param {string} src - The source path the symlink points to
 * @param {string} dest - The destination path where the symlink is created
 */
function safeSymlink(src, dest) {
  try {
    fs.symlinkSync(src, dest);
  } catch (err) {
    log(`[Warning] symlink failed: ${src} -> ${dest}`, err.message);
  }
}

/**
 * Writes text content to a file only if the content has changed by more than a given percentage threshold.
 * Useful for files with volatile content (e.g., fetched host lists) where minor fluctuations should not trigger a write.
 * @param {string} filePath - The file path to write to
 * @param {string} text - The text content to write
 * @param {number} [changeThreshold=0.1] - Minimum percentage of change (0 to 1) required to trigger a write. Defaults to 10%
 * @returns {void}
 */
async function writeTextIfSignificantChange(filePath, text, changeThreshold = 0.1) {
  const pathToUse = filePath;
  const newContent = (text || "").trim();
  const oldContent = (await readText`${pathToUse}`).trim();

  if (oldContent.length === 0) {
    if (IS_DRY_RUN) {
      log(`<<<< [DryRun] Would create newContent=${newContent.length}`, pathToUse);
    } else {
      log(`<<<< Updated [New] newContent=${newContent.length}`, pathToUse);
      await _atomicWrite(pathToUse, newContent);
    }
    return;
  }

  if (newContent === oldContent) {
    log(`<<<< Skipped [NotModified] oldContent=${oldContent.length} newContent=${newContent.length}`, pathToUse);
    return;
  }

  const changeRatio = Math.abs(newContent.length - oldContent.length) / oldContent.length;
  const changePercent = calculatePercentage(Math.abs(newContent.length - oldContent.length), oldContent.length);

  if (changeRatio >= changeThreshold) {
    if (IS_DRY_RUN) {
      log(`<<<< [DryRun] Would update [Modified ${changePercent}] newContent=${newContent.length}`, pathToUse);
    } else {
      log(`<<<< Updated [Modified ${changePercent}] newContent=${newContent.length}`, pathToUse);
      await _atomicWrite(pathToUse, newContent);
    }
  } else {
    log(`<<<< Skipped [BelowThreshold ${changePercent}] oldContent=${oldContent.length} newContent=${newContent.length}`, pathToUse);
  }
}

/**
 * Creates a file if it doesn't already exist. If the file exists, it is left unchanged.
 * @param {string} filePath - The file path to create
 * @param {string} [defaultContent=''] - The default content to write if the file is created
 * @returns {void}
 */
async function touchFile(filePath, defaultContent = "") {
  const pathToUse = path.resolve(filePath);
  if (pathExists(pathToUse)) {
    log("<<< Skipped [NotModified]", pathToUse);
  } else if (IS_DRY_RUN) {
    log(">>> [DryRun] Would create", pathToUse);
  } else {
    log(">>> File Created", pathToUse);
    await _atomicWrite(pathToUse, defaultContent);
  }
}

/**
 * Writes text to a file, creating a timestamped backup of the old content if it differs.
 * @param {string} filePath - The file path to write to and back up
 * @param {string} text - The new text content to write
 * @returns {void}
 */
async function backupText(filePath, text) {
  const pathToUse = filePath;
  const oldText = await readText`${pathToUse}`;
  if (oldText !== text) {
    // back up the old content before overwriting
    const backupPathToUse = pathToUse + "." + Date.now();
    await writeText(backupPathToUse, oldText);
    await writeText(pathToUse, text);
    log("<<< Backup Created", backupPathToUse);
  } else {
    log("<<< Backup Skipped [NotModified]", pathToUse);
  }
}

/**
 * @type {Set<string>} Live config paths backed up this run, swept once at the end
 * of the run by `dedupeConfigBackups()`. A Set so repeated backups of the same file
 * (many scripts touch the same config) are deduped to one sweep.
 */
const _backedUpConfigFiles = new Set();

/**
 * Creates two inline backups before overwriting a config file:
 * - `<file>.bak_original` — first-ever snapshot (never overwritten once created).
 * - `<file>.bak_latest`   — previous content before each new write.
 * Call this before modifying a config file so the user can diff or restore.
 *
 * A `.bak_latest` is only written when the file differs from `.bak_original`. The
 * file is registered for the end-of-run `dedupeConfigBackups()` sweep, which drops a
 * `.bak_latest` that ends up byte-identical to the live file (a no-op run) or to the
 * `.bak_original` (pristine). That sweep runs post-write because this function runs
 * *before* the caller overwrites the file, so it cannot yet know the final content.
 * @param {string} filePath - The config file to back up.
 * @returns {void}
 */
async function backupConfigFile(filePath) {
  if (!pathExists(filePath)) return;

  const originalPath = filePath + ".bak_original";
  if (!pathExists(originalPath)) {
    copyFile(filePath, originalPath);
    log("<<< Backup Created (original)", originalPath);
  }

  const currentHash = await md5Hash(filePath);
  const originalHash = await md5Hash(originalPath);
  const latestPath = filePath + ".bak_latest";
  if (currentHash === originalHash) {
    log("<<< Backup Skipped (latest same as original)", latestPath);
  } else {
    copyFile(filePath, latestPath);
    log("<<< Backup Created (latest)", latestPath);
  }

  // Defer dedupe to the end-of-run sweep: this runs before the caller's write, so
  // whether `.bak_latest` ends up redundant with the live file is not yet known.
  _backedUpConfigFiles.add(filePath);
}

/**
 * End-of-run sweep that drops a redundant `<file>.bak_latest`. For every config file
 * backed up this run (`_backedUpConfigFiles`), the latest is removed when it is
 * byte-identical to EITHER the live file (the run wrote nothing new, so the snapshot
 * just mirrors the current config) OR the `.bak_original` (pristine — the original
 * already preserves that content). The `.bak_original` is always kept, so a restore
 * to the pre-setup state stays possible; only the dead-weight latest goes.
 *
 * Runs from the IIFE `finally`, after all `doWork()` writes complete — that timing is
 * what makes the "== live" comparison meaningful, since `backupConfigFile()` copies
 * the live file into `.bak_latest` before the write and so always matches at that
 * point. Clears the tracking set so a re-entrant run starts clean.
 * @returns {Promise<void>}
 */
async function dedupeConfigBackups() {
  for (const filePath of _backedUpConfigFiles) {
    const latestPath = filePath + ".bak_latest";
    if (!pathExists(latestPath)) continue;

    const latestHash = await md5Hash(latestPath);
    const liveHash = pathExists(filePath) ? await md5Hash(filePath) : null;
    const originalPath = filePath + ".bak_original";
    const originalHash = pathExists(originalPath) ? await md5Hash(originalPath) : null;

    if (latestHash !== liveHash && latestHash !== originalHash) continue;

    const reason = latestHash === liveHash ? "identical to live file" : "identical to original";
    if (IS_DRY_RUN) {
      log(`<<<< [DryRun] Would remove redundant .bak_latest (${reason})`, latestPath);
    } else {
      try {
        fs.unlinkSync(latestPath);
        log(`<<< Backup Deduped (removed .bak_latest ${reason})`, latestPath);
      } catch (err) {
        log("<<< Backup Dedupe skipped (could not remove)", latestPath, String(err));
      }
    }
  }
  _backedUpConfigFiles.clear();
}

/**
 * Backs up key profile files (.bashrc, .bash_profile, .bash_syle) into BASHRC_TEMP_DIR.
 * Called early in bootstrap before any profile modifications begin.
 * @param {string} label - Subdirectory label for the backup (e.g. "before", "after")
 */
async function backupProfileFilesToTempDir(label) {
  if (!BASHRC_TEMP_DIR) {
    log(">>> Skipped profile backup: BASHRC_TEMP_DIR not set");
    return;
  }
  const backupDir = path.join(BASHRC_TEMP_DIR, label);
  fs.mkdirSync(backupDir, { recursive: true });
  const filesToBackup = [path.join(BASE_HOMEDIR_LINUX, ".bashrc"), path.join(BASE_HOMEDIR_LINUX, ".bash_profile"), BASH_SYLE_PATH];
  for (const filePath of filesToBackup) {
    const content = await readText`${filePath}`;
    if (content) {
      const destPath = path.join(backupDir, path.basename(filePath));
      await _atomicWrite(destPath, content);
      log(`>>> Backed up ${filePath} to ${destPath}`);
    }
  }
}

/**
 * Saves a snapshot of BASH_SYLE_PATH to BASHRC_TEMP_DIR with the given filename.
 * Used for CI debugging of profile syntax test failures.
 * @param {string} filename - The snapshot filename (e.g. "bash_syle.2-before-cleanup")
 */
async function backupProfileSnapshot(filename) {
  if (!BASHRC_TEMP_DIR) return;
  try {
    const content = await readText`${BASH_SYLE_PATH}`;
    if (content) {
      fs.mkdirSync(BASHRC_TEMP_DIR, { recursive: true });
      const destPath = path.join(BASHRC_TEMP_DIR, filename);
      await _atomicWrite(destPath, content);
    }
  } catch (_e) {
    // best-effort — don't break the pipeline if snapshot fails
  }
}

/**
 * Builds the shared `[date]` / `[date] [n chars]` stamp used by both the opening and
 * closing auto-generated markers, so the two can never disagree on format.
 * @param {number} [charCount] - Character count of the content the marker describes. Omitted when not a finite number.
 * @returns {string} e.g. `[2026-08-13]` or `[2026-08-13] [55780 chars]`
 */
function _getAutoGeneratedStamp(charCount) {
  const now = new Date();
  const yyyy = now.getFullYear();
  const MM = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");

  /** @type {string} " [12345 chars]" when a count was supplied, otherwise empty. */
  const charSuffix = Number.isFinite(charCount) ? ` [${charCount} chars]` : "";

  return `[${yyyy}-${MM}-${dd}]${charSuffix}`;
}

/**
 * Generates an auto-generated timestamp header string with time rounded down to the nearest 10 minutes.
 * Used to mark files as auto-generated with a date stamp.
 *
 * Pass `charCount` for content under a host-imposed size cap (Claude Code refuses
 * a `CLAUDE.md` over 40k chars) so the deployed file states its own size instead
 * of requiring a `wc -c` to find out.
 *
 * @param {number} [charCount] - Character count of the content this header describes. Omitted from the output when not a finite number.
 * @returns {string} A warning string indicating the file is auto-generated, with date and optional char count
 */
function getAutoGeneratedText(charCount) {
  return `AUTO-GENERATED - DO NOT EDIT ${_getAutoGeneratedStamp(charCount)}\n`;
}

/**
 * Closing counterpart to {@link getAutoGeneratedText}. Placed at the bottom of a generated
 * block so a reader scrolling up from the end of a long file sees where the managed region
 * stops, without having to find the machine-facing `END <key>` marker.
 *
 * Pass the same `charCount` given to the opening marker — a mismatch between the two stamps
 * in a deployed file means the block was hand-edited between them.
 *
 * @param {number} [charCount] - Character count of the content this footer closes. Omitted from the output when not a finite number.
 * @returns {string} A closing string for an auto-generated section, with date and optional char count
 */
function getAutoGeneratedEndText(charCount) {
  return `END AUTO-GENERATED ${_getAutoGeneratedStamp(charCount)}\n`;
}

/**
 * Writes one or more build output files, then exits the process. Callers must include BUILD_DIR in the file path.
 * Each task produces a file with an optional auto-generated comment header (prefixed per commentStyle)
 * terminated by a LINE_BREAK_HASH marker line. writeText uses this marker to strip the header
 * before diffing, so timestamp-only changes don't trigger unnecessary writes.
 * No-ops silently when IS_CI is false.
 * @param {Array<{file: string, data: any, isJson?: boolean, comments?: string, commentStyle?: 'json'|'gitconfig'|'bash'}>
 *   | {file: string, data: any, isJson?: boolean, comments?: string, commentStyle?: 'json'|'gitconfig'|'bash'}} tasks - A single task or array of tasks to write
 * @param {string} tasks[].file - The output file path (must include BUILD_DIR prefix, e.g. `${BUILD_DIR}/filename`)
 * @param {any} tasks[].data - The content to write (object for JSON, string for text)
 * @param {boolean} [tasks[].isJson=false] - If true, data is serialized as JSON
 * @param {string} [tasks[].comments=''] - Optional comment text prepended as a header block
 * @param {string} [tasks[].commentStyle] - Comment prefix style: 'json' (//), 'bash'/'gitconfig' (#). When set, an auto-generated timestamp and LINE_BREAK_HASH marker are included
 * @returns {void}
 */
async function writeBuildArtifact(tasks) {
  tasks = [].concat(tasks);

  if (IS_CI) {
    mkdir(BUILD_DIR);
    for (let { file, data, isJson, comments, commentStyle } of [].concat(tasks)) {
      isJson = !!isJson;
      comments = (comments || "").trim();

      let commentPrefix = "";
      switch (commentStyle) {
        case "json":
          commentPrefix = "//";
          break;
        case "gitconfig":
        case "bash":
          commentPrefix = "#";
          break;
      }

      if (commentPrefix) {
        commentPrefix = commentPrefix + " "; // add a space to make it easy to ready
        comments = `${getAutoGeneratedText()}\n${comments}`;
      }

      if (comments) {
        comments = comments
          .trim()
          .split("\n")
          .map((row) => `${commentPrefix}${row.trim()}`)
          .join("\n");

        if (commentPrefix) {
          comments += `\n${commentPrefix}${LINE_BREAK_HASH}`;
        }

        comments += "\n\n";
      }

      if (isJson) {
        log(">> DEBUG Mode: write JSON to file", file);
        await writeJson(file, data, comments);
      } else {
        log(">> DEBUG Mode: write TEXT to file", file);
        data = (data || "").trim();
        await writeText(file, (comments + data).trim());
      }
    }
    throw new ScriptSkipError("Build artifact written");
  }
}

/**
 * Writes config data to a destination file composed from a base path and a relative file name.
 * Logs the resolved path before writing. Supports JSON (default) or plain text output.
 * @param {string} basePath - The base directory path
 * @param {string} fileName - The relative file name to join with basePath (e.g. 'Packages/User/Preferences.sublime-settings')
 * @param {any} data - The data to write (object for JSON, string for text)
 * @param {boolean} [isJson=true] - If true, writes as formatted JSON via writeJson; otherwise writes as plain text via writeText
 * @returns {void}
 */
async function writeConfigToFile(basePath, fileName, data, isJson = true) {
  const fileDestPath = path.join(basePath, fileName);
  log(">>> File Path", fileDestPath);
  if (isJson) {
    await writeJson(fileDestPath, data);
  } else {
    await writeText(fileDestPath, data);
  }
}

/**
 * Appends text to the end of an existing file's content.
 * @param {string} filePath - The file path to append to
 * @param {string} text - The text to append
 * @returns {void}
 */
async function appendText(filePath, text) {
  const oldText = await readText`${filePath}`;
  await writeText(filePath, oldText + "\n" + text);
}

/**
 * Reads a file and applies regex replacements line by line. Creates a .bak backup of the original.
 * @param {string} filePath - The file path to read and modify
 * @param {Array<[RegExp, string]>} replacements - Array of [matchRegex, replaceWith] pairs to apply to each line
 * @param {boolean} [makeAdditionalBackup=false] - If true, also creates a timestamped backup
 * @returns {void}
 */
async function replaceTextLineByLine(filePath, replacements, makeAdditionalBackup = false) {
  const oldText = await readText`${filePath}`;

  const newText = oldText
    .split("\n")
    .map((line) => {
      let newLine = line;

      for (const [matchRegex, replaceWith] of replacements) {
        newLine = newLine.replace(matchRegex, replaceWith);
      }

      return newLine;
    })
    .join("\n");

  // make backups
  await writeText(`${filePath}.bak`, oldText, false);

  if (makeAdditionalBackup === true) {
    await writeText(`${filePath}.bak.${Date.now()}`, oldText);
  }

  // save with newText
  await writeText(filePath, newText);
}

/**
 * Reads an existing JSON file, shallow-merges new properties into it, and writes it back.
 * If the file doesn't exist or is empty, starts with an empty object.
 * @param {string} filePath - The JSON file path to read and write
 * @param {object} json - The JSON object whose properties will be merged into the existing file
 * @returns {Promise<void>}
 * @throws {Error} When the existing file has content that fails to parse; the file is left untouched
 */
async function writeJsonWithMerge(filePath, json) {
  let oldJson = {};
  const existingContent = await readText`${filePath}`;
  if (existingContent) {
    // Parse directly (not via readJson, which returns {} on error) so an
    // unparseable file aborts the merge instead of being overwritten.
    try {
      oldJson = parseJsonWithComments(existingContent);
    } catch (e) {
      log("ERROR writeJsonWithMerge: refusing to overwrite unparseable JSON", filePath, e.message);
      throw e;
    }
  }
  await writeJson(filePath, Object.assign(oldJson, json));
}

/**
 * Returns the MD5 hex digest of the given string or Buffer.
 * @param {string|Buffer} data - The data to hash.
 * @returns {string} 32-character lowercase hex MD5 hash.
 */
function md5HashFromText(data) {
  return require("crypto").createHash("md5").update(data).digest("hex");
}

/**
 * Returns the MD5 hex digest of a file's contents using readText.
 * @param {string} filePath - The file to hash.
 * @returns {Promise<string>} 32-character lowercase hex MD5 hash.
 */
async function md5HashFromFile(filePath) {
  const content = await readText`${filePath}`;
  return md5HashFromText(content);
}

/**
 * Returns the MD5 hex digest. Auto-detects whether the input is a file path or raw data.
 * If the input is a string that points to an existing file, hashes the file contents.
 * Otherwise hashes the input directly as text/Buffer.
 * @param {string|Buffer} dataOrFilePath - A file path or raw data to hash.
 * @returns {Promise<string>} 32-character lowercase hex MD5 hash.
 */
async function md5Hash(dataOrFilePath) {
  if (typeof dataOrFilePath === "string" && pathExists(dataOrFilePath)) {
    return md5HashFromFile(dataOrFilePath);
  }
  return md5HashFromText(dataOrFilePath);
}

/**
 * Copies a file from source to destination. Skips in dry-run mode.
 * @param {string} srcPath - Source file path.
 * @param {string} destPath - Destination file path.
 */
function copyFile(srcPath, destPath) {
  if (IS_DRY_RUN) {
    log(`<<<< [DryRun] Would copy ${srcPath} -> ${destPath}`);
    return;
  }
  try {
    fs.copyFileSync(srcPath, destPath);
  } catch {
    fs.writeFileSync(destPath, fs.readFileSync(srcPath));
  }
}

/**
 * Parses JSONC as data without evaluating JavaScript or disclosing input in errors.
 * @param {string} oldText - JSON text, optionally containing comments and trailing commas.
 * @returns {*} Parsed JSON value.
 * @throws {SyntaxError} On empty or malformed JSONC; input bytes are not included.
 * @throws {TypeError} For non-string input.
 */
function parseJsonWithComments(oldText) {
  if (oldText === null || oldText === undefined || oldText === "") throw new SyntaxError("parseJsonWithComments: empty input");
  if (typeof oldText !== "string") throw new TypeError("parseJsonWithComments: input must be a string");
  oldText = oldText.trim();
  if (!oldText) throw new SyntaxError("parseJsonWithComments: empty input");
  try {
    return JSON.parse(stripJsoncComments(oldText));
  } catch {
    throw new SyntaxError("parseJsonWithComments: failed to parse input");
  }
}

/**
 * Creates a deep clone of an object via JSON serialization/deserialization.
 * @param {object} obj - The object to clone
 * @returns {object} A deep copy of the input object
 */
function clone(obj) {
  return typeof structuredClone === "function" ? structuredClone(obj) : JSON.parse(JSON.stringify(obj));
}

/**
 * Checks whether a command is available. By default only checks for real binaries
 * in $PATH using `type -P`. When includeAliases is true, also checks for shell
 * functions, aliases, and builtins using `type`.
 * @param {string} name - The command name to look up
 * @param {boolean} [includeAliases=false] - When true, also match aliases/functions/builtins
 * @returns {Promise<boolean>} True if the command is found
 */
async function isBinaryFound(name, includeAliases = false) {
  const cmd = includeAliases ? `type ${name} 2>/dev/null` : `type -P ${name} 2>/dev/null`;
  const result = await execBash(cmd);
  return result.trim().length > 0;
}

/**
 * Creates a directory (and any necessary parent directories) at the given path.
 * @param {string} targetPath - The directory path to create
 * @returns {Promise<string>} Resolves with the stdout of the mkdir command
 */
function mkdir(targetPath) {
  return execBash(`mkdir -p "${targetPath}"`);
}

/** @type {string[]} Paths that must never be deleted */
const _DANGEROUS_PATHS = [
  "/",
  "/bin",
  "/boot",
  "/dev",
  "/etc",
  "/home",
  "/lib",
  "/mnt",
  "/opt",
  "/proc",
  "/root",
  "/run",
  "/sbin",
  "/srv",
  "/sys",
  "/tmp",
  "/usr",
  "/var",
];

/**
 * Returns true if the path is too dangerous to delete (system root, home dir, or too shallow).
 * @param {string} targetPath - The path to check
 * @returns {boolean} True if the path should be blocked from deletion
 */
function _isDangerousPath(targetPath) {
  if (!targetPath || typeof targetPath !== "string") return true;
  const cleaned = targetPath.replace(/\/+$/, "").trim();
  if (!cleaned || cleaned === "." || cleaned === "..") return true;
  if (_DANGEROUS_PATHS.includes(cleaned)) return true;
  // block home directory itself (e.g. /home/user, /Users/user) but allow subdirs
  const homedir = BASE_HOMEDIR_LINUX.replace(/\/+$/, "");
  if (cleaned === homedir) return true;
  // block paths with fewer than 3 segments (e.g. /mnt/c)
  if (cleaned.split("/").filter(Boolean).length < 3) return true;
  return false;
}

/**
 * Deletes a directory at the given path using rm -rf. Refuses to delete dangerous paths.
 * @param {string} targetPath - The directory path to delete
 * @returns {Promise<string>} Resolves when deletion is complete
 */
async function deleteFolder(targetPath) {
  if (_isDangerousPath(targetPath)) {
    log(`<< Refused to delete dangerous path: ${targetPath}`);
    return "";
  }
  if (IS_DRY_RUN) {
    log(`>> [DryRun] Would delete folder ${targetPath}`);
    return "";
  }
  log(`>> Deleting folder ${targetPath}`);
  await execBash(`rm -rf "${targetPath}"`);
  if (pathExists(targetPath)) {
    throw new Error(`Failed to delete ${targetPath} (permission denied — is it root-owned? try: sudo rm -rf "${targetPath}")`);
  }
  return "";
}

/**
 * Deletes a single file at the given path using rm -f. Refuses to delete dangerous paths.
 * @param {string} targetPath - The file path to delete
 * @returns {Promise<string>} Resolves when deletion is complete
 */
function deleteFile(targetPath) {
  if (_isDangerousPath(targetPath)) {
    log(`<< Refused to delete dangerous path: ${targetPath}`);
    return Promise.resolve("");
  }
  if (IS_DRY_RUN) {
    log(`>> [DryRun] Would delete file ${targetPath}`);
    return Promise.resolve("");
  }
  log(`>> Deleting file ${targetPath}`);
  return execBash(`rm -f "${targetPath}"`);
}

/**
 * Extracts a zip archive to a target directory.
 * @param {string} zipPath - Path to the zip file
 * @param {string} targetPath - Directory to extract into
 */
function unzip(zipPath, targetPath) {
  return execBash(`unzip -oq "${zipPath}" -d "${targetPath}"`);
}

/** @type {number} Two weeks in seconds — default threshold for staleness checks. */
const DEFAULT_STALE_SECONDS = 1209600;

/**
 * Replacement for an empty `catch {}` in best-effort IO: stays silent when the
 * error carries one of the expected `code`s (e.g. ENOENT on a probe), otherwise
 * logs a warning naming the operation and the original error, so a real failure
 * (EACCES, EROFS, ENOSPC) is visible instead of silently re-running work forever.
 * @param {unknown} err - The caught error
 * @param {string[]} expectedCodes - `err.code` values that are a normal outcome
 * @param {string} context - Short description of the failed operation, for the log line
 * @returns {void}
 * @sideeffect Writes a warning to stderr via log() on unexpected errors
 */
function _warnUnlessErrorCode(err, expectedCodes, context) {
  if (err && expectedCodes.includes(err.code)) return;
  log(`>> Warning: ${context} failed:`, String((err && err.message) || err));
}

/**
 * Checks whether a filesystem path is stale (older than maxAgeSeconds) or missing.
 * @param {string} targetPath - The path to check
 * @param {number} [maxAgeSeconds=1209600] - Max age in seconds before considered stale (default: 2 weeks)
 * @returns {boolean} True if the path does not exist or its mtime exceeds maxAgeSeconds
 */
function isPathStale(targetPath, maxAgeSeconds) {
  if (IS_REFRESH_MODE) return true;
  maxAgeSeconds = maxAgeSeconds || DEFAULT_STALE_SECONDS;
  try {
    const stats = fs.statSync(targetPath);
    return (Date.now() - stats.mtimeMs) / 1000 > maxAgeSeconds;
  } catch (err) {
    _warnUnlessErrorCode(err, ["ENOENT", "ENOTDIR"], `stat ${targetPath}`);
  }
  return true;
}

/**
 * Checks whether a force refresh should proceed for the given path.
 * Returns true only when IS_FORCE_REFRESH is enabled AND the path is stale (older than two weeks or missing).
 * Logs a skip message when force refresh is active but the path is still fresh.
 * @param {string} [targetPath] - The path to check staleness against (defaults to BASH_SYLE_PATH)
 * @returns {boolean} True if the force refresh should proceed
 */
function isForceRefreshStale(targetPath) {
  targetPath = targetPath || BASH_SYLE_PATH;
  if (!IS_FORCE_REFRESH) return false;
  if (IS_REFRESH_MODE) return true;
  if (isPathStale(targetPath)) return true;
  log(`>> Force refresh skipped (not stale): ${targetPath}`);
  return false;
}

// --- Last-Run Timestamp Cache ---
// JS mirror of the cache_lastrun_* helpers in software/bootstrap/profile-core.sh.
// Shared "run this at most once per <interval>" gate: the last-run epoch is
// stored as the file CONTENTS in one flat, reboot-wiped file per gate, named to
// a single convention shared with bash:
//   /tmp/cache-lastrun-<name>.timestamp
// Keep the path convention and semantics in sync with the bash trio.

/**
 * Resolves the base directory for last-run timestamp files. Mirrors the bash
 * cache_lastrun_path() precedence: an explicit BASHRC_CACHE_LASTRUN_DIR override
 * wins, then /tmp when writable (reboot-wiped, the desired default), then
 * BASHRC_TEMP_ROOT_DIR, then the OS temp dir.
 * @returns {string} The resolved base directory
 */
function _cacheLastrunBaseDir() {
  const override = process.env.BASHRC_CACHE_LASTRUN_DIR;
  if (override) return override;
  try {
    fs.accessSync("/tmp", fs.constants.W_OK);
    return "/tmp";
  } catch {
    // probe: any failure just means "/tmp not usable" — fall through to the next candidate
  }
  return BASHRC_TEMP_ROOT_DIR || os.tmpdir();
}

/**
 * Canonical path of the last-run timestamp file for a named gate:
 * `<base>/cache-lastrun-<name>.timestamp`. The one path convention shared with
 * the bash cache_lastrun_* helpers.
 * @param {string} name - Gate name (kebab-case, e.g. "bashrc-update-check")
 * @returns {string} The absolute timestamp-file path
 */
function cacheLastrunPath(name) {
  return path.join(_cacheLastrunBaseDir(), `cache-lastrun-${name}.timestamp`);
}

/**
 * Returns true when a named "run at most once per interval" gate is due: it has
 * never run, or its recorded last-run epoch is at least maxAgeSeconds old. Empty
 * or non-numeric contents count as never-run so a corrupted file can't wedge the
 * gate.
 * @param {string} name - Gate name
 * @param {number} maxAgeSeconds - Minimum seconds between runs
 * @returns {boolean} True when the gated task should run now
 */
function isCacheLastrunDue(name, maxAgeSeconds) {
  let last;
  try {
    last = parseInt(fs.readFileSync(cacheLastrunPath(name), "utf8").trim(), 10);
  } catch {
    return true;
  }
  if (!Number.isFinite(last)) return true;
  return Math.floor(Date.now() / 1000) - last >= maxAgeSeconds;
}

/**
 * Records now (epoch seconds) as the last run of a named gate, creating the base
 * directory when needed. Best-effort: a write failure never throws, but is logged —
 * a silent failure would leave the gate due forever and re-run it every time.
 * @param {string} name - Gate name
 * @returns {void}
 * @sideeffect Writes the timestamp file; logs a warning on mkdir/write failure
 */
function markCacheLastrun(name) {
  const file = cacheLastrunPath(name);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  } catch (err) {
    _warnUnlessErrorCode(err, ["EEXIST"], `mkdir ${path.dirname(file)}`);
  }
  try {
    fs.writeFileSync(file, String(Math.floor(Date.now() / 1000)));
  } catch (err) {
    _warnUnlessErrorCode(err, [], `write last-run stamp ${file}`);
  }
}

// --- Platform-Specific Path Utilities ---
/**
 * Detects and returns the Windows user home directory under WSL.
 * @returns {string|undefined} The Windows user home directory path, or undefined if not found
 */
/** @type {string|undefined} Cached result for getWindowUserBaseDir */
let _windowUserBaseDir;
function getWindowUserBaseDir() {
  if (_windowUserBaseDir !== undefined) return _windowUserBaseDir;
  try {
    const userProfile = execBashSync(`cmd.exe /C "echo %USERPROFILE%" 2>/dev/null`).replace(/\r/g, "");
    if (userProfile && !userProfile.includes("%USERPROFILE%")) {
      const wslPath = userProfile.replace(/^([A-Za-z]):/, (_, d) => `/mnt/${d.toLowerCase()}`).replace(/\\/g, "/");
      if (pathExists(wslPath)) {
        _windowUserBaseDir = wslPath;
        return _windowUserBaseDir;
      }
    }
  } catch {
    // probe: cmd.exe missing/failing is expected outside WSL — fall back to scanning /mnt/c/Users
  }
  const usersDir = "/mnt/c/Users";
  const regexUsername = /(leng)|(sy[ ]*le)/i;
  const regexSystemUsers = /^(Public|Default|Default User|All Users)$/i;
  const allUsers = findPathList(usersDir, /./, { type: "folder" });
  _windowUserBaseDir =
    findPath(usersDir, regexUsername, { type: "folder" }) || allUsers.find((d) => !path.basename(d).match(regexSystemUsers));
  return _windowUserBaseDir;
}

/**
 * Resolves the Windows application binary directory under WSL (prefers D: drive, falls back to C: or _extra/windows).
 * If applicationName is provided, creates a subdirectory for it.
 * @param {string} [applicationName] - Optional application name to create a subdirectory for
 * @returns {Promise<string>} The resolved directory path for storing application binaries
 */
async function getWindowsApplicationBinaryDir(applicationName) {
  const mntDrive = findPath("/mnt", /^d$/, { type: "folder" }) || findPath("/mnt", /^c$/, { type: "folder" });
  let targetPath = mntDrive ? path.join(mntDrive, "Applications") : await getCustomTweaksPath("windows");
  if (applicationName) targetPath = path.join(targetPath, applicationName);
  return targetPath;
}

/**
 * Returns a path under the user's custom tweaks directory (the personal root, or {WindowsHome}/_extra).
 * @param {string} [subPath] - Optional subdirectory to join after the base directory
 * @returns {string} The resolved path
 */
function getCustomTweaksPath(subPath) {
  // Windows stays an inline literal on purpose: it hangs off the Windows-side user
  // folder reached through WSL, not off the personal root this machine's shell exports.
  const baseDir = is_os_windows ? path.join(getWindowUserBaseDir(), "_extra") : SY_ROOT_FOLDER;
  return subPath ? path.join(baseDir, subPath) : baseDir;
}

/**
 * Returns the Desktop directory path, preferring D: drive over C: drive on Windows, or ~/Desktop elsewhere.
 * @returns {string|undefined} The path to the Desktop directory, or undefined if not found
 */
function getDesktopPath() {
  if (is_os_windows)
    return findPath("/mnt/d", /^Desktop$/i, { type: "folder" }) || findPath(getWindowUserBaseDir(), /^Desktop$/i, { type: "folder" });
  return findPath(BASE_HOMEDIR_LINUX, /^Desktop$/i, { type: "folder" });
}

/**
 * Converts a WSL path to a Windows path (e.g. /mnt/c/Users/foo -> C:\Users\foo).
 * @param {string} wslPath - The WSL path to convert
 * @returns {string} The Windows-formatted path
 */
function toWindowsPath(wslPath) {
  return wslPath.replace(/\/mnt\/([a-z])/i, (_, d) => `${d.toUpperCase()}:`).replace(/\//g, "\\");
}

/**
 * Sets or removes the native hidden attribute for paths on Windows/WSL and macOS.
 * Linux has no portable hidden attribute, so this helper leaves paths unchanged there.
 * @param {string|string[]} items - One path or a list of paths to update
 * @param {boolean} [hidden=true] - Whether paths should be hidden or visible
 * @param {boolean} [shouldHandleRecursion=false] - Whether Windows should also update descendants
 * @returns {Promise<void>} Resolves after the platform operation completes
 */
async function hidePaths(items, hidden = true, shouldHandleRecursion = false) {
  const paths = [].concat(items).filter((item) => typeof item === "string" && item.length > 0);
  if (paths.length === 0) return;

  if (global.is_os_windows && global.is_os_wsl) {
    const encodedPaths = paths.map((item) => Buffer.from(toWindowsPath(item), "utf16le").toString("base64"));
    const pathArray = encodedPaths.map((item) => `([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${item}')))`).join(", ");
    const recurseValue = shouldHandleRecursion ? "$true" : "$false";
    const hiddenValue = hidden ? "$true" : "$false";
    const powershellScript = `$paths = @(${pathArray}); foreach ($item in $paths) { if (Test-Path -LiteralPath $item) { $targets = @(Get-Item -LiteralPath $item -Force); if (${recurseValue} -and $targets[0].PSIsContainer) { $targets += Get-ChildItem -LiteralPath $item -Force -Recurse }; foreach ($target in $targets) { if (${hiddenValue}) { $target.Attributes = $target.Attributes -bor [IO.FileAttributes]::Hidden } else { $target.Attributes = $target.Attributes -band (-bnot [IO.FileAttributes]::Hidden) } } } }`;
    const encodedScript = Buffer.from(powershellScript, "utf16le").toString("base64");
    execBashSync(`powershell.exe -NoProfile -NonInteractive -EncodedCommand ${encodedScript}`);
    return;
  }

  if (!global.is_os_mac) return;

  const flag = hidden ? "hidden" : "nohidden";
  const quotedPaths = paths.map((item) => `'${item.replace(/'/g, "'\\''")}'`).join(" ");
  const recurseFlag = shouldHandleRecursion ? "-R " : "";
  execBashSync(`chflags ${recurseFlag}${flag} ${quotedPaths}`);
}

/**
 * Returns the Windows AppData\Roaming directory path under WSL for the current user.
 * @returns {string} The path to {WindowsUserHome}/AppData/Roaming
 */
function getWindowAppDataRoamingUserPath() {
  return path.join(getWindowUserBaseDir(), "AppData/Roaming");
}

/**
 * Returns the Windows AppData\Local directory path under WSL for the current user.
 * @returns {string} The path to {WindowsUserHome}/AppData/Local
 */
function getWindowAppDataLocalUserPath() {
  return path.join(getWindowUserBaseDir(), "AppData/Local");
}

/**
 * Returns the path to the system hosts file, checking Windows first then falling back to /etc/hosts.
 * @returns {string} Path to the hosts file
 */
function getEtcHostsPath() {
  const windowsEtcHostPath = "/mnt/c/Windows/System32/drivers/etc/hosts";
  if (pathExists(windowsEtcHostPath) || is_os_windows) return windowsEtcHostPath;
  return "/etc/hosts";
}

/**
 * Returns the Windows Documents directory path under WSL, preferring D: drive over the user's home.
 * @returns {Promise<string|undefined>} The WSL path to the Documents directory, or undefined if not found
 */
async function getWindowDocumentsPath() {
  return findPathFromList(
    [
      ["/mnt/d", "Documents"],
      [getWindowUserBaseDir(), "Documents"],
    ],
    { type: "folder" },
  );
}

/**
 * Returns the macOS Application Support directory path for the current user.
 * @returns {string} The path to ~/Library/Application Support
 */
function getOsxApplicationSupportCodeUserPath() {
  return path.join(BASE_HOMEDIR_LINUX, "Library/Application Support");
}

/**
 * Mounts a macOS DMG file, discovers .app bundles, copies them to /Applications, unmounts, and clears quarantine.
 * @param {string} dmgPath - The path to the .dmg file to install
 */
async function installMacDmg(dmgPath) {
  if (!is_os_mac) return;
  if (IS_DRY_RUN) {
    log(`>> [DryRun] Would install DMG ${dmgPath}`);
    return;
  }
  const mountPoint = (await execBash("mktemp -d")).trim();
  await execBash(`hdiutil attach "${dmgPath}" -mountpoint "${mountPoint}" -nobrowse -quiet`);
  let apps = [];
  try {
    apps = fs.readdirSync(mountPoint).filter((f) => f.endsWith(".app"));
    for (const appName of apps) {
      // Copy to a staging sibling first so a failed copy never leaves /Applications without the app.
      const stagingPath = `/Applications/.${appName}.installing`;
      await execBash(`rm -rf "${stagingPath}"`);
      await execBash(`cp -Rf "${mountPoint}/${appName}" "${stagingPath}"`);
      await execBash(`rm -rf "/Applications/${appName}" && mv "${stagingPath}" "/Applications/${appName}"`);
    }
  } finally {
    await execBash(`hdiutil detach "${mountPoint}" -quiet`);
  }
  for (const appName of apps) {
    const appPath = `/Applications/${appName}`;
    if (fs.existsSync(appPath)) {
      log(">> Installed", appPath);
      const readmePath = path.join(path.dirname(dmgPath), "README.txt");
      await clearMacQuarantine(readmePath, appPath);
    } else {
      log(`>> Failed to install ${appPath} from DMG`);
    }
  }
}

/**
 * Clears macOS Gatekeeper quarantine on an app and writes a README explaining the fix.
 * @param {string} readmePath - The file path to write the README to
 * @param {string} appPath - The macOS .app path (e.g. "/Applications/MyApp.app")
 */
async function clearMacQuarantine(readmePath, appPath) {
  if (IS_DRY_RUN) {
    log(`>> [DryRun] Would clear quarantine on ${appPath}`);
    return;
  }
  if (!pathExists(appPath)) {
    log(`>> Skipping quarantine clear, app not found: ${appPath}`);
    return;
  }
  await execBash(`xattr -cr "${appPath}"`);
  await writeText(
    readmePath,
    trimLeftSpaces(`
      # Why do we need "xattr -cr ${appPath}"?
      #
      # macOS Gatekeeper quarantines apps downloaded outside the App Store by setting
      # an extended attribute (com.apple.quarantine) on the .app bundle. This causes
      # the "app is damaged and can't be opened" or "unidentified developer" error
      # when you try to launch the app.
      #
      # "xattr -cr" recursively clears all extended attributes from the app bundle,
      # removing the quarantine flag so macOS allows the app to run.
      #
      # To fix manually if needed:
      xattr -cr ${appPath}
    `).trim(),
  );
}

/**
 * Silent-installs an NSIS setup.exe on Windows (WSL). Mirrors installMacDmg's role:
 * turns the staged installer into an installed app so the .exe is throwaway.
 *
 * Both Tauri (display-dj, skiff-files) and Electron (sqlui-native) ship NSIS
 * one-click installers that accept `/S` for headless install. Our bundle configs
 * install per-user to %LOCALAPPDATA%\Programs\<app>\ — no UAC prompt.
 *
 * Implementation notes:
 * - The .exe MUST live on a real Windows drive (e.g. `<winhome>/_extra/<app>/`).
 *   NSIS installers silently refuse to extract from `\\wsl.localhost\...` UNC paths.
 * - We exec the .exe directly via WSL binfmt interop — NOT through `cmd.exe /C`.
 *   `cmd.exe` has its own `/S` switch (quote-handling) and will eat the trailing
 *   `/S` before forwarding it to the .exe, so the installer launches in interactive
 *   mode and stalls headlessly. Direct exec passes `/S` through to the .exe cleanly.
 * - Backgrounded with `( ... ) &` for two reasons: (1) NSIS install of a ~300 MB
 *   Electron bundle can exceed execBash's 30 s timeout cap on slow disks /
 *   AV-throttled machines; (2) we don't need the exit code — the user notices via
 *   the Start Menu shortcut, and the next bashrc run will re-attempt if it failed.
 * - The subshell runs `; rm -rf` (not `&&`) after the install so the staging folder
 *   is cleaned up even if NSIS exits non-zero — honors the "no leftover in `_extra/`"
 *   contract.
 * @param {string} exePath - WSL path to the .exe (must be a real Windows drive, e.g. /mnt/c/...)
 * @param {string} appLabel - The app label (used for log lines only)
 * @param {string} cleanupFolder - The staging folder to `rm -rf` after the silent install finishes
 */
async function installWindowsSetupExe(exePath, appLabel, cleanupFolder) {
  if (!is_os_windows) return;
  if (IS_DRY_RUN) {
    log(`>> [DryRun] Would silent-install ${exePath} and clean up ${cleanupFolder}`);
    return;
  }
  log(`>> Silent-installing ${appLabel} (background) from`, exePath);
  log(`>>   Will clean up ${cleanupFolder} once install completes`);
  // curl drops the .exe with 0644 (no +x); WSL bash refuses to exec without +x
  // even though the binfmt interop only needs the file to launch the Windows binary.
  // chmod first so the direct exec succeeds.
  await execBash(`chmod +x "${exePath}"`);
  await execBash(`( "${exePath}" /S > /dev/null 2>&1 ; rm -rf "${cleanupFolder}" ) &`);
}

/**
 * Normalizes an application label for comparison with Windows uninstall metadata.
 * @param {string} label - Application label or Windows DisplayName
 * @returns {string} Lowercase alphanumeric label with separators removed
 */
function _normalizeWindowsAppLabel(label) {
  return label.replace(/[^a-z0-9]/gi, "").toLowerCase();
}

/**
 * Reads the installed version from the per-user and machine-wide Windows uninstall
 * registries. Missing or unreadable registry data returns null so callers reinstall
 * rather than trusting an uncertain version.
 * @param {string} appLabel - Application label used by the installer
 * @returns {Promise<string|null>} Installed DisplayVersion, or null when not found
 */
async function getWindowsInstalledAppVersion(appLabel) {
  if (!is_os_windows) return null;

  const normalizedLabel = _normalizeWindowsAppLabel(appLabel);
  const powershellScript = `
    $wanted = '${normalizedLabel}'
    $roots = @(
      'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
      'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
      'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
    )
    foreach ($item in (Get-ItemProperty -Path $roots -ErrorAction SilentlyContinue)) {
      if ($item.DisplayName -and (($item.DisplayName -replace '[^a-zA-Z0-9]', '').ToLower() -eq $wanted)) {
        if ($item.DisplayVersion) { $item.DisplayVersion; break }
      }
    }
  `;
  const encodedScript = Buffer.from(powershellScript, "utf16le").toString("base64");
  const version = await execBash(`powershell.exe -NoProfile -NonInteractive -EncodedCommand ${encodedScript}`);
  return /^\d+(\.\d+)+$/.test(version) ? version : null;
}

/**
 * Parses the [Desktop Entry] section of a .desktop file into key-value pairs.
 * Skips subsequent sections (e.g. [Desktop Action ...]).
 * @param {string} content - Raw .desktop file content
 * @returns {Object<string, string>} Desktop entry fields keyed by name
 */
function _parseDesktopEntry(content) {
  const fields = {};
  let inEntry = false;
  for (const rawLine of content.split("\n")) {
    const line = rawLine.trim();
    if (line === "[Desktop Entry]") {
      inEntry = true;
      continue;
    }
    if (line.startsWith("[")) {
      inEntry = false;
      continue;
    }
    if (!inEntry) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    const value = line.slice(eqIdx + 1).trim();
    if (key) fields[key] = value;
  }
  return fields;
}

/**
 * Extracts icon and .desktop entry metadata from an AppImage.
 * Runs --appimage-extract in a temp dir, cleans up on completion.
 * @param {string} appImagePath - Path to the AppImage
 * @param {string} appLabel - App name used for icon matching
 * @param {string} destFolder - Folder to copy the extracted icon into
 * @returns {Promise<{iconPath: string, desktopFields: Object<string,string>|null}>}
 */
async function _extractAppImageMetadata(appImagePath, appLabel, destFolder) {
  let tmpDir = "";
  try {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bashrc-appimage-icon-"));
    const tmpAppImage = path.join(tmpDir, "App.AppImage");
    copyFile(appImagePath, tmpAppImage);
    fs.chmodSync(tmpAppImage, 0o755);

    await execBash(`"${tmpAppImage}" --appimage-extract`, {
      cwd: tmpDir,
      timeout: 30_000,
    });

    const squashRoot = path.join(tmpDir, "squashfs-root");
    if (!fs.existsSync(squashRoot)) return { iconPath: "", desktopFields: null };

    // Parse .desktop entry fields
    let desktopFields = null;
    try {
      const desktopFile = fs.readdirSync(squashRoot).find((f) => f.endsWith(".desktop"));
      if (desktopFile) {
        const content = fs.readFileSync(path.join(squashRoot, desktopFile), "utf8");
        desktopFields = _parseDesktopEntry(content);
      }
    } catch {
      // ignore
    }

    // Find best icon
    const findResult = await execBash(`find -L "${squashRoot}" -type f \\( -iname "*.png" -o -iname "*.svg" \\) 2>/dev/null`, {
      cwd: tmpDir,
      timeout: 10_000,
    });
    const candidates = findResult.split("\n").filter(Boolean);

    let iconPath = "";
    if (candidates.length > 0) {
      const desktopIcon = desktopFields?.Icon || "";
      let best = "";
      let bestScore = -1;
      const labelLower = appLabel.toLowerCase();
      for (const fp of candidates) {
        const base = path.basename(fp);
        const baseLower = base.toLowerCase();
        let s = 0;
        if (desktopIcon && baseLower.replace(/\.(png|svg)$/, "") === desktopIcon.toLowerCase()) {
          s += 100;
        }
        if (baseLower.includes(labelLower)) s += 50;
        if (/\.png$/i.test(fp)) s += 10;
        const rel = path.relative(squashRoot, path.dirname(fp));
        s += Math.max(0, 5 - rel.split(path.sep).length);
        const sizeMatch = fp.match(/\/(\d+)x\d+\//);
        if (sizeMatch) s += Math.min(parseInt(sizeMatch[1], 10) / 64, 3);
        if (/\/apps\//i.test(fp)) s += 2;
        if (s > bestScore) {
          bestScore = s;
          best = fp;
        }
      }

      if (best) {
        const ext = path.extname(best);
        const destPath = path.join(destFolder, `App${ext}`);
        copyFile(best, destPath);
        iconPath = destPath;
      }
    }

    return { iconPath, desktopFields };
  } catch {
    return { iconPath: "", desktopFields: null };
  } finally {
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
}

/**
 * Installs a Linux AppImage: makes it executable, creates a .desktop shortcut,
 * and registers it in ~/.local/share/applications/.
 * @param {string} appImagePath - Full path to the .AppImage file.
 * @param {string} appLabel - App display name used for the .desktop file name.
 * @param {string} sourceFolder - Folder containing the AppImage and optional icon.
 */
async function installLinuxUniversalAppImage(appImagePath, appLabel, sourceFolder) {
  if (is_os_mac || is_os_windows || is_os_mingw64 || is_os_android_termux) return;
  if (IS_DRY_RUN) {
    log(`>> [DryRun] Would install Linux AppImage ${appLabel} at ${appImagePath}`);
    return;
  }

  log(`>> Installing Linux AppImage ${appLabel} from`, appImagePath);

  // Make executable
  await execBash(`chmod +x "${appImagePath}"`);

  // Rename to a stable App.AppImage so the folder is clean regardless of version
  const renamedPath = path.join(sourceFolder, "App.AppImage");
  if (appImagePath !== renamedPath) {
    if (fs.existsSync(renamedPath)) fs.unlinkSync(renamedPath);
    fs.renameSync(appImagePath, renamedPath);
    appImagePath = renamedPath;
  }

  // Extract metadata (icon + desktop entry) from the AppImage
  const metadata = await _extractAppImageMetadata(appImagePath, appLabel, sourceFolder);
  let iconPath = metadata.iconPath;

  // Also check for icon in source folder (prefer manually-placed icons)
  try {
    const files = fs.readdirSync(sourceFolder);
    const iconFile = files.find((f) => /\.(jpg|jpeg|png|svg)$/i.test(f));
    if (iconFile) iconPath = path.join(sourceFolder, iconFile);
  } catch {
    // ignore
  }

  // Build the .desktop content from extracted fields, with overrides.
  // Only whitelisted keys from the AppImage .desktop are inherited.
  const DESKTOP_INHERIT_KEYS = new Set(["Version", "Name", "Type", "Comment", "Categories"]);
  const desktopFields = {};
  if (metadata.desktopFields) {
    for (const key of Object.keys(metadata.desktopFields)) {
      if (DESKTOP_INHERIT_KEYS.has(key)) {
        desktopFields[key] = metadata.desktopFields[key];
      }
    }
  }
  desktopFields.Exec = appImagePath;
  if (iconPath) desktopFields.Icon = iconPath;
  desktopFields.Terminal = "false";

  const desktopContent =
    Object.keys(desktopFields).length > 0
      ? `[Desktop Entry]\n${Object.entries(desktopFields)
          .map(([k, v]) => `${k}=${v}`)
          .join("\n")}`
      : [
          "[Desktop Entry]",
          `Name=${appLabel}`,
          `Comment=${appLabel}`,
          `Exec=${appImagePath}`,
          iconPath ? `Icon=${iconPath}` : "",
          "Terminal=false",
          "Type=Application",
          "Categories=Development",
        ]
          .filter(Boolean)
          .join("\n");

  // Write to ~/.local/share/applications/
  const desktopDir = path.join(BASE_HOMEDIR_LINUX, ".local/share/applications");
  const desktopPath = path.join(desktopDir, `${appLabel}.desktop`);
  await mkdir(desktopDir);
  await writeText(desktopPath, desktopContent);

  log(`>> Desktop shortcut created: ${desktopPath}`);
}

/**
 * Force-closes a running application before installing a new version.
 * On Mac: tries graceful AppleScript quit for matching /Applications/*.app, then pkill fallback.
 * On Windows (WSL): uses taskkill via cmd.exe.
 * On Linux: uses pkill.
 * @param {string} appLabel - The app label (e.g. "sqlui-native", "display-dj")
 */
async function _forceCloseApp(appLabel) {
  if (IS_DRY_RUN) {
    log(`>> [DryRun] Would force-close ${appLabel}`);
    return;
  }

  /** @type {string} Regex-friendly pattern: dashes become dots to match both dashes and spaces. */
  const pattern = appLabel.replace(/-/g, ".");

  if (is_os_mac) {
    try {
      for (const app of _findMacAppBundles(appLabel)) {
        const name = app.replace(".app", "");
        log(`>> Force-closing ${name}`);
        await execBash(`osascript -e 'quit app "${name}"'`);
        await execBash(`pkill -fi "${pattern}"`);
      }
    } catch {
      // pkill exits non-zero when nothing matched — the app was already closed
    }
  } else if (is_os_windows) {
    await execBash(`cmd.exe /C "taskkill /F /IM ${appLabel}*" 2>/dev/null`);
  } else {
    await execBash(`pkill -fi "${pattern}"`);
  }
}

/**
 * Finds the /Applications/*.app bundles whose name matches an app label.
 * Shared by _forceCloseApp, getMacInstalledAppVersion, and the arch-mismatch probe so
 * all three agree on which bundle belongs to a label.
 *
 * Matching is dash-tolerant: dashes in the label become regex dots, so "display-dj"
 * matches both `display-dj.app` and `Display DJ.app`.
 * @param {string} appLabel - The app label (e.g. "sqlui-native", "display-dj")
 * @returns {string[]} Matching bundle names (e.g. ["Display DJ.app"]), empty when none or unreadable
 */
function _findMacAppBundles(appLabel) {
  try {
    /** @type {string} Dash-tolerant regex pattern: dashes match both dashes and spaces. */
    const pattern = appLabel.replace(/-/g, ".");
    return fs.readdirSync("/Applications/").filter((f) => f.endsWith(".app") && new RegExp(pattern, "i").test(f));
  } catch (e) {
    return [];
  }
}

/**
 * Reads CFBundleShortVersionString from a /Applications/*.app bundle whose name
 * matches the given app label. Lets downloadAndInstallBinary skip the full
 * download + mount + copy pipeline when the upstream release version equals
 * the version already installed.
 *
 * Discovery is shared with _forceCloseApp via _findMacAppBundles (dash-tolerant, so
 * "display-dj" matches both `display-dj.app` and `Display DJ.app`). For each match,
 * reads Info.plist via `defaults read`. Returns the first version-shaped string
 * (semver-ish: digits and dots), or null if no .app is found, the plist read
 * fails (e.g. display-dj's currently-funky Info.plist), or the value doesn't
 * look like a version.
 *
 * Mac-only. Returns null on every other platform.
 * @param {string} appLabel - The app label (e.g. "sqlui-native", "proxie")
 * @returns {Promise<string|null>} The installed version string (e.g. "0.4.3") or null
 */
async function getMacInstalledAppVersion(appLabel) {
  if (!is_os_mac) return null;
  for (const appName of _findMacAppBundles(appLabel)) {
    /** @type {string} Path to the bundle's Info plist (without the .plist suffix — `defaults read` adds it). */
    const plistPath = `/Applications/${appName}/Contents/Info`;
    /** @type {string} Trimmed stdout from `defaults read`. Empty on read failure (execBash swallows stderr). */
    const out = await execBash(`defaults read "${plistPath}" CFBundleShortVersionString 2>/dev/null`);
    if (/^\d+(\.\d+)+/.test(out)) return out;
  }
  return null;
}

/**
 * Resolves the main executable inside a .app bundle: `Contents/MacOS/<name>`.
 * Prefers the entry named after the bundle (the Tauri/Electron convention) and falls
 * back to the first entry, so a bundle whose executable is renamed still resolves.
 *
 * Reads the folder directly rather than `defaults read ... CFBundleExecutable` because
 * some of these bundles ship a plist `defaults` refuses to parse — the same funk that
 * makes getMacInstalledAppVersion return null for display-dj.
 * @param {string} appName - Bundle name including the .app suffix (e.g. "Display DJ.app")
 * @returns {string|null} Absolute path to the bundle executable, or null when unreadable
 */
function _getMacAppExecutablePath(appName) {
  /** @type {string} The bundle's executable folder. */
  const macosFolder = `/Applications/${appName}/Contents/MacOS`;
  try {
    /** @type {string[]} Everything shipped in Contents/MacOS. */
    const entries = fs.readdirSync(macosFolder);
    if (!entries.length) return null;
    /** @type {string} Bundle name without the .app suffix — the conventional executable name. */
    const base = appName.replace(/\.app$/, "");
    return path.join(macosFolder, entries.find((f) => f.toLowerCase() === base.toLowerCase()) || entries[0]);
  } catch (e) {
    return null;
  }
}

/**
 * Reports whether the installed copy of an app is built for the wrong CPU arch — e.g. the
 * Intel `_x64.dmg` sitting on an Apple Silicon Mac because an earlier run resolved the arch
 * from a Rosetta-translated node.
 *
 * This is what stops the version check from cementing a wrong-arch install: the Intel build
 * carries the same CFBundleShortVersionString as the arm64 build, so a version comparison
 * alone reports "already installed" forever and the user never gets the native app.
 *
 * Mac-only. Returns false on every other platform, and false whenever the bundle or its
 * executable cannot be read — an unreadable bundle is not evidence of a mismatch, and
 * guessing "mismatch" would re-download on every single run.
 * @param {string} appLabel - The app label (e.g. "display-dj")
 * @returns {Promise<boolean>} True when an installed bundle has no slice for the native arch
 */
async function isMacInstalledAppArchMismatched(appLabel) {
  if (!is_os_mac) return false;
  /** @type {string} The machine's real CPU arch (arm64 on Apple Silicon, even under Rosetta 2). */
  const nativeArch = getNativeArch();
  for (const appName of _findMacAppBundles(appLabel)) {
    const executablePath = _getMacAppExecutablePath(appName);
    if (!executablePath) continue;
    /** @type {string} `file -L` description, e.g. "Mach-O 64-bit executable arm64". Empty when unreadable. */
    const description = await execBash(`file -L "${executablePath}" 2>/dev/null`);
    if (isMachOArchMismatch(description, nativeArch)) return true;
  }
  return false;
}

/**
 * Downloads and installs a binary from a GitHub release.
 *
 * Storage strategy by platform:
 * - Mac: .dmg routed through BASHRC_TEMP_DIR (lives under /tmp until reboot),
 *   mounted and copied to /Applications/. The .dmg is throwaway.
 * - Windows: .exe MUST live on a real Windows drive — NSIS refuses to extract
 *   from `\\wsl.localhost\...` UNC paths. We stage in `~/_extra/<app>/` (the
 *   Windows-side `<winhome>/_extra/<app>/`), run the silent install, and a
 *   backgrounded subshell `rm -rf`s the staging folder once NSIS exits — so
 *   nothing lingers in `_extra/` after the run.
 * - Linux: the AppImage IS the run target, so it stays in ~/_extra/<app>/.
 *
 * On Mac and Windows, the entire pipeline is short-circuited when the installed
 * application version already equals the upstream release version —
 * unless IS_REFRESH_MODE is set (i.e. `--refresh="<script>"`), which forces
 * the reinstall, or the installed bundle turns out to be built for the wrong
 * CPU arch (an Intel build on Apple Silicon), which no version comparison can
 * see. Saves the ~30-300 MB download + dmg mount + cp on every run.
 *
 * Returns a boolean so callers can gate post-install side effects (e.g.
 * display-dj's `tccutil reset Accessibility`, which forces the user to
 * re-grant permission and must only run on actual upgrades, not no-op skips).
 * @param {string} repo - GitHub repo identifier (e.g. "synle/sqlui-native")
 * @param {function(string, boolean): string} getFileName - Callback that receives the release version and isArm64 flag, returns the platform-specific file name
 * @returns {Promise<boolean>} True if an install was attempted, false if skipped because the installed version already matches upstream
 */
async function downloadAndInstallBinary(repo, getFileName) {
  const isUrl = repo.includes("://");
  const appLabel = isUrl ? path.basename(repo).replace(/\.[^.]+$/, "") : repo.split("/")[1];
  const version = isUrl ? "" : await fetchGitHubReleaseVersion(repo);
  // getNativeArch(), never process.arch/os.arch(): on Apple Silicon a Rosetta-translated
  // node reports x64 and would pick the Intel asset (Display.DJ_<ver>_x64.dmg) forever.
  const isArm64 = getNativeArch() === "arm64";
  const ver = version.replace(/^v/, "");
  const fileName = isUrl ? path.basename(repo) : getFileName(ver, isArm64);
  const url = isUrl ? repo : `https://github.com/${repo}/releases/download/${version}/${fileName}`;

  // Mac: skip the whole pipeline when the installed app version matches upstream.
  // IS_REFRESH_MODE (set by `--refresh="<script>"`) is the explicit force-reinstall override.
  if (is_os_mac && !IS_REFRESH_MODE && version) {
    const installed = await getMacInstalledAppVersion(appLabel);
    if (installed === ver) {
      // Same version can still be the wrong build: an earlier run resolving the arch from
      // a translated node installed the Intel slice, and versions match forever after.
      if (await isMacInstalledAppArchMismatched(appLabel)) {
        log(`>> ${appLabel} ${ver} is installed but not built for ${getNativeArch()} — reinstalling with ${fileName}`);
      } else {
        log(`>> ${appLabel} ${ver} already installed — skipping (pass --refresh="${appLabel}" to force)`);
        return false;
      }
    } else if (installed) {
      log(`>> ${appLabel}: installed ${installed} → upstream ${ver}, upgrading`);
    }
  }

  // Windows installers are throwaway NSIS payloads, so compare the installed app's
  // uninstall-registry version before staging or downloading another setup.exe.
  if (is_os_windows && !IS_REFRESH_MODE && version) {
    const installed = await getWindowsInstalledAppVersion(appLabel);
    if (installed === ver) {
      log(`>> ${appLabel} ${ver} already installed - skipping (pass --refresh="${appLabel}" to force)`);
      return false;
    }
    if (installed) log(`>> ${appLabel}: installed ${installed}  upstream ${ver}, upgrading`);
  }

  const legacyExtraPath = await getCustomTweaksPath(appLabel);
  // Mac throws away the .dmg via BASHRC_TEMP_DIR. Windows MUST stage on a real
  // drive for NSIS, so we re-use ~/_extra/<app>/ and clean it up after install.
  // Linux AppImages are the run target — they stay in ~/_extra/<app>/.
  const targetPath = is_os_mac ? path.join(BASHRC_TEMP_DIR, appLabel) : legacyExtraPath;

  log(`>> Installing ${appLabel} ${version} to:`, targetPath);

  // Linux: skip re-download if an AppImage already exists in the target folder.
  if (
    !is_os_mac &&
    !is_os_windows &&
    !is_os_mingw64 &&
    !is_os_android_termux &&
    !IS_REFRESH_MODE &&
    pathExists(targetPath, /\.AppImage$/, "file")
  ) {
    log(`>> ${appLabel} ${ver} already installed — skipping (pass --refresh="${appLabel}" to force)`);
    return false;
  }

  await _forceCloseApp(appLabel);

  // Reap any legacy ~/_extra/<app>/ leftover from a prior Mac run that parked the .dmg there.
  if (is_os_mac && targetPath !== legacyExtraPath) await deleteFolder(legacyExtraPath);

  await deleteFolder(targetPath);
  await mkdir(targetPath);

  const destination = path.join(targetPath, fileName);

  await writeJson(path.join(targetPath, "App.json"), {
    repo,
    destination,
    appLabel,
    targetPath,
  });

  const ok = await downloadAssetWithFallback(repo, url, destination);

  if (ok) {
    log(`>> ${appLabel} ${version} downloaded:`, destination);
    await installMacDmg(destination);
    await installWindowsSetupExe(destination, appLabel, targetPath);
    await installLinuxUniversalAppImage(destination, appLabel, targetPath);
  }
  return true;
}

/**
 * Downloads or refreshes a GitHub-release AppImage at a caller-selected stable path.
 * A sibling JSON stamp records the release version and asset URL, so unchanged images skip downloads.
 * The installer renames a same-filesystem temporary copy over the target, so a running AppImage does not block replacement.
 * @param {string} repo - GitHub repository identifier (for example, "owner/app")
 * @param {function(string, boolean): string} getFileName - Resolves the asset filename from the version and native-architecture flag
 * @param {string} destination - Stable path for the installed AppImage
 * @returns {Promise<boolean>} True when the image is current or installed; false when download fails
 */
async function downloadAndInstallAppImage(repo, getFileName, destination) {
  const version = await fetchGitHubReleaseVersion(repo);
  const versionWithoutPrefix = version.replace(/^v/, "");
  const isArm64 = getNativeArch() === "arm64";
  const fileName = getFileName(versionWithoutPrefix, isArm64);
  const url = `https://github.com/${repo}/releases/download/${version}/${fileName}`;
  const stampPath = getInstalledVersionStampPath(destination);
  const stamp = await readJson`${stampPath}`;
  const appLabel = path.basename(destination).replace(/\.AppImage$/i, "");

  if (!IS_REFRESH_MODE && (await pathExists(destination, undefined, "file")) && stamp.version === version && stamp.url === url) {
    log(`>> ${appLabel} ${version} already installed — skipping (pass --refresh="${appLabel}" to force)`);
    return true;
  }

  const stageFolder = path.join(BASHRC_TEMP_DIR, "appimages", appLabel);
  const stagePath = path.join(stageFolder, fileName);
  log(`>> Installing ${appLabel} ${version} to:`, destination);
  await mkdir(stageFolder);
  await mkdir(path.dirname(destination));
  await deleteFile(stagePath);

  if (IS_DRY_RUN) {
    log(`>> [DryRun] Would download ${url} to ${destination}`);
    return true;
  }

  const downloaded = await downloadAssetWithFallback(repo, url, stagePath);
  if (!downloaded) return false;

  const replacementFolder = fs.mkdtempSync(path.join(path.dirname(destination), `.${appLabel}-install-`));
  const replacementPath = path.join(replacementFolder, path.basename(destination));
  try {
    await copyFile(stagePath, replacementPath);
    fs.chmodSync(replacementPath, 0o755);
    fs.renameSync(replacementPath, destination);
  } finally {
    await deleteFolder(replacementFolder);
  }
  await writeJson(stampPath, {
    repo,
    version,
    url,
    installedAt: new Date().toISOString(),
  });
  log(`>> ${appLabel} ${version} installed:`, destination);
  return true;
}

// --- Profile Registration ---

/**
 * Buffer for profile block registrations. Keyed by profilePath, each value is a Map of configKey → {content, isPrepend, isRemove}.
 * Flushed by flushProfileBlocks() after doWork()/undoWork() completes.
 * @type {Map<string, Map<string, {content: string, isPrepend: boolean, isRemove: boolean}>>}
 */
const _profileBlockBuffer = new Map();

/**
 * Validates bash syntax of a content block by running `bash -n` via stdin pipe.
 * Uses `require("child_process").execSync` with `input` instead of the project's
 * `execBash` helper or inline heredocs because:
 *   1. The old heredoc approach (`bash -n <<'EOF'\n...\nEOF`) broke when content
 *      contained nested heredocs (e.g. the spec autocomplete template's `__SPEC_EOF__`)
 *      or was too large for inline shell arguments — caused false syntax failures on
 *      RHEL/Fedora and mac CI builds.
 *   2. The stdin `input` option pipes content directly to bash without shell escaping
 *      or argument length limits, handling nested heredocs and large blocks cleanly.
 *   3. Direct `require("child_process")` avoids the mocked `execSync` in the test
 *      sandbox, where `fs.writeFileSync` and `process.pid` are also unavailable.
 * @param {string} content - The bash content to validate
 * @param {string} blockName - The block name for error context
 * @returns {string|null} Error message string if invalid, null if valid
 */
function _validateBashSyntax(content, blockName) {
  try {
    require("child_process").execSync("bash -n", {
      input: content,
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    return null;
  } catch (err) {
    const stderr = (err.stderr || "").trim();
    return stderr || `bash -n failed for block "${blockName}"`;
  }
}

/**
 * Buffers a config block for later batch writing by flushProfileBlocks().
 * Generic version that works with any profile file path.
 * Content is inserted directly without wrapping. Code folding via `{ }` braces is intentionally
 * not supported — it caused bugs with comment-only blocks (bash `{ }` requires at least one real
 * command), corrupted profiles on false-positive syntax validation, and added complexity for
 * minimal editor benefit.
 * Note: configKey must not contain `/` — slashes in BEGIN/END markers cause Prettier to insert stray blank lines. Use `-` instead.
 * @param {Object} options
 * @param {string} options.profilePath - The file path to read/write the config block
 * @param {string} options.configKey - The config key for the text block (avoid `/` in names)
 * @param {string} options.content - The content to register
 * @param {boolean} [options.isPrepend=false] - When true, prepends the block; when false, appends it
 */
function registerProfileBlock({ profilePath, configKey, content, isPrepend = false }) {
  log(`>> Register ProfileBlock`, colorRed(configKey), profilePath);

  let wrappedContent = content;
  const isBashProfile = !profilePath.includes("powershell");
  if (isBashProfile) {
    const syntaxError = _validateBashSyntax(wrappedContent, configKey);
    if (syntaxError) {
      log(colorBgRed(`>>>> INVALID BASH SYNTAX in block "${configKey}":`), syntaxError);
      wrappedContent = `echo '[bashrc] WARNING: invalid bash syntax detected in block "${configKey}" in "${profilePath}" — block skipped' >&2`;
    }
  }

  if (!_profileBlockBuffer.has(profilePath)) {
    _profileBlockBuffer.set(profilePath, new Map());
  }
  // Guard: silent overwrites have caused real data loss (e.g. mac/_only.js calling
  // registerPlatformTweaks("Mac", ...) twice — the second call clobbered the alias block).
  // Force callers to use a distinct sub-key (e.g. "Foo - bar") for additional blocks.
  if (_profileBlockBuffer.get(profilePath).has(configKey)) {
    throw new Error(
      `Duplicate profile block key "${configKey}" for ${profilePath} — use a distinct sub-key like "${configKey} - <subname>" instead`,
    );
  }
  _profileBlockBuffer.get(profilePath).set(configKey, { content: wrappedContent, isPrepend, isRemove: false });
}

/**
 * Flush all buffered profile block registrations to disk.
 * For each profilePath, reads the file once (readText resolves SOURCE includes automatically),
 * applies all pending block updates via replaceBlocks, and writes once.
 * @param {boolean} [immediate=false] - When true, always processes BASH_SYLE_PATH even if no blocks are buffered (expands short-form markers)
 */
async function flushProfileBlocks(immediate = false) {
  if (immediate && !_profileBlockBuffer.has(BASH_SYLE_PATH)) {
    _profileBlockBuffer.set(BASH_SYLE_PATH, new Map());
  }

  if (_profileBlockBuffer.size > 0) {
    for (const [profilePath, blockEntries] of _profileBlockBuffer) {
      const fileSize = (await readText`${profilePath}`).length;
      let textContent = await readText`${profilePath}`;
      const blockKeys = [...blockEntries.keys()];

      log(`>> Flush start: ${profilePath} (${fileSize} chars, ${blockEntries.size} blocks: ${blockKeys.join(", ")})`);

      // Expand short-form markers before any block updates.
      textContent = _expandShortFormMarkers(textContent, "#");

      // Separate into three groups: removals (replace-only), prepends, appends
      const removeMap = {};
      const prependMap = {};
      const appendMap = {};
      for (const [configKey, { content, isPrepend, isRemove }] of blockEntries) {
        if (isRemove) {
          removeMap[configKey] = content;
        } else if (isPrepend) {
          prependMap[configKey] = content;
        } else {
          appendMap[configKey] = content;
        }
      }

      // Apply removals first (no insertMode — only replaces existing blocks)
      if (Object.keys(removeMap).length > 0) {
        log(`>>> Removing ${Object.keys(removeMap).length} block(s): ${Object.keys(removeMap).join(", ")}`);
        textContent = replaceBlocks(textContent, removeMap, "#", "");
      }
      // Apply prepends, then appends
      if (Object.keys(prependMap).length > 0) {
        log(`>>> Prepending ${Object.keys(prependMap).length} block(s): ${Object.keys(prependMap).join(", ")}`);
        textContent = cleanupExtraWhitespaces(replaceBlocks(textContent, prependMap, "#", "", "prepend"));
      }
      if (Object.keys(appendMap).length > 0) {
        log(`>>> Appending ${Object.keys(appendMap).length} block(s): ${Object.keys(appendMap).join(", ")}`);
        textContent = cleanupExtraWhitespaces(replaceBlocks(textContent, appendMap, "#", "", "append"));
      }

      // Warn once with the original counts, then keep the first complete copy of each block.
      const beginMatches = textContent.match(/^# BEGIN .+$/gm) || [];
      const beginCounts = {};
      for (const marker of beginMatches) {
        beginCounts[marker] = (beginCounts[marker] || 0) + 1;
      }
      const duplicates = Object.entries(beginCounts).filter(([, count]) => count > 1);
      if (duplicates.length > 0) {
        log(colorRed(`>>> WARNING: Duplicate BEGIN blocks detected after flush in ${profilePath}:`));
        for (const [marker, count] of duplicates) {
          log(colorRed(`>>>   ${marker} (${count}x)`));
        }

        const lines = textContent.split("\n");
        const cleanedLines = [];
        const seenMarkers = new Set();
        for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
          const beginMatch = lines[lineIndex].match(/^# BEGIN (.+)$/);
          if (!beginMatch) {
            cleanedLines.push(lines[lineIndex]);
            continue;
          }

          const markerKey = beginMatch[1];
          if (!seenMarkers.has(markerKey)) {
            seenMarkers.add(markerKey);
            cleanedLines.push(lines[lineIndex]);
            continue;
          }

          const markerStack = [markerKey];
          let endIndex = -1;
          for (let blockIndex = lineIndex + 1; blockIndex < lines.length; blockIndex++) {
            const nestedBegin = lines[blockIndex].match(/^# BEGIN (.+)$/);
            if (nestedBegin) {
              markerStack.push(nestedBegin[1]);
              continue;
            }

            const endMatch = lines[blockIndex].match(/^# END (.+)$/);
            if (!endMatch || markerStack[markerStack.length - 1] !== endMatch[1]) continue;
            markerStack.pop();
            if (markerStack.length === 0) {
              endIndex = blockIndex;
              break;
            }
          }

          if (endIndex === -1) {
            cleanedLines.push(lines[lineIndex]);
            continue;
          }
          lineIndex = endIndex;
        }
        textContent = cleanedLines.join("\n");
      }

      await writeText(profilePath, textContent);
      log(`>> Flush done: ${profilePath} (${textContent.length} chars)`);
    }

    _profileBlockBuffer.clear();
  }
}

/**
 * Updates a config block in BASH_SYLE_PATH. Empty BEGIN/END markers are
 * pre-placed by bash-syle-content.js so blocks update in place at a fixed position.
 * @param {string} configKey - The config key for the text block
 * @param {string} content - The content to register
 */
function registerWithBashSyleProfile(configKey, content) {
  registerProfileBlock({ profilePath: BASH_SYLE_PATH, configKey, content });
}

/**
 * Appends a PowerShell config block to POWERSHELL_SYLE_PATH.
 * The profile template is written by windows/_init.js;
 * this function appends blocks to the end, matching how registerWithBashSyleProfile works.
 * @param {string} configKey - The config key for the text block
 * @param {string} content - The PowerShell content to register
 */
function registerWithPowershellProfile(configKey, content) {
  registerProfileBlock({
    profilePath: POWERSHELL_SYLE_PATH,
    configKey,
    content,
  });
}

/**
 * Registers an autocomplete config block in BASH_SYLE_PATH.
 * Used by bash-autocomplete-*.js scripts to register autocomplete blocks.
 * @param {string} configKey - The config key for the text block
 * @param {string} content - The content to register
 */
function registerWithBashSyleAutocompleteWithRawContent(configKey, content) {
  registerProfileBlock({ profilePath: BASH_SYLE_PATH, configKey, content });
}

/**
 * Registers a platform-specific tweaks file with BASH_SYLE_PATH and writes the tweaks content.
 * Pass `subKey` when a platform needs more than one block (e.g. base aliases + iTerm2 integration).
 * Without `subKey` the configKey is `"<platformName> OS-specific Tweaks"`; with it, `"<platformName> OS-specific Tweaks - <subKey>"`.
 * @param {string} platformName - Display name (e.g. "Mac", "Ubuntu")
 * @param {string} content - The tweaks content to append to the profile
 * @param {string} [subKey] - Optional sub-key to distinguish multiple blocks for the same platform
 */
function registerPlatformTweaks(platformName, content, subKey) {
  const configKey = subKey ? `${platformName} OS-specific Tweaks - ${subKey}` : `${platformName} OS-specific Tweaks`;
  registerProfileBlock({ profilePath: BASH_SYLE_PATH, configKey, content });
}

/**
 * Buffers a config block removal by registering empty content for the given key.
 * The actual write happens when flushProfileBlocks() is called.
 * @param {object} options - Configuration options.
 * @param {string} options.profilePath - The profile file path
 * @param {string} options.configKey - The config key identifying the block to remove
 * @param {string} [options.commentPrefix='#'] - The comment character/prefix
 */
function removeProfileBlock({ profilePath, configKey, commentPrefix = "#" }) {
  log(`>> Remove ProfileBlock`, colorRed(configKey), profilePath);
  if (!_profileBlockBuffer.has(profilePath)) {
    _profileBlockBuffer.set(profilePath, new Map());
  }
  _profileBlockBuffer.get(profilePath).set(configKey, { content: "", isPrepend: false, isRemove: true });
}

/**
 * Removes a config block from BASH_SYLE_PATH.
 * @param {string} configKey - The config key for the text block to remove
 */
function removeFromBashSyleProfile(configKey) {
  removeProfileBlock({ profilePath: BASH_SYLE_PATH, configKey });
}

/**
 * Removes a config block from POWERSHELL_SYLE_PATH.
 * @param {string} configKey - The config key for the text block to remove
 */
function removeFromPowershellProfile(configKey) {
  removeProfileBlock({ profilePath: POWERSHELL_SYLE_PATH, configKey });
}

// --- Guard Clauses ---
/**
 * Sentinel error thrown by guard functions to skip the current script without killing the process.
 * In bundled execution, the per-script try/catch catches this and silently moves to the next script.
 */
class ScriptSkipError extends Error {
  constructor(message) {
    super(message);
    this.name = "ScriptSkipError";
  }
}

/**
 * Guard clause: exits the process based on whether the given path exists or not.
 * @param {string} targetPath - The path to check
 * @param {boolean} [exitIfFound=false] - If true, exits when path exists. If false, exits when path does not exist.
 * @param {string} [message] - Optional message (defaults to "Skipped : Found Folder" or "Skipped : Not Found")
 */
function exitIfPathCheck(targetPath, exitIfFound = false, message) {
  const found = pathExists(targetPath);
  if (exitIfFound ? found : !found) {
    const defaultMessage = exitIfFound ? "Skipped : Found Folder" : "Skipped : Not Found";
    throw new ScriptSkipError(`${message || defaultMessage} ${targetPath}`);
  }
}

/**
 * Guard clause: exits the process if the given path does not exist.
 * @param {string} targetPath - The path to check
 * @param {string} [message] - Optional message (defaults to "Skipped : Not Found")
 */
function exitIfPathNotFound(targetPath, message) {
  return exitIfPathCheck(targetPath, false, message);
}

/**
 * Guard clause: exits the process if the given path already exists.
 * @param {string} targetPath - The path to check
 * @param {string} [message] - Optional message (defaults to "Skipped : Found Folder")
 */
function exitIfPathFound(targetPath, message) {
  return exitIfPathCheck(targetPath, true, message);
}

/**
 * Guard clause: exits the process if the current OS matches any of the given OS flags.
 * Used by individual scripts to self-guard against unsupported platforms.
 * @param {...string} osFlags - OS flag names to check (e.g. "is_os_android_termux", "is_os_arch_linux")
 */
function exitIfUnsupportedOs(...osFlags) {
  const flags = osFlags.flat();
  for (const flag of flags) {
    if (global[flag]) {
      throw new ScriptSkipError(`Not supported on ${flag}`);
    }
  }
}

/**
 * Guard clause: throws ScriptSkipError if the current OS is a limited-support platform (LIMITED_SUPPORT_OSES).
 * Throwing propagates up to the script runner, which catches ScriptSkipError and stops the current script.
 */
function exitIfLimitedSupportOs() {
  return exitIfUnsupportedOs(LIMITED_SUPPORT_OSES);
}

/**
 * Guard clause: exits the process if the current OS does NOT match any of the given OS flags.
 * Inverse of exitIfUnsupportedOs — use this to restrict a script to specific platforms only.
 * @param {...string} osFlags - OS flag names that are allowed (e.g. "is_os_mac", "is_os_windows")
 */
function exitIfNotTargetOs(...osFlags) {
  const flags = osFlags.flat();
  for (const flag of flags) {
    if (global[flag]) {
      return;
    }
  }
  throw new ScriptSkipError(`Only supported on ${flags.join(", ")}`);
}

/**
 * Skips the current script when it runs on a gaming system.
 * @returns {void}
 * @throws {ScriptSkipError} When the gaming-system flag is true.
 */
function exitIfGameSystem() {
  if (global.is_system_gaming) {
    throw new ScriptSkipError("Not installed on gaming systems");
  }
}

/**
 * Skips the current script unless it runs on a gaming system.
 * @returns {void}
 * @throws {ScriptSkipError} When the gaming-system flag is false.
 */
function exitIfNotGameSystem() {
  if (!global.is_system_gaming) {
    throw new ScriptSkipError("Only supported on gaming systems");
  }
}

/**
 * Guard clause: exits the process if not running as root/sudo.
 * Used by .su.js scripts to ensure they have the required privileges.
 */
function exitIfNotSudo() {
  if (IS_DRY_RUN) return;
  if (typeof process.getuid === "function" && process.getuid() !== 0) {
    throw new ScriptSkipError("Requires sudo/root privileges");
  }
}

/**
 * Guard clause: exits the process if no GUI display surface is available.
 * Use at the top of any script that installs or configures a GUI-only app — on a
 * headless box (server, container, CI, ssh session) that work is pure waste.
 *
 * Reads the is_gui / is_gui_x11 / is_gui_wayland flags exported by
 * `_detect_gui_flags()` in software/bootstrap/common-env.sh — the single source of
 * truth shared with bash's `((is_gui))` checks.
 *
 * @param {"any"|"x11"|"wayland"} [mode="any"] - Which display surface is required.
 *   "any" for GUI apps, "x11"/"wayland" when the script needs a server-specific tool.
 */
function exitIfNoGui(mode = "any") {
  const flags = { any: is_gui, x11: is_gui_x11, wayland: is_gui_wayland };
  if (!(mode in flags)) {
    throw new Error(`exitIfNoGui: unknown mode '${mode}' (expected: any, x11, wayland)`);
  }
  if (!flags[mode]) {
    const label = mode === "any" ? "No GUI display available" : `No ${mode} display server available`;
    throw new ScriptSkipError(`${label} (headless host or ssh session)`);
  }
}

/**
 * Guard clause: exits if no Chromium-based browser (Chrome, Brave, Edge, Chromium) is installed.
 * Strict — applies the static probe verdict on every platform. Use this when the caller truly
 * needs a Chromium browser present right now (config writes, profile edits). For "install a
 * Chromium extension" callers — where mac/windows detection is unreliable due to per-user /
 * store / MSIX install layouts — use exitIfCannotInstallChromiumExtension() instead.
 */
function exitIfNoChromiumBrowser() {
  if (!hasChromiumBrowser) {
    throw new ScriptSkipError("No Chromium browser found (Chrome/Brave/Edge)");
  }
}

/**
 * Guard clause for Chromium extension installers (url-porter, skippy-ff, etc.).
 * Wraps exitIfNoChromiumBrowser with a lenient fallthrough on mac/windows: those platforms
 * have countless install layouts (per-user %LOCALAPPDATA%, Microsoft Store, MSIX, dev/canary
 * channels, custom paths) that the static probe can't enumerate cleanly, so we'd rather
 * attempt the extension install than silently skip on a box that actually has Chrome in an
 * unrecognized location. Linux probe (apt/snap-managed /usr/bin entries) is reliable, so
 * the guard stays strict there — no point dropping an extension where no browser will load it.
 */
function exitIfCannotInstallChromiumExtension() {
  if (hasChromiumBrowser) return;
  if (is_os_mac || is_os_windows) return;
  exitIfNoChromiumBrowser();
}

/**
 * Removes empty BEGIN/END marker pairs (where the content between markers is blank after trimming).
 * Also removes empty SOURCE_BEGIN/SOURCE_END pairs and unexpanded SOURCE markers.
 * Useful for cleaning up pre-placed dummy markers that were never filled.
 * @param {string} text - The text content to clean
 * @param {string} [commentPrefix='#'] - The comment character/prefix
 * @returns {string} The text with empty marker pairs removed
 */
function removeEmptyBlocks(text, commentPrefix = "#") {
  const longFormPattern = new RegExp(
    `${commentPrefix} ${TEXT_BLOCK_START_MARKER} [^\\r\\n]+\\r?\\n\\s*${commentPrefix} ${TEXT_BLOCK_END_MARKER} [^\\r\\n]*`,
    "g",
  );
  const sourceLongFormPattern = new RegExp(
    `${commentPrefix} ${TEXT_BLOCK_SOURCE_START_MARKER} [^\\r\\n]+\\r?\\n\\s*${commentPrefix} ${TEXT_BLOCK_SOURCE_END_MARKER} [^\\r\\n]*`,
    "g",
  );
  const shortKeywords = `${TEXT_BLOCK_SHORT_MARKER}|${TEXT_BLOCK_ALIAS_MARKER}`;
  const shortFormPattern = new RegExp(`${commentPrefix} (?:${shortKeywords})\\s+[^a-zA-Z0-9]*[^\\r\\n]+`, "g");
  const sourcePattern = new RegExp(`${commentPrefix} ${TEXT_BLOCK_SOURCE_MARKER}\\s+[^\\r\\n]+`, "g");
  return text
    .replace(longFormPattern, "")
    .replace(sourceLongFormPattern, "")
    .replace(shortFormPattern, "")
    .replace(sourcePattern, "")
    .trim();
}

/**
 * Splits text into unique, trimmed lines, filtering out empty lines and comment lines (// # *).
 * @param {...string} texts - One or more text strings to split
 * @returns {string[]} Array of unique, non-empty, non-comment lines
 */
function convertTextToList(...texts) {
  return convertRawTextToList(...texts).filter((s) => !!s && !s.match(/^\s*\/\/\/*/) && !s.match(/^\s*#+/) && !s.match(/^\s*[*]+/));
}

/**
 * Splits text into a deduplicated array of unique, non-empty, non-comment, trimmed lines.
 * Same filtering as `convertTextToList` but deduplicates the result.
 * @param {...string} texts - One or more text strings to split
 * @returns {string[]} Deduplicated array of non-empty, non-comment lines
 */
function convertTextToSet(...texts) {
  return [...new Set(convertTextToList(...texts))];
}

/**
 * Splits text into unique, trimmed lines (including empty and comment lines).
 * @param {...string} texts - One or more text strings to split
 * @returns {string[]} Array of unique, trimmed lines
 */
function convertRawTextToList(...texts) {
  const text = [...texts].join("\n");

  const items = text.split("\n").map((s) => s.trim());

  return items;
}

/**
 * Parses hosts-file formatted text into a deduplicated array of hostnames.
 * Strips leading IP addresses and filters to valid hostname patterns.
 * @param {...string} texts - One or more hosts-file formatted text strings
 * @returns {string[]} Unique hostnames extracted from the input
 */
function convertTextToHosts(...texts) {
  const hosts = convertRawTextToList(...texts)
    .map((s) => s.replace(/^[0-9]+.[0-9]+.[0-9]+.[0-9]+[ ]*/, "").trim())
    .filter(
      (s) =>
        s.length > 0 && !/^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(s) && s.match(/^[0-9a-zA-Z-.]+/) && s.match(/^[0-9a-zA-Z-.]+/)[0] === s,
    );
  return [...new Set(hosts)];
}

/**
 * Lowercases and deduplicates hosts, then optionally adds selective www variants.
 * When enabled, only two-label hostnames receive a www variant.
 * @param {string[]} hosts - Array of hostnames to consolidate.
 * @param {{addWww?: boolean}} [options] - Whether to synthesize www variants.
 * @returns {string[]} Deduplicated lowercase hosts with configured www variants.
 */
function consolidateHosts(hosts, options = {}) {
  const normalizedHosts = [...new Set(hosts.map((host) => host.toLowerCase()))];
  if (options.addWww === false) return normalizedHosts;

  const canonicalHosts = [...new Set(normalizedHosts.map((host) => host.replace(/^www\./, "")))];
  const expandedHosts = canonicalHosts.flatMap((host) => (host.split(".").length === 2 ? [host, `www.${host}`] : [host]));
  return [...new Set(expandedHosts)];
}

/**
 * Trims leading spaces from each line of a text block by a specified or auto-detected amount.
 * If spaceToTrim is not provided, it is inferred from the indentation of the first non-empty line.
 * @param {string} text - The multiline text to dedent
 * @param {number} [spaceToTrim] - Number of leading spaces to remove from each line. Auto-detected if omitted.
 * @returns {string} The dedented text
 */
function trimLeftSpaces(text, spaceToTrim) {
  const lines = text.split("\n");

  if (spaceToTrim === undefined) {
    const firstLine = lines.find((line) => line.trim());
    if (!firstLine) return text;
    const match = firstLine.match(/^[ ]+/);
    if (!match) return text;
    spaceToTrim = match[0].length;
  }

  return lines
    .map((line) => {
      const match = line.match(/^[ ]+/);
      const myLeftSpaces = match ? match[0].length : 0;
      return line.substring(Math.min(spaceToTrim, myLeftSpaces));
    })
    .join("\n");
}

/**
 * Base tagged template literal for all other template literals (`code`, `list`, `set`, `json`, `readText`, `readJson`).
 * Concatenates parts into a single string, treating `null` and `undefined` as empty strings.
 * Unescapes `\$`, `\``, and `\\` to their literal characters.
 * @param {TemplateStringsArray} strings - Template literal string segments
 * @param {...*} values - Interpolated values
 * @returns {string} The concatenated string
 */
function text(strings, ...values) {
  let raw = "";
  for (let i = 0; i < strings.raw.length; i++) {
    raw += strings.raw[i];
    if (i < values.length) raw += values[i] == null ? "" : String(values[i]);
  }
  return raw.replace(/\\([`$\\])/g, "$1");
}

/**
 * Tagged template literal for inline code blocks.
 * Dedents via `trimLeftSpaces`, trims trailing whitespace per line, and trims the final result.
 * Supports JS interpolation — `${expr}` values are spliced into the result.
 * @param {TemplateStringsArray} strings - Template literal string segments
 * @param {...*} values - Interpolated values
 * @returns {string} The dedented, trimmed raw text
 */
function code(strings, ...values) {
  return trimLeftSpaces(text(strings, ...values))
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .trim();
}

/**
 * Tagged template literal that returns a deduplicated list from raw text.
 * Combines `code` (dedent + trim) with `convertTextToList` (split, dedup, filter comments).
 * Supports JS interpolation — `${expr}` values are spliced into the result.
 * @param {TemplateStringsArray} strings - Template literal string segments
 * @param {...*} values - Interpolated values
 * @returns {string[]} Array of unique, non-empty, non-comment lines
 */
function list(strings, ...values) {
  return convertTextToList(code(strings, ...values));
}

/**
 * Tagged template literal that returns a deduplicated array from raw text.
 * Combines `code` (dedent + trim) with `convertTextToSet` (split, dedup, filter comments).
 * Supports JS interpolation — `${expr}` values are spliced into the result.
 * @param {TemplateStringsArray} strings - Template literal string segments
 * @param {...*} values - Interpolated values
 * @returns {string[]} Deduplicated array of non-empty, non-comment lines
 */
function set(strings, ...values) {
  return convertTextToSet(code(strings, ...values));
}

/**
 * Tagged template literal that parses JSONC (JSON with comments) from inline content.
 * Combines `code` (dedent + trim) with `parseJsonWithComments` (strip comments, parse JSON).
 * Supports JS interpolation — `${expr}` values are spliced into the result.
 * @param {TemplateStringsArray} strings - Template literal string segments
 * @param {...*} values - Interpolated values
 * @returns {*} The parsed JSON value (object, array, etc.)
 */
function json(strings, ...values) {
  try {
    return parseJsonWithComments(code(strings, ...values));
  } catch (e) {
    log("ERROR json tagged template:", e.message);
    return {};
  }
}

/** @type {Set<string>} Files currently being SOURCE-expanded (recursion guard) */
const _sourceExpansionStack = new Set();

/** @type {Map<string, string>} Cache of resolved SOURCE file content (keyed by srcFile path, value is final processed content with metadata) */
const _sourceContentCache = new Map();

/** @type {Object<string, string>} Extension-to-comment-prefix map for SOURCE marker expansion */
const _SOURCE_COMMENT_PREFIXES = {
  ".js": "//",
  ".jsx": "//",
  ".ts": "//",
  ".tsx": "//",
  ".mjs": "//",
  ".sh": "#",
  ".bash": "#",
  ".zsh": "#",
  ".ps1": "#",
};

/**
 * Resolves SOURCE markers in file content read by readText.
 * Expands short-form SOURCE markers into SOURCE_BEGIN/SOURCE_END pairs,
 * reads the referenced files, and inlines their content. All in-memory — never writes back.
 * Caches resolved source file content so repeated includes (e.g. editor.common.js in 3 scripts) only read once.
 * @param {string} filePath - The file path (for comment prefix detection and recursion guard)
 * @param {string} content - The file content
 * @returns {Promise<string>} Content with SOURCE markers resolved
 */
async function _resolveSourceIncludes(filePath, content) {
  if (!content || _sourceExpansionStack.has(filePath)) return content;

  const ext = path.extname(filePath).toLowerCase();
  const commentPrefix = _SOURCE_COMMENT_PREFIXES[ext];
  if (!commentPrefix) return content;

  const sourceResult = _expandSourceMarkers(content, commentPrefix);
  if (sourceResult.sourceFiles.length === 0) return sourceResult.content;

  content = sourceResult.content;
  _sourceExpansionStack.add(filePath);

  /** @type {Object<string, string>} */
  const sourceBlockMap = {};
  for (const srcFile of sourceResult.sourceFiles) {
    const cacheKey = `${commentPrefix}:${srcFile}`;
    if (_sourceContentCache.has(cacheKey)) {
      sourceBlockMap[srcFile] = _sourceContentCache.get(cacheKey);
      continue;
    }
    let fileContent = (await readText`${srcFile}`).trim();
    if (fileContent) {
      if (/\.(sh|bash|zsh)$/.test(srcFile)) {
        fileContent = fileContent.replace(/^#!.*\n/, "");
      }
      try {
        const stat = fs.statSync(srcFile);
        const md5 = await md5Hash(fileContent);
        const size = stat.size < 1024 ? `${stat.size} B` : `${(stat.size / 1024).toFixed(1)} KB`;
        const mtime = stat.mtime;
        const date = `${mtime.getFullYear()}-${String(mtime.getMonth() + 1).padStart(2, "0")}-${String(mtime.getDate()).padStart(2, "0")}`;
        fileContent = `${commentPrefix} ${srcFile} | ${md5} | ${size} | ${date}\n${fileContent.trim()}`;
      } catch (_) {
        // skip metadata if stat fails (e.g. remote mode)
      }
      _sourceContentCache.set(cacheKey, fileContent);
      sourceBlockMap[srcFile] = fileContent;
    } else {
      log(`>> SOURCE marker: file not found: ${srcFile}, will be stripped`);
    }
  }

  _sourceExpansionStack.delete(filePath);

  if (Object.keys(sourceBlockMap).length > 0) {
    content = _replaceSourceBlocks(content, sourceBlockMap, commentPrefix, "");
  }

  return content;
}

/**
 * Tagged template literal that reads text from a file path or URL.
 * 3-tier detection: URL (http) → fetch, absolute path (/ or ~) → fs read, repo-relative → cat/fetch.
 * After reading, automatically resolves any SOURCE markers in-memory (never writes back to source).
 * Returns a promise — use with `await`. Always use literal form: `await readText\`path\`` or `await readText\`$\{expr}\``.
 * @param {TemplateStringsArray} strings - Template literal string segments
 * @param {...*} values - Interpolated values
 * @returns {Promise<string>} The file/URL content as a string
 */
async function readText(strings, ...values) {
  const target = text(strings, ...values).trim();

  // tier 1: URL — fetch via curl / fetch
  if (target.startsWith("http")) {
    return _readTextFromURL(target);
  }

  /** @type {string} */
  let content;

  // tier 2: absolute / home path — read from local filesystem
  if (target.startsWith("/") || target.startsWith("~")) {
    content = await _readTextFromFile(target);
  }
  // tier 3: repo-relative path — file read if local repo, URL fetch otherwise
  else if (IS_LOCAL_REPO) {
    content = await _readTextFromFile(target);
  } else {
    content = await _readTextFromURL(getFullUrl(target));
  }

  // Expand SOURCE markers in-memory (never writes back to source files)
  return _resolveSourceIncludes(target, content);
}

/**
 * Reads text content from a local file.
 * @param {string} filePath - The file path to read
 * @returns {Promise<string>} The trimmed file contents, or an empty string when missing or unreadable (logged as a warning)
 */
async function _readTextFromFile(filePath) {
  let result = "";
  if (pathExists(filePath)) {
    try {
      result = fs.readFileSync(filePath, { encoding: "utf8", flag: "r" });
    } catch (err) {
      log("WARN _readTextFromFile: failed to read", filePath, err.message);
    }
  }
  return result.trim();
}

/** Max wall time for any single URL fetch via readText/readJson. */
const _URL_FETCH_TIMEOUT_MS = 3000;

/** Max age of an on-disk URL cache entry before it is treated as stale and refetched. */
const _URL_CACHE_TTL_MS = 5 * 60 * 1000;

/** On-disk cache directory for URL GET responses. Lives under `$BASHRC_TEMP_ROOT_DIR/`
 * (same root tree used by run.sh's bootstrap-node fallback and the debug log) so
 * cache files survive across per-run BASHRC_TEMP_DIR rotations and a single run's
 * back-to-back URL fetches hit the cache instead of re-paying network cost. */
const _URL_CACHE_DIR = `${BASHRC_TEMP_ROOT_DIR}/url_cache`;

/**
 * Maps a URL to its on-disk cache file path. Uses a sha256 prefix so the
 * filename is filesystem-safe regardless of URL contents (slashes, query
 * strings, fragments, etc.). 32 hex chars = 128 bits of hash, plenty for
 * collision-free caching across a single run.
 * @param {string} url - The URL being cached
 * @returns {string} Absolute path inside {@link _URL_CACHE_DIR}
 */
function _urlCachePath(url) {
  const hash = crypto.createHash("sha256").update(url).digest("hex").slice(0, 32);
  return path.join(_URL_CACHE_DIR, hash);
}

/**
 * Reads a cached URL response if one exists AND is younger than
 * {@link _URL_CACHE_TTL_MS}. Stale entries are deleted on access so we never
 * accumulate dead files. Returns null on miss / stale / read error.
 * @param {string} url - The URL whose cache to look up
 * @returns {string | null} Cached body, or null if no fresh entry exists
 */
function _readUrlCache(url) {
  try {
    const file = _urlCachePath(url);
    const stat = fs.statSync(file);
    if (Date.now() - stat.mtimeMs > _URL_CACHE_TTL_MS) {
      try {
        fs.unlinkSync(file);
      } catch (err) {
        _warnUnlessErrorCode(err, ["ENOENT"], `remove stale URL cache ${file}`);
      }
      return null;
    }
    return fs.readFileSync(file, "utf8");
  } catch (_) {
    return null;
  }
}

/**
 * Writes a successful URL response to the on-disk cache. Failures never
 * throw — caching is best-effort; a write error just means the next call
 * refetches — but are logged so a persistently broken cache is visible.
 * @param {string} url - The URL being cached
 * @param {string} content - The response body to cache
 * @returns {void}
 * @sideeffect Writes under _URL_CACHE_DIR; logs a warning on failure
 */
function _writeUrlCache(url, content) {
  try {
    fs.mkdirSync(_URL_CACHE_DIR, { recursive: true });
    fs.writeFileSync(_urlCachePath(url), content);
  } catch (err) {
    _warnUnlessErrorCode(err, [], `write URL cache for ${url}`);
  }
}

/**
 * Prefix that a URL must start with, exactly, to be considered a GitHub API call
 * eligible for an Authorization header. Compared with startsWith against the full URL
 * (trailing slash included) so a lookalike host like `https://api.github.com.evil.test/`
 * can never match and receive the token.
 * @type {string}
 */
const _GITHUB_API_URL_PREFIX = "https://api.github.com/";

/**
 * Memoized GitHub API token. `undefined` = not resolved yet, `""` = resolved and none
 * available. Cached per process so the `gh` subprocess is paid at most once — index.js is
 * inlined into every bundled node heredoc, so an eager or unmemoized lookup would run
 * `gh auth token` dozens of times per run.
 * @type {string|undefined}
 */
let _githubApiTokenCache;

/**
 * Resolves a GitHub API token, or "" when none is available.
 *
 * Anonymous api.github.com allows 60 requests/hour *per IP*, shared with every other tool
 * on the machine. A single setup run spends several on release lookups, so the budget is
 * routinely exhausted — and an exhausted budget is not a loud failure: the 403 body has no
 * `tag_name`, so fetchGitHubReleaseVersion used to report "No official release found" and
 * silently skip the install. An authenticated token raises the ceiling to 5000/hour, which
 * makes the failure mode unreachable in practice.
 *
 * Resolution order is env first (CI sets GH_TOKEN/GITHUB_TOKEN, and an explicit env var
 * should always win) then `gh auth token`, reusing the login the repo's tooling already
 * requires rather than introducing a new credential to configure. Never returns or logs
 * the token itself.
 * @returns {string} A GitHub token, or "" when unauthenticated
 */
function _getGitHubApiToken() {
  if (_githubApiTokenCache !== undefined) return _githubApiTokenCache;
  _githubApiTokenCache = "";
  const envToken = (process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "").trim();
  if (envToken) {
    _githubApiTokenCache = envToken;
    return _githubApiTokenCache;
  }
  try {
    if (hasBinary("gh")) _githubApiTokenCache = execBashSync("gh auth token 2> /dev/null", { timeout: 5000 });
  } catch (err) {
    // Not logged in, gh missing, or the call timed out — stay anonymous rather than fail.
    _githubApiTokenCache = "";
  }
  return _githubApiTokenCache;
}

/**
 * Tracks whether the last GitHub API response was refused for rate limiting, so callers
 * can tell "this repo genuinely has no release" apart from "we ran out of API budget".
 * @type {boolean}
 */
let _githubApiRateLimited = false;

/**
 * Fetches text content from a URL. Uses the built-in `fetch` when available
 * (Node 18+), otherwise falls back to `curl` via execBash for older runtimes
 * (e.g. the bootstrap node fetched by run.sh on a fresh machine).
 *
 * Requests to api.github.com carry an Authorization header when a token is available
 * (see {@link _getGitHubApiToken}). The token is attached ONLY for that exact host prefix
 * — never for arbitrary URLs, which would leak the credential to third-party hosts — and
 * on the curl fallback it is passed through the child environment rather than argv, so it
 * does not show up in the process list.
 *
 * Transport is selected ONCE up front so an AbortSignal timeout on the fetch
 * branch is NOT misinterpreted as "fetch unavailable, try curl" — that
 * misread would double the wall time on unreachable hosts (3s fetch timeout
 * + 3s curl --max-time). With single-transport selection, an offline host
 * costs exactly {@link _URL_FETCH_TIMEOUT_MS}ms.
 *
 * GET responses are cached on disk for {@link _URL_CACHE_TTL_MS} (5 min) so
 * repeated calls within a single run (e.g. ollama provider discovery hitting
 * the same host from multiple LLM setup scripts) don't re-pay the network
 * cost. Only successful responses are cached — failures/timeouts always
 * refetch on the next call so a transient outage doesn't get pinned.
 *
 * On failure returns "" so callers (readJson, ollama provider discovery)
 * can treat empty as "host unreachable" — but ALSO logs a one-liner with
 * the reason (timeout / errno / HTTP status) and a short error detail, so
 * silent dead probes are visible in run logs.
 *
 * @param {string} url - The URL to fetch
 * @returns {Promise<string>} The response body as text, or "" on any failure
 */
async function _readTextFromURL(url) {
  return makeRESTAPI(url);
}

/**
 * Pulls a human-readable reason out of an HTTP error body: the `error` / `message`
 * field when the body is JSON (Ollama, most REST APIs), else the raw text. Newlines
 * are collapsed so the reason fits on one log line.
 * @param {string} body - Raw response body.
 * @returns {string} Reason, at most 300 chars; "" for an empty body.
 */
function _describeRESTErrorBody(body) {
  let reason = String(body || "");
  try {
    const json = JSON.parse(reason);
    if (json && typeof json === "object") reason = String(json.error || json.message || reason);
  } catch {
    // Not JSON — keep the raw text.
  }
  return reason.replace(/\s+/g, " ").trim().slice(0, 300);
}

/**
 * Makes one REST call and returns the response body as text. Uses the built-in `fetch`
 * when available (Node 18+), else `curl` via execBash. Behavior shared with every GET
 * caller (see {@link _readTextFromURL}): single transport selection, a
 * {@link _URL_FETCH_TIMEOUT_MS} timeout, GitHub token only for api.github.com, rate-limit
 * detection. GET-only: the 5 min disk cache, except OpenAI-compatible `/v1/models`
 * inventory calls (Ollama and LM Studio), which must prove current reachability
 * and installed models.
 * Non-GET: `data` is sent as a JSON body.
 *
 * Never throws on network/HTTP failure — returns "" and logs one line naming the method,
 * full URL (including port), and the reason: timeout / errno / `HTTP <status>` plus the
 * server's error message from the body, so a 500 says WHY it failed.
 *
 * @param {string} url - Absolute http(s) URL, including port when non-default.
 * @param {string} [method="GET"] - HTTP method.
 * @param {*} [data=null] - Request payload, JSON-encoded; null sends no body.
 * @returns {Promise<string>} Trimmed response body, or "" on any failure.
 * @throws {Error} When `url` is not http(s) or `method` is not a plain verb.
 */
async function makeRESTAPI(url, method = "GET", data = null) {
  if (!url.startsWith("http")) throw new Error(`Invalid URL: ${url}`);
  const verb = String(method || "GET").toUpperCase();
  if (!/^[A-Z]+$/.test(verb)) throw new Error(`Invalid HTTP method: ${method}`);
  const isGet = verb === "GET";
  const useCache = isGet && !/^https?:\/\/[^/]+\/v1\/models\/?(?:\?.*)?$/.test(url);
  const bodyText = data === null || data === undefined ? null : JSON.stringify(data);
  if (useCache) {
    const cached = _readUrlCache(url);
    if (cached !== null) return cached.trim();
  }
  const isGitHubApi = url.startsWith(_GITHUB_API_URL_PREFIX);
  const authToken = isGitHubApi ? _getGitHubApiToken() : "";
  const label = `${verb} ${url}`;
  let result = "";
  try {
    if (typeof fetch === "function") {
      const headers = {
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        ...(bodyText !== null ? { "Content-Type": "application/json" } : {}),
      };
      const res = await fetch(url, {
        method: verb,
        signal: AbortSignal.timeout(_URL_FETCH_TIMEOUT_MS),
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
        ...(bodyText !== null ? { body: bodyText } : {}),
      });
      if (!res.ok) {
        // A GitHub refusal with no remaining budget is a rate limit, not a missing
        // resource. Flag it so callers stop reporting it as "no release found", and say
        // so in the log with the concrete remedy.
        if (isGitHubApi && (res.status === 403 || res.status === 429) && res.headers.get("x-ratelimit-remaining") === "0") {
          _githubApiRateLimited = true;
          const resetAt = Number(res.headers.get("x-ratelimit-reset") || 0) * 1000;
          const waitSeconds = resetAt ? Math.max(0, Math.round((resetAt - Date.now()) / 1000)) : 0;
          log(
            `[Warning] GitHub API rate limit exhausted (${authToken ? "authenticated" : "anonymous, 60/hr"})` +
              `${waitSeconds ? `, resets in ${waitSeconds}s` : ""}` +
              `${authToken ? "" : ` — run \`gh auth login\` to raise the limit to 5000/hr`}`,
          );
          return "";
        }
        const errorReason = _describeRESTErrorBody(await res.text().catch(() => ""));
        log(
          `[Warning] makeRESTAPI ${label} failed: HTTP ${res.status} ${String(res.statusText || "").slice(0, 100)}` +
            `${errorReason ? ` — ${errorReason}` : ""}`,
        );
        return "";
      }
      result = await res.text();
    } else {
      // Token and body go through the environment, never the command line, so neither
      // can be read out of the process list by another user on the machine.
      const authHeaderArg = authToken ? `-H "Authorization: Bearer $BASHRC_GH_API_TOKEN" ` : "";
      const bodyArgs = bodyText !== null ? `-H "Content-Type: application/json" --data-raw "$BASHRC_REST_BODY" ` : "";
      const env = {
        ...(authToken ? { BASHRC_GH_API_TOKEN: authToken } : {}),
        ...(bodyText !== null ? { BASHRC_REST_BODY: bodyText } : {}),
      };
      result = await execBash(
        `curl -fsSL -X ${verb} ${authHeaderArg}${bodyArgs}--max-time ${_URL_FETCH_TIMEOUT_MS / 1000} ${url}`,
        Object.keys(env).length > 0 ? { env: { ...process.env, ...env } } : {},
      );
    }
  } catch (err) {
    // Normalize the failure reason to one of: timeout | <node errno> | <error name>.
    // AbortSignal.timeout throws a DOMException with name="TimeoutError"; fetch
    // network errors set err.cause.code (ENOTFOUND/ECONNREFUSED/etc.); execBash
    // bubbles up a child_process error with err.code as the exit code.
    const reason =
      (err && err.name === "TimeoutError" && "timeout") ||
      (err && err.cause && err.cause.code) ||
      (err && err.code) ||
      (err && err.name) ||
      "unknown";
    const detail = String((err && err.message) || err || "").slice(0, 100);
    log(`[Warning] makeRESTAPI ${label} failed: ${reason} ${detail}`);
  }
  const trimmed = result.trim();
  if (useCache && trimmed) _writeUrlCache(url, trimmed);
  return trimmed;
}

/**
 * Downloads a JS module from a URL and requires it. Uses readText to fetch, writes to a temp file, then requires it.
 * @param {TemplateStringsArray} strings - Template literal string segments
 * @param {...*} values - Interpolated values
 * @returns {Promise<*>} The module's exports
 */
async function requireUrl(strings, ...values) {
  const url = text(strings, ...values).trim();
  const code = await _readTextFromURL(url);
  if (!code) throw new Error(`requireUrl: empty response from ${url}`);
  const tmpFile = path.join(os.tmpdir(), `requireUrl-${Date.now()}.js`);
  fs.writeFileSync(tmpFile, code);
  try {
    return require(tmpFile);
  } finally {
    fs.unlinkSync(tmpFile);
  }
}

/**
 * Tagged template literal that reads a file path or URL and parses the content as JSONC.
 * Returns a promise — use with `await`. Always use literal form: `await readJson\`path\`` or `await readJson\`$\{expr}\``.
 * @param {TemplateStringsArray} strings - Template literal string segments
 * @param {...*} values - Interpolated values
 * @returns {Promise<object>} The parsed JSON object
 */
async function readJson(strings, ...values) {
  const content = await readText(strings, ...values);
  try {
    return parseJsonWithComments(content);
  } catch (e) {
    const level = e.message.includes("empty input") ? "WARN" : "ERROR";
    log(`${level} readJson:`, e.message);
    return {};
  }
}

/**
 * Tagged template literal that reads a file path or URL and returns a list of lines.
 * Combines `readText` with `convertTextToList` (split, trim, filter comments, no dedup).
 * Returns a promise — use with `await`. Always use literal form: `await readList\`path\``.
 * @param {TemplateStringsArray} strings - Template literal string segments
 * @param {...*} values - Interpolated values
 * @returns {Promise<string[]>} Array of non-empty, non-comment lines
 */
async function readList(strings, ...values) {
  const content = await readText(strings, ...values);
  return convertTextToList(content);
}

/**
 * Tagged template literal that reads a file path or URL and returns a deduplicated list of lines.
 * Combines `readText` with `convertTextToSet` (split, trim, filter comments, dedup).
 * Returns a promise — use with `await`. Always use literal form: `await readSet\`path\``.
 * @param {TemplateStringsArray} strings - Template literal string segments
 * @param {...*} values - Interpolated values
 * @returns {Promise<string[]>} Deduplicated array of non-empty, non-comment lines
 */
async function readSet(strings, ...values) {
  const content = await readText(strings, ...values);
  return convertTextToSet(content);
}

/**
 * Trims leading and trailing spaces from each line of a text block.
 * @param {string} text - The multiline text to trim
 * @returns {string} The text with each line trimmed
 */
function trimSpacesOnBothEnd(text) {
  return (text || "")
    .split("\n")
    .map((s) => s.trim())
    .join("\n");
}

/**
 * Calculates a percentage value to two decimal places.
 * @param {number} count - The part value
 * @param {number} total - The whole value
 * @returns {string} The percentage as a string with two decimal places (e.g. "75.00")
 */
function calculatePercentage(count, total) {
  return ((count * 100) / total).toFixed(2);
}

// --- Network / API Utilities ---
/**
 * Extracts the root domain (e.g. "example.com") from a URL or hostname string.
 * @param {string} url - The URL or hostname to extract the root domain from
 * @returns {string} The root domain portion of the URL
 */
function getRootDomainFrom(url) {
  const lastDotIndex = url.lastIndexOf(".");
  const partialUrl = url.substring(0, lastDotIndex);
  const secondLastDotIdx = partialUrl.lastIndexOf(".") || 0;

  return url.substring(secondLastDotIdx + 1);
}

/**
 * Converts a relative URL to an absolute URL by prepending REPO_PREFIX_URL with ?raw=1.
 * If the URL already starts with "http", it is returned as-is.
 * @param {string} url - The URL or relative path to resolve
 * @returns {string} The fully qualified URL
 */
function getFullUrl(url) {
  if (!url.startsWith("http")) {
    url = getGitHubRawUrl(url);
  }
  return url;
}

/**
 * Performs a shallow git clone of a repository into the specified directory.
 * @param {string} repo - The git repository URL to clone
 * @param {string} destinationDir - The local directory to clone into
 * @param {boolean} [cloneAll=false] - If true, clone all branches; otherwise clone only the default branch
 * @returns {Promise<string>} Resolves with the stdout of the git clone command
 */
function gitClone(repo, destinationDir, cloneAll = false) {
  if (IS_DRY_RUN) {
    log(`>> [DryRun] Would git clone ${repo} -> ${destinationDir}`);
    return Promise.resolve("");
  }
  const branchFlag = cloneAll ? "" : "--single-branch";
  return execBash(`git clone --depth 1 ${branchFlag} "${repo}" "${destinationDir}" &>/dev/null`);
}

/**
 * Downloads a single asset via downloadAssets. Resolves relative URLs via getFullUrl.
 * If destination is a directory, the filename is derived from the URL.
 * @param {string} url - The URL to download from (relative paths are resolved via REPO_PREFIX_URL)
 * @param {string} destination - The local file path or directory to save to
 * @returns {Promise<string>} Resolves to the destination file path
 */
function downloadAsset(url, destination) {
  url = getFullUrl(url);
  const dest =
    fs.existsSync(destination) && fs.statSync(destination).isDirectory() ? path.join(destination, path.basename(url)) : destination;
  return downloadAssets(url, dest).then((results) => results[0]);
}

/**
 * Downloads one or more assets in parallel using a single curl command.
 * Skips files that already exist, supports dry-run mode, and logs each download individually.
 * If destination is a directory, filenames are derived from URLs. If it's a file path, uses it directly.
 * @param {string|string[]} urls - URL or array of URLs to download
 * @param {string} destination - The local directory or file path to save to
 * @returns {Promise<string[]>} Resolves with an array of destination file paths for each URL
 */
function downloadAssets(urls, destination) {
  urls = [].concat(urls).map(getFullUrl);
  const isDir = fs.existsSync(destination) && fs.statSync(destination).isDirectory();

  const args = [];
  const results = [];
  const pending = [];
  const localCopied = [];
  for (const url of urls) {
    const dest = isDir ? path.join(destination, path.basename(url)) : destination;
    results.push(dest);
    log(`>> Downloading Asset ${path.basename(url)}:`, url);

    if (IS_DRY_RUN) {
      log(`>> [DryRun] Would download ${path.basename(url)} to ${dest}`);
      continue;
    }

    if (pathExists(dest)) {
      log("<<< Skipped [NotModified]", dest);
      continue;
    }

    // local repo optimization: copy from repo instead of downloading
    if (IS_LOCAL_REPO && REPO_PREFIX_URL && url.startsWith(REPO_PREFIX_URL)) {
      const localPath = url.slice(REPO_PREFIX_URL.length).replace(/\?raw=1$/, "");
      if (pathExists(localPath)) {
        copyFile(localPath, dest);
        log("<<< Copied from local repo", localPath);
        localCopied.push({ url, dest });
        continue;
      }
    }

    args.push(`-fsSL "${url}" -o "${dest}"`);
    pending.push({ url, dest });
  }

  /** @param {{ url: string, dest: string }[]} entries - Download entries to record in the metadata log */
  function _recordDownloadMetadata(entries) {
    const metadata = [];
    for (const { url, dest } of entries) {
      let status = "Success";
      let fileSize = 0;
      try {
        fileSize = fs.statSync(dest).size || 0;
      } catch (err) {
        // ENOENT = the download failed; recorded below as status "Error"
        _warnUnlessErrorCode(err, ["ENOENT"], `stat download ${dest}`);
      }
      if (fileSize === 0) status = "Error";
      metadata.push(`${status} ${url} ${dest} ${fileSize}`);
    }
    if (metadata.length > 0) {
      try {
        fs.appendFileSync(DOWNLOAD_ASSET_METADATA_PATH, metadata.join("\n") + "\n");
      } catch (err) {
        _warnUnlessErrorCode(err, [], `append ${DOWNLOAD_ASSET_METADATA_PATH}`);
      }
    }
  }

  // record metadata for local copies
  _recordDownloadMetadata(localCopied);

  if (args.length === 0) return Promise.resolve(results);
  return execBash(`curl --parallel --parallel-max 10 ${args.join(" ")}`).then(() => {
    _recordDownloadMetadata(pending);
    return results;
  });
}

/**
 * Builds a GitHub Releases API URL from a repo identifier.
 * Accepts "owner/repo" (defaults to latest) or "owner/repo/version".
 * e.g. "synle/url-porter" → "https://api.github.com/repos/synle/url-porter/releases/latest"
 * e.g. "synle/url-porter/v1.2.0" → "https://api.github.com/repos/synle/url-porter/releases/tags/v1.2.0"
 * @param {string} repoId - Repository identifier ("owner/repo" or "owner/repo/version")
 * @returns {string} Full GitHub API releases URL
 */
function getGitHubReleaseApiUrl(repoId) {
  const parts = repoId.split("/");
  const owner = parts[0];
  const repo = parts[1];
  const version = parts[2] || "latest";
  if (version === "latest") {
    return `https://api.github.com/repos/${owner}/${repo}/releases/latest`;
  }
  return `https://api.github.com/repos/${owner}/${repo}/releases/tags/${version}`;
}

/**
 * Extracts the repository name from a repo identifier.
 * e.g. "synle/url-porter" → "url-porter"
 * This must match the derivation in ci-download-release-binaries.sh.
 * @param {string} repoId - Repository identifier ("owner/repo" or "owner/repo/version")
 * @returns {string} The repository name
 */
function getRepoNameFromId(repoId) {
  return repoId.split("/")[1] || "";
}

/**
 * Fetches the latest release version tag from a GitHub repo.
 *
 * Distinguishes an exhausted API budget from a repo that genuinely has no release. Both
 * produce a response without a `tag_name`, and conflating them was actively misleading:
 * a rate-limited run reported "No official release found for synle/url-porter" for six
 * repos that all have releases, and skipped every one of those installs as though that
 * were the correct outcome. Both cases still raise ScriptSkipError — a skip is the right
 * behavior when the version cannot be resolved — but the message now names the real cause.
 * @param {string} repoId - Repository identifier ("owner/repo" or "owner/repo/version")
 * @returns {Promise<string>} The tag_name from the release (e.g. "v1.2.0" or "1.2.0")
 */
async function fetchGitHubReleaseVersion(repoId) {
  const releaseData = await readJson`${getGitHubReleaseApiUrl(repoId)}`;
  const version = releaseData.tag_name || "";
  if (!version) {
    if (_githubApiRateLimited) {
      throw new ScriptSkipError(`GitHub API rate limit exhausted — could not resolve release for ${repoId}`);
    }
    throw new ScriptSkipError(`No official release found for ${repoId}`);
  }
  return version;
}

/**
 * Repo identifier for the rolling release that hosts cached fallback binaries.
 * The release is updated by software/tools/ci-download-release-binaries.sh on every CI prep.
 */
const BINARY_CACHE_REPO = "synle/bashrc";

/** Rolling tag for the cached-binary release on BINARY_CACHE_REPO. */
const BINARY_CACHE_TAG = "binary-cache";

/**
 * Strips an embedded semver-shaped version (e.g. "_7.0.5_", "_0.2.268_") out
 * of an upstream filename. Used so the cached fallback always has a stable
 * name regardless of upstream version bumps. Pattern matched: a digit-only
 * segment delimited by underscores with at least one ".N" group (covers X.Y,
 * X.Y.Z, X.Y.Z.W). Files without a version stretch are returned unchanged
 * (e.g. url-porter.zip, sqlui-portal.tar.gz).
 *
 * MUST stay in sync with strip_version_from_filename() in
 * software/tools/ci-download-release-binaries.sh.
 * @param {string} fileName - Upstream asset filename
 * @returns {string} Filename with the embedded version segment removed
 */
function stripVersionFromFilename(fileName) {
  return fileName.replace(/_\d+(\.\d+)+_/g, "_");
}

/**
 * Builds the cached-asset download URL for a given upstream app + filename.
 * Assets in the binary-cache release are named "<app>__<stripped-filename>"
 * where the upstream version is stripped from the filename so the cache name
 * stays stable across upstream version bumps. Multiple apps co-exist in one
 * flat release via the "<app>__" prefix.
 *
 * Must match the naming used by ci-download-release-binaries.sh.
 * @param {string} appName - Upstream app name (e.g. "sqlui-native")
 * @param {string} fileName - The original asset filename (extension preserved)
 * @returns {string} Full download URL on the binary-cache release
 */
function getBinaryCacheUrl(appName, fileName) {
  return `https://github.com/${BINARY_CACHE_REPO}/releases/download/${BINARY_CACHE_TAG}/${appName}__${stripVersionFromFilename(fileName)}`;
}

/**
 * Downloads a release asset with fallback to the binary-cache release on synle/bashrc.
 * The cache is populated on every CI prep run by ci-download-release-binaries.sh.
 *
 * Flow:
 * 1. Download the file from the upstream GitHub release URL.
 * 2. If the file exists and is non-empty → success, return true.
 * 3. If that failed, download from the binary-cache release fallback URL.
 * 4. If the fallback download succeeds and is non-empty → return true.
 * 5. If no fallback either → log and return false.
 *
 * @param {string} repoId - Repository identifier ("owner/repo" or "owner/repo/version")
 * @param {string} url - Upstream download URL
 * @param {string} destination - Local file path to save the asset to
 * @returns {Promise<boolean>} True if a valid asset is available at destination, false otherwise
 */
async function downloadAssetWithFallback(repoId, url, destination) {
  const appName = getRepoNameFromId(repoId);

  // Step 1: attempt upstream download
  await downloadAsset(url, destination);

  // Dry-run short-circuit: downloadAsset only logs "Would download ..." and
  // never writes the destination, so the post-download existence check below
  // would always look "failed" and falsely trigger the binary-cache fallback
  // (and then a misleading "no backup available" log). For dry-run purposes
  // we trust that the upstream URL would have produced the file and return
  // success immediately. Real-run validation is unchanged.
  if (IS_DRY_RUN) return true;

  // Step 2: validate — if file exists and non-empty, success
  const isValid = fs.existsSync(destination) && (fs.statSync(destination).size || 0) > 0;
  if (isValid) return true;

  // Step 3-4: upstream failed — try the binary-cache release on synle/bashrc.
  // Extension is preserved (.zip / .tar.gz / .dmg / .exe / .AppImage), so callers
  // that extract or mount the destination keep working unchanged.
  const fallbackUrl = getBinaryCacheUrl(appName, path.basename(destination));
  log(`>> Download of ${appName} failed, trying binary-cache fallback:`, fallbackUrl);
  await mkdir(path.dirname(destination));
  // deleteFile so downloadAsset doesn't short-circuit on the empty/partial file from step 1
  await deleteFile(destination);
  await downloadAsset(fallbackUrl, destination);
  const fallbackOk = fs.existsSync(destination) && (fs.statSync(destination).size || 0) > 0;
  if (fallbackOk) return true;

  // Step 5: no fallback available
  log(`>> Download of ${appName} failed, no backup available in binary-cache release for ${appName}/`);
  return false;
}

/**
 * Downloads application binaries from the main repo into the appropriate OS-specific applications directory.
 * On Windows, uses the WSL binary directory. On Linux/Mac, uses the custom tweaks directory (~/_extra).
 * Fetches the repo file list, filters to matching assets, and downloads them in parallel.
 *
 * Short-circuits when the target folder already holds a file and was refreshed within the
 * staleness window (2 weeks). These payloads are static repo assets, so re-listing the
 * GitHub contents API and re-fetching an unchanged jar on every run costs ~0.5-1s and
 * changes nothing. The folder mtime is bumped after each check so the clock tracks "last
 * verified", not "last modified" — without the bump an asset that never changes stays
 * permanently stale and re-downloads forever. `--refresh="<script>"` (IS_REFRESH_MODE)
 * forces the re-download.
 * @param {string} applicationName - The application name
 * @param {string|function(string): boolean} findFilter - Substring to match or filter function to select which asset files to download
 * @returns {Promise<string>} The target directory path where the app was downloaded
 */
async function downloadApp(applicationName, findFilter) {
  const targetPath = is_os_windows ? await getWindowsApplicationBinaryDir(applicationName) : await getCustomTweaksPath(applicationName);

  if (!IS_REFRESH_MODE && findPath(targetPath, /./, { type: "file" }) && !isPathStale(targetPath)) {
    log(`>> ${applicationName} already downloaded — skipping (pass --refresh="${applicationName}" to force):`, targetPath);
    return targetPath;
  }

  log(`>> Downloading App:`, colorRed(applicationName), targetPath);
  await mkdir(targetPath);
  const files = await listRepoDir("remote_api", true);
  const filterFn = typeof findFilter === "string" ? (f) => f.includes(findFilter) : findFilter;
  const filesToDownload = files.filter((s) => s.includes("assets/") && !s.toLowerCase().includes(".md")).filter(filterFn);
  await downloadAssets(filesToDownload, targetPath);
  _touchFolderMtime(targetPath);
  return targetPath;
}

/**
 * Bumps a folder's mtime to now, ignoring any failure (missing path, read-only mount).
 * Used to restart a staleness window after a check that produced no file writes.
 * @param {string} targetPath - Folder whose mtime should be reset to now
 * @returns {void}
 */
function _touchFolderMtime(targetPath) {
  try {
    const now = new Date();
    fs.utimesSync(targetPath, now, now);
  } catch (err) {
    log(`>> Could not bump mtime for ${targetPath}: ${err.message}`);
  }
}

/**
 * Suffix appended to an install folder path to build its version stamp file path.
 * e.g. `~/_extra/url-porter` → `~/_extra/url-porter.installed.json`.
 * @type {string}
 */
const INSTALLED_VERSION_STAMP_SUFFIX = ".installed.json";

/**
 * Reads the recorded upstream version from a version stamp file.
 * Returns an empty string when the stamp is missing or unreadable (never installed, or
 * installed by an older build that predates stamping), which always forces a reinstall.
 * @param {string} stampPath - Full path to the version stamp JSON file
 * @returns {string} The recorded version, or "" when there is no readable stamp
 */
function readInstalledVersionStamp(stampPath) {
  try {
    return JSON.parse(fs.readFileSync(stampPath, "utf8")).version || "";
  } catch (err) {
    return "";
  }
}

/**
 * Writes a version stamp file. Called after a successful install so the next run can
 * compare against the upstream release version and skip the whole download pipeline.
 * @param {string} stampPath - Full path to the version stamp JSON file
 * @param {string} version - Upstream release version that was just installed
 * @param {string} repo - GitHub repo identifier the payload came from
 * @returns {Promise<void>}
 */
async function writeInstalledVersionStamp(stampPath, version, repo) {
  await writeJson(stampPath, {
    repo,
    version,
    installedAt: new Date().toISOString(),
  });
}

/**
 * Returns the version stamp path for a payload installed at `targetPath`.
 * The stamp deliberately lives *beside* the payload folder, never inside it: browser
 * extension folders are loaded by Chrome as unpacked extensions, and Chrome refuses to
 * load a folder that contains a dot-prefixed entry ("Cannot load extension with file or
 * directory name .x"). A sibling file also survives the deleteFolder() that precedes a
 * reinstall, so it can be rewritten only after the install actually succeeds.
 * @param {string} targetPath - Install folder the stamp describes
 * @returns {string} Full path to the sibling stamp file
 */
function getInstalledVersionStampPath(targetPath) {
  return `${targetPath}${INSTALLED_VERSION_STAMP_SUFFIX}`;
}

/**
 * Downloads and installs a browser extension from a GitHub release zip.
 * Fetches the latest release version, deletes any previous install, downloads the zip, extracts, and cleans up.
 *
 * Short-circuits when the version stamp left by the previous install already matches the
 * upstream release — the extension folder is a pure download target, so re-fetching an
 * identical zip on every run buys nothing. `--refresh="<script>"` (IS_REFRESH_MODE) forces
 * the reinstall, matching downloadAndInstallBinary's override.
 * @param {string} repo - GitHub repo identifier (e.g. "synle/url-porter")
 */
async function installBrowserExtension(repo) {
  const version = await fetchGitHubReleaseVersion(repo);
  const extensionName = repo.split("/").pop();
  const targetPath = await getCustomTweaksPath(extensionName);
  const stampPath = getInstalledVersionStampPath(targetPath);

  if (!IS_REFRESH_MODE && pathExists(targetPath, undefined, "folder") && readInstalledVersionStamp(stampPath) === version) {
    log(`>> ${extensionName} ${version} already installed — skipping (pass --refresh="${extensionName}" to force)`);
    return;
  }

  const zipUrl = `https://github.com/${repo}/releases/download/${version}/${extensionName}.zip`;
  const tmpZip = `${BASHRC_TEMP_DIR}/${extensionName}.zip`;
  log(`>> Installing ${extensionName} ${version} extension to:`, targetPath);
  await deleteFolder(targetPath);
  await mkdir(targetPath);
  const ok = await downloadAssetWithFallback(repo, zipUrl, tmpZip);
  if (ok) {
    await unzip(tmpZip, targetPath);
    await writeInstalledVersionStamp(stampPath, version, repo);
  }
  await deleteFile(tmpZip);
}

// --- Script File Discovery & Platform Filtering ---
/**
 * Deduplicates and filters raw file list to valid software script paths.
 * Normalizes prefixes, removes non-script and dependency files, and returns unique entries.
 * @param {string[]} files - Raw list of file paths to filter
 * @returns {string[]} Deduplicated, filtered, and normalized script file paths
 */
function filterRepoScripts(files) {
  const filtered = (files || [])
    .map((s) => s.trim().replace(/^\.\//, ""))
    .filter((f) => f && f.startsWith("software/"))
    .filter((f) => !/(^|\/)node_modules(\/|$)/.test(f))
    .filter((f) => !f.endsWith(".json") && !f.endsWith(".test.js") && f !== "software/index.js")
    .filter((f) => [`.js`, `.sh`].some((allowedExt) => f.endsWith(allowedExt)));

  // this is a list of files to run last
  // NOTE: vs-code-ext.sh installs extensions in the background and is the slowest
  // step on a clean run, so it goes at the very end to keep earlier feedback fast.
  const lastFiles = convertTextToList(`
    software/scripts/advanced/vs-code-ext.sh
  `);

  // software/scripts/_init.js always runs first (assembles the profile template)
  const firstFiles = convertTextToList(`
    software/scripts/_init.js
  `);
  // Ask CachyOS setup questions before its package-install phase.
  const earlySetupFiles = convertTextToList(`
    software/scripts/cachyos/__prompts.sh
  `);

  return [...new Set(filtered)].sort((a, b) => {
    const aIsFirst = firstFiles.includes(a);
    const bIsFirst = firstFiles.includes(b);

    // firstFiles come first
    if (aIsFirst !== bIsFirst) return aIsFirst ? -1 : 1;

    const aIsLast = lastFiles.includes(a);
    const bIsLast = lastFiles.includes(b);

    // lastFiles come last
    if (aIsLast !== bIsLast) return aIsLast ? 1 : -1;

    // OS _init files and explicitly early setup modules run before dependency installs.
    const aIsOsInit = (/_init\./.test(a) || earlySetupFiles.includes(a)) && !firstFiles.includes(a);
    const bIsOsInit = (/_init\./.test(b) || earlySetupFiles.includes(b)) && !firstFiles.includes(b);
    if (aIsOsInit !== bIsOsInit) return aIsOsInit ? -1 : 1;

    // _full-setup files run after OS init but before regular tool scripts
    const aIsFullSetup = a.includes("_full-setup.");
    const bIsFullSetup = b.includes("_full-setup.");
    if (aIsFullSetup !== bIsFullSetup) return aIsFullSetup ? -1 : 1;

    // ~ prefixed scripts (cleanup/wrapup) run after everything else
    const aIsPost = /\/~/.test(a);
    const bIsPost = /\/~/.test(b);
    if (aIsPost !== bIsPost) return aIsPost ? 1 : -1;

    // TODO: re-enable bundle-type sort once bundling execution is fully debugged.
    // Group by bundle runner type so consecutive scripts can be bundled into a single
    // process invocation (one node heredoc for all .js, one bash heredoc for all .sh, etc.).
    // const bundleOrder = { js: 0, sh: 1 };
    // const aBundleRank = bundleOrder[_getBundleRunnerType(a)] ?? 2;
    // const bBundleRank = bundleOrder[_getBundleRunnerType(b)] ?? 2;
    // if (aBundleRank !== bBundleRank) return aBundleRank - bBundleRank;

    // Profile variants stay adjacent to their common sibling in deterministic order.
    const aProfileSort = _getScriptProfileSortParts(a);
    const bProfileSort = _getScriptProfileSortParts(b);
    if (aProfileSort.logicalPath === bProfileSort.logicalPath && aProfileSort.rank !== bProfileSort.rank) {
      return aProfileSort.rank - bProfileSort.rank;
    }

    // then alphabetically (byte-order, not locale, for cross-platform consistency)
    // ASCII sort reference for filename prefixes/markers:
    //   !  (33)   +  (43)   -  (45)   .  (46)
    //   0-9 (48-57)   ^  (94)   _  (95)
    //   a-z (97-122)
    //   {  (123)  |  (124)  }  (125)  ~  (126)
    // Strip advanced/ folder prefix so advanced/fzf.js sorts alongside fzf.js
    const aSort = a.replace("/advanced/", "/");
    const bSort = b.replace("/advanced/", "/");
    return aSort < bSort ? -1 : aSort > bSort ? 1 : 0;
  });
}

/**
 * Returns the execution profile encoded by an exact script filename suffix.
 * @param {string} file - Script path or basename.
 * @returns {"common"|"personal"|"work"} Required profile.
 */
function _getScriptProfile(file) {
  if (/\.personal\.(js|sh)$/.test(file)) return "personal";
  if (/\.work\.(js|sh)$/.test(file)) return "work";
  return "common";
}

/**
 * Builds the sibling sort key and profile rank for an executable script.
 * @param {string} file - Script path.
 * @returns {{ logicalPath: string, rank: number }} Sort parts.
 */
function _getScriptProfileSortParts(file) {
  const profile = _getScriptProfile(file);
  const logicalPath = file.replace(/\.(personal|work)(?=\.(js|sh)$)/, "").replace("/advanced/", "/");
  return { logicalPath, rank: { common: 0, personal: 1, work: 2 }[profile] };
}

/**
 * Filters executable scripts by their exact `.personal.*` or `.work.*` suffix.
 * @param {string[]} files - Script paths or basenames.
 * @param {boolean} [workProfile=is_work_profile] - Active profile selector.
 * @param {boolean} [logSkipped=false] - Whether to log each rejected explicit target.
 * @returns {string[]} Scripts applicable to the active profile.
 */
function _filterFilesByProfile(files, workProfile = is_work_profile, logSkipped = false) {
  return files.filter((file) => {
    const profile = _getScriptProfile(file);
    const accepted = profile === "common" || (profile === "work") === workProfile;
    if (!accepted && logSkipped) {
      log(`>> Skipped [profile guard]: ${file} — requires '${profile}' profile`);
    }
    return accepted;
  });
}

/**
 * Lists all files in the repository from different sources.
 * @param {string} [source='remote_api'] - Source to fetch files from:
 *   'remote_api' - fetches from GitHub Git tree API
 *   'remote_cache' - fetches from pre-compiled script list config
 *   'local' - fetches from local filesystem using find
 * @param {boolean} [fallthrough=false] - If true, continues trying remaining sources in order
 *   (remote_api -> remote_cache -> local) when the selected source fails
 * @returns {Promise<string[]>} Array of file paths in the repository
 */
async function listRepoDir(source = "remote_api", fallthrough = false) {
  // Order: remote_api -> remote_cache -> local (matches the fallthrough chain)
  return (
    ((source === "remote_api" || fallthrough) &&
      (await cacheInMemory("listRepoDir.remote_api", async () => {
        const url = `https://api.github.com/repos/${REPO_PATH_IDENTIFIER}/git/trees/${REPO_BRANCH_NAME}?recursive=1&cacheBust=${Date.now()}`;
        const json = await readJson`${url}`;
        return json.tree.map((file) => file.path);
      }))) ||
    ((source === "remote_cache" || fallthrough) &&
      (await cacheInMemory("listRepoDir.remote_cache", async () =>
        convertTextToList(await readText`software/metadata/script-list.config`),
      ))) ||
    ((source === "local" || fallthrough) &&
      (await cacheInMemory("listRepoDir.local", async () => filterRepoScripts(convertRawTextToList(await execBash("find .")))))) ||
    []
  );
}

/**
 * Gets the script inventory used for exact selection and explicit wildcard expansion.
 * Includes .js and .sh files under software/scripts/ and software/metadata/ (excludes tools, common, etc.).
 *
 * In local-repo mode the local tree is authoritative — `listRepoDir("local", true)` would
 * fall through to the GitHub tree API first, which only knows about pushed commits, so an
 * uncommitted script is discovered by getSoftwareScriptFiles (local `find .`) and then
 * rejected here as "File not found". Remote lookup stays for the bootstrap case, where
 * there is no local checkout to read.
 * @returns {Promise<string[]>} Array of all script file paths sorted by depth then alphabetically
 */
async function getAllRepoSoftwareFiles() {
  const files = IS_LOCAL_REPO ? await listRepoDir("local") : await listRepoDir("local", true);
  return filterRepoScripts(files).filter((f) => f.includes("software/scripts/") || f.includes("software/metadata/"));
}

/**
 * Filters a list of file paths by OS-specific subfolders under a given base path.
 * Files in `<basePath>/<os_name>/` are excluded if the corresponding `is_os_<os_name>`
 * flag is not set. Files outside any OS subfolder (e.g. in a `common/` folder) pass through.
 * Reused by both software script and bootstrap dependency discovery.
 * @param {string[]} files - File paths to filter
 * @param {string} basePath - Base directory containing OS subfolders (e.g. "software/scripts")
 * @returns {string[]} Filtered file paths matching the current platform
 */
function _filterByOsFolders(files, basePath) {
  const pathsToIgnore = OS_SCRIPT_PATHS.map(([valid, osScriptPath]) => {
    if (valid) return "";
    const osName = osScriptPath.replace("software/scripts/", "");
    return `${basePath}/${osName}`;
  }).filter((s) => !!s);

  return files.filter((file) => {
    let error = "";
    for (const pathToIgnore of pathsToIgnore) {
      if (file.includes(pathToIgnore)) {
        error = `Ignored OS Specific`;
        break;
      }
    }

    if (IS_DEBUG) {
      if (error) {
        echo(`>>`, `Error`, error, file);
      } else {
        echo(`>>`, `Accepted`, file);
      }
    }
    return !error;
  });
}

/**
 * Gets list of scripts available for a system based on OS flags, used for checking and testing.
 * Filters scripts based on the current OS platform and applies ordering rules.
 * _init.js is pinned first, then `_init` → `_full-setup` → `_only` → `a-z` → `~` (last).
 * _full-setup.sh files are only included when IS_SETUP is set (--setup flag).
 * @returns {Promise<string[]>} Ordered array of script file paths to execute
 */
async function getSoftwareScriptFiles() {
  let files;

  if (IS_LOCAL_REPO) {
    files = await listRepoDir("local");
  } else {
    files = await listRepoDir("remote_api");
  }

  // clean up the files, only include software/scripts (used for run mode by the os)
  files = filterRepoScripts(files).filter((f) => f.includes("software/scripts/"));

  let softwareFiles = files.filter((f) => !f.includes(".common.js") && !f.includes(".standalone.js"));

  // _full-setup.sh files only run in setup mode (--setup flag)
  if (!IS_SETUP) {
    softwareFiles = softwareFiles.filter((f) => !f.includes("_full-setup."));
  }

  // advanced/ folder scripts are advanced-only: skip on limited-support OSes
  if (!IS_ADVANCED_PROFILE_ENABLED) {
    softwareFiles = softwareFiles.filter((f) => !f.includes("/advanced/"));
  }

  return _filterFilesByProfile(_filterByOsFolders(softwareFiles, "software/scripts"));
}

// --- Bash Execution ---
/** Default per-command timeout for execBash / execBashSync, in milliseconds. */
const EXEC_DEFAULT_TIMEOUT_MS = 30_000;
/** Hard ceiling for a caller-supplied `timeout`, in milliseconds — a slow download needs minutes, not an unbounded hang. */
const EXEC_MAX_TIMEOUT_MS = 300_000;

/**
 * Resolves the per-command timeout: the caller's `timeout` when given, else the 30s
 * default, always clamped to the 5-minute ceiling.
 * @param {object} [options] - Optional exec options; only `timeout` is read here
 * @returns {number} Timeout in milliseconds
 */
function resolveExecTimeout(options) {
  return Math.min(options?.timeout || EXEC_DEFAULT_TIMEOUT_MS, EXEC_MAX_TIMEOUT_MS);
}

/**
 * Executes a bash command asynchronously and returns the trimmed output as a string. Default timeout is 30s, capped at 5m max.
 *
 * Never rejects: a non-zero exit, a spawn error, and a timeout kill all resolve to
 * whatever stdout was captured. A command that installs something must verify its own
 * result — `curl … | sh` reports success even when the curl half failed or was killed.
 * @param {string} cmd - The shell command to execute
 * @param {object} [options] - Optional exec options (cwd, env, timeout, etc.); `timeout` overrides the 30s default, clamped to 5m
 * @returns {Promise<string>} The command's trimmed stdout
 */
async function execBash(cmd, options) {
  const execOptions = {
    ...options,
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
    timeout: resolveExecTimeout(options),
  };
  return new Promise((resolve) => {
    exec(cmd, execOptions, (error, stdout, stderr) => {
      resolve((stdout || "").trim());
    });
  });
}

/**
 * Executes a bash command synchronously and returns the trimmed output as a string. Default timeout is 30s, capped at 5m max.
 * @param {string} cmd - The shell command to execute
 * @param {object} [options] - Optional exec options (cwd, env, timeout, etc.); `timeout` overrides the 30s default, clamped to 5m
 * @returns {string} The command's trimmed stdout
 */
function execBashSync(cmd, options) {
  return execSync(cmd, {
    ...options,
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
    timeout: resolveExecTimeout(options),
  }).trim();
}

/**
 * Checks if a binary is available on the system. JS equivalent of bash `has_persistent_binary`.
 * @param {string} name - The binary name to check (e.g. "delta", "rg", "fzf")
 * @returns {boolean} True if the binary is found in PATH
 */
function hasBinary(name) {
  try {
    execBashSync(`type -P ${name}`);
    return true;
  } catch (err) {
    return false;
  }
}

// --- Console Colors & Output ---
/**
 * Emits a string to stdout for bash to execute in the `node | bash` pipeline.
 * Use this instead of console.log when outputting bash commands from the orchestration layer.
 * @param {...any} args - The bash command(s) to emit
 */
function emitBash(...args) {
  console.log(...args);
}

/**
 * Wraps a string with ANSI color escape codes.
 * @param {string} str - The text to colorize
 * @param {string} colorCode - The ANSI color code (e.g. '32m' for green)
 * @returns {string} The string wrapped in ANSI color escape sequences
 */
function color(str, colorCode) {
  if (IS_NO_COLOR) return str;
  return `\x1b[${colorCode}${str}\x1b[0m`;
}

/**
 * Checks if a string looks like a file path or URL.
 * @param {string} text - The text to check
 * @returns {boolean} True if the text matches a path or URL pattern
 */
function _looksLikePathOrUrl(text) {
  return /^(\/[\w./-]+|~\/[\w./-]+|https?:\/\/\S+|[a-zA-Z]:\\[\w.\\/-]+)$/.test(text);
}

/** @type {RegExp} Matches repeated marker chars (>, <, #) at start of string, followed by space or end */
const _MARKER_REGEX = /^(>{1,}|<{1,}|#{1,})(\s|$)/;

/**
 * Determines the appropriate color function for a log line based on marker keywords,
 * indentation level, and marker direction (>> or <<).
 *
 * Color priority:
 * 1. Repeated-char markers (highest) — level = marker length - 1
 *    `>` markers: yellow(0), green(1), cyan(2), blue(3), magenta(4+)
 *    `<` markers: orange(0), red(1), blue(2), magenta(3+)
 *    `#` markers: bgYellow(0-1), bgOrange(2), bgCyan(3), bgMagenta(4+)
 * 2. Error/fail keywords => colorBgRed
 * 3. Success/done keywords => colorGreen
 * 4. Path or URL-like text => colorDim
 * 5. Otherwise no auto-color (returns null)
 *
 * @param {string} text - The log text to analyze
 * @returns {((str: string) => string) | null} A color function or null if no auto-color applies
 */
function _getAutoColor(text) {
  // 1. Repeated-char markers — level = marker length - 1 (e.g. >>> = level 2)
  const markerMatch = text.match(_MARKER_REGEX);
  if (markerMatch) {
    const marker = markerMatch[1];
    const ch = marker[0];
    const level = marker.length - 1;

    if (ch === ">") {
      if (level === 0) return colorYellow;
      if (level === 1) return colorGreen;
      if (level === 2) return colorCyan;
      if (level === 3) return colorBlue;
      return colorMagenta;
    }

    if (ch === "<") {
      if (level === 0) return colorOrange;
      if (level === 1) return colorRed;
      if (level === 2) return colorBlue;
      return colorMagenta;
    }

    if (ch === "#") {
      if (level <= 1) return colorBoldYellow;
      if (level === 2) return colorBoldCyan;
      if (level === 3) return colorBoldMagenta;
      return colorOrange;
    }
  }

  // 2. Error/fail keywords => colorBgRed
  if (/(?<=^| )(err|error|errors|fail|failed|failing|failure|failures)(?=$| )/i.test(text)) {
    return colorBgRed;
  }

  // 3. Success/done/finished keywords => colorGreen
  // (?<!auto) prevents matching "autocomplete"
  if (
    /(?<=^| )(done|success|succeed|succeeded|succeeds|finished|accept|accepted|(?<!auto)complete|(?<!auto)completed)(?=$| )/i.test(text)
  ) {
    return colorGreen;
  }

  // 4. Path or URL-like text => colorDim
  if (_looksLikePathOrUrl(text.trim())) {
    return colorDim;
  }

  return null;
}

/**
 * Applies auto-color to each log element independently via _getAutoColor.
 * Elements with existing ANSI codes are preserved as-is.
 * Marker elements (e.g. `>>>`) are stripped to a single char with indentation
 * matching the marker count (e.g. `>>> hello` → `   > hello`).
 * @param {any[]} data - The log arguments
 * @returns {any[]} The potentially colorized log arguments
 */
function _applyAutoColor(data) {
  return data
    .map((elem) => {
      let str = String(elem);
      // Preserve elements that already have user-provided ANSI color codes
      if (str.includes("\x1b[")) return elem;
      const autoColor = _getAutoColor(str);
      // Strip repeated markers to single char, indent by marker count (skip pure line-break strings)
      if (str !== LINE_BREAK_HASH) str = str.replace(_MARKER_REGEX, (_, marker) => "".padStart(marker.length - 1, " ") + marker[0] + " ");
      return autoColor ? autoColor(str) : str;
    })
    .map((elem) => (IS_NO_COLOR ? String(elem).replace(/\x1b\[[0-9;]*m/g, "") : elem));
}

/**
 * Link diagnostic HTTP(S)/file URLs only on a non-dumb output TTY.
 * Existing OSC 8 text is preserved; URL text and query parameters remain visible.
 * @param {string} value Diagnostic text, not machine output.
 * @param {boolean} [isTTY] Whether the final output stream is a terminal.
 * @param {string} [term] Terminal type; dumb terminals receive plain text.
 * @returns {string} Text with blue OSC 8 URL labels when supported, without suffix hints.
 */
function formatTerminalLinks(value, isTTY = process.stderr?.isTTY, term = process.env.TERM) {
  if (!isTTY || !term || term === "dumb" || value.includes("\x1b]8;")) return value;
  return value.replace(/(?:https?:\/\/|file:\/\/\/)[^\s\x00-\x20\x7f-\x9f<>"'`]+/g, (match) => {
    let url = match.replace(/[.,;]+$/, "");
    // Remove prose delimiters, but keep balanced parentheses used by real URL paths.
    for (const [open, close] of [
      ["(", ")"],
      ["[", "]"],
      ["{", "}"],
    ]) {
      while (url.endsWith(close) && url.split(close).length > url.split(open).length) url = url.slice(0, -1);
    }
    const suffix = match.slice(url.length);
    return `\x1b]8;;${url}\x1b\\${color(url, "34m")}\x1b]8;;\x1b\\${suffix}`;
  });
}

/**
 * Logs colored text to stderr via console.error. Safe in the `node | bash` pipeline
 * because stderr is never piped to bash. Auto-applies colors based on marker keywords
 * and indentation level, then adds OSC 8 links on terminal stderr.
 * Use this for diagnostics; raw console.log would execute text as bash commands.
 * @param {...string} data - Diagnostic strings, with automatic colors and terminal links.
 * @returns {void} Writes only to stderr.
 */
function log(...data) {
  const coloredData = _applyAutoColor(data).map((value) => formatTerminalLinks(String(value)));
  console.error(...coloredData);
}

/**
 * Logs colored text via the bash pipeline using a bash printf command.
 * Auto-applies colors based on marker keywords and indentation level.
 * Unlike log() which writes to stderr immediately during Node execution,
 * this emits a bash command so the message appears when bash actually
 * reaches that point in the pipeline.
 * @param {...string} data - Strings to log (colors applied automatically)
 */
function echo(...data) {
  const coloredData = _applyAutoColor(data);
  const joined = coloredData.map((s) => String(s)).join(" ");
  const escaped = joined.replace(/'/g, "'\\''");
  emitBash(`printf '%s\\n' '${escaped}' >&2`);
}

/**
 * Named color map for log. Each key is a descriptive color name
 * mapped to its ANSI escape code. Used to generate colorGreen, colorRed, etc.
 */
const LOG_COLORS = {
  green: "32m",
  yellow: "33m",
  cyan: "36m",
  dim: "2m",
  red: "1;31m",
  // Truecolor, not ANSI 41/97: terminal themes remap those palette slots to a
  // muted red + off-white (washed out). #ffffff on #a50000 is ~8:1 contrast on any
  // theme — same pair as the SUDO_PROMPT banner in bash-command-wrappers.profile.bash.
  bgRed: "1;38;2;255;255;255;48;2;165;0;0m",
  bgYellow: "43;30m",
  bgCyan: "46;30m",
  bgMagenta: "45;97;1m",
  bgOrange: "48;5;208;30m",
  bgBlue: "44;97;1m",
  magenta: "35m",
  orange: "38;5;208m",
  blue: "34m",
  boldYellow: "1;33m",
  boldCyan: "1;36m",
  boldMagenta: "1;35m",
};

/** @type {(str: string) => string} */ const colorGreen = (str) => color(str, LOG_COLORS.green);
/** @type {(str: string) => string} */ const colorYellow = (str) => color(str, LOG_COLORS.yellow);
/** @type {(str: string) => string} */ const colorCyan = (str) => color(str, LOG_COLORS.cyan);
/** @type {(str: string) => string} */ const colorDim = (str) => color(str, LOG_COLORS.dim);
/** @type {(str: string) => string} */ const colorRed = (str) => color(str, LOG_COLORS.red);
/** @type {(str: string) => string} */ const colorBgRed = (str) => color(str, LOG_COLORS.bgRed);
/** @type {(str: string) => string} */ const colorBgYellow = (str) => color(str, LOG_COLORS.bgYellow);
/** @type {(str: string) => string} */ const colorBgCyan = (str) => color(str, LOG_COLORS.bgCyan);
/** @type {(str: string) => string} */ const colorBgMagenta = (str) => color(str, LOG_COLORS.bgMagenta);
/** @type {(str: string) => string} */ const colorBgOrange = (str) => color(str, LOG_COLORS.bgOrange);
/** @type {(str: string) => string} */ const colorBgBlue = (str) => color(str, LOG_COLORS.bgBlue);
/** @type {(str: string) => string} */ const colorMagenta = (str) => color(str, LOG_COLORS.magenta);
/** @type {(str: string) => string} */ const colorOrange = (str) => color(str, LOG_COLORS.orange);
/** @type {(str: string) => string} */ const colorBlue = (str) => color(str, LOG_COLORS.blue);
/** @type {(str: string) => string} */ const colorBoldYellow = (str) => color(str, LOG_COLORS.boldYellow);
/** @type {(str: string) => string} */ const colorBoldCyan = (str) => color(str, LOG_COLORS.boldCyan);
/** @type {(str: string) => string} */ const colorBoldMagenta = (str) => color(str, LOG_COLORS.boldMagenta);

// --- Script Processing & Execution ---
/** @type {Map<string, string>} Cache for script file contents read during inline mode */
const _scriptContentCache = new Map();

/**
 * Determines the bundle type for a script file. Scripts of the same bundle type are
 * collected into a single process invocation to avoid repeating index.js / process startup.
 * @param {string} file - The resolved script file path
 * @returns {"js"|"sh"|null} The bundle type, or null if the file cannot be bundled
 */
function _getBundleRunnerType(file) {
  if (file.includes(".su.sh.js")) return null;
  if (file.includes(".su.sh")) return null;
  if (file.includes(".sh.js")) return null; // TODO: bundle .sh.js files (IIFE-wrap, single node | bash) in a future pass
  if (file.includes(".su.js")) return "su.js";
  if (file.includes(".js")) return "js";
  if (file.includes(".sh")) return "sh";
  return null;
}

/**
 * Finds exact paths or basename/stem matches within a folder boundary, with optional edge stars.
 * @param {string} file - Repository-prefixed file selector.
 * @param {string[]} allRepoFiles - Candidate repository script paths; never mutated.
 * @returns {string[]} Matching canonical paths, with an exact path taking priority.
 */
function _getScriptSelectorMatches(file, allRepoFiles) {
  const exact = allRepoFiles.find((candidate) => candidate.toLowerCase() === file.toLowerCase());
  if (exact) return [exact];
  const inputBase = path.basename(file);
  const inputFolder = `${path.dirname(file)}/`.toLowerCase();
  return allRepoFiles.filter(
    (candidate) =>
      candidate.toLowerCase().startsWith(inputFolder) &&
      (_matchesSelector(path.basename(candidate), inputBase) ||
        _matchesSelector(path.basename(candidate, path.extname(candidate)), inputBase)),
  );
}

/**
 * Resolves one exact script selection and removes its path to prevent duplicate execution.
 * @param {string} file - Repository-prefixed script selector.
 * @param {string} originalFile - Caller-facing selector for diagnostics.
 * @param {string[]} allRepoFiles - Candidate paths; the unique match is removed.
 * @returns {{ resolvedFile: string, fileExists: boolean, description: string, fileMatchState: string|undefined }} Resolution result.
 */
function _resolveScriptFile(file, originalFile, allRepoFiles) {
  const matches = _getScriptSelectorMatches(file, allRepoFiles);
  if (matches.length > 1) {
    return {
      resolvedFile: file,
      fileExists: false,
      description: `Ambiguous "${originalFile}" — matched ${matches.length}: ${matches.join(", ")}.`,
      fileMatchState: "ambiguous",
    };
  }
  const foundMatchedPath = matches[0];

  const fileExists = !!foundMatchedPath;
  let description = "";
  let fileMatchState;
  if (fileExists) {
    if (file !== foundMatchedPath) {
      description = `Expanded ${originalFile} to ${foundMatchedPath}`;
      fileMatchState = "expanded_match";
    }
    // purge matched file from the list to prevent duplicate matches
    const idx = allRepoFiles.indexOf(foundMatchedPath);
    if (idx !== -1) allRepoFiles.splice(idx, 1);
  } else {
    description = `File not found: ${file}`;
    fileMatchState = "not_found";
  }

  return {
    resolvedFile: fileExists ? foundMatchedPath : file,
    fileExists,
    description,
    fileMatchState,
  };
}

/**
 * Expands edge wildcards and duplicate exact basenames, collecting approval requests before execution.
 * @param {string[]} softwareFiles - Caller-supplied script selectors.
 * @param {string[]} allRepoFiles - Candidate canonical script paths; never mutated.
 * @param {SelectorConfirmation[]} [confirmations] - Output queue for multiple-match warnings.
 * @returns {string[]} Expanded, deduplicated selections; unmatched literals remain for error reporting.
 */
function _expandWildcardScriptFiles(softwareFiles, allRepoFiles, confirmations = []) {
  const seen = new Set();
  const expanded = [];

  /**
   * Pushes a script entry once, preserving first-seen order.
   * @param {string} file - Script file entry to append.
   * @returns {void} Adds only previously unseen entries.
   */
  function pushUnique(file) {
    if (!file || seen.has(file)) return;
    seen.add(file);
    expanded.push(file);
  }

  for (const entry of softwareFiles) {
    const raw = (entry || "").trim();
    const probe = raw.startsWith("software/") ? raw : `software/scripts/${raw}`;
    const matches = _getScriptSelectorMatches(probe, allRepoFiles);
    if (matches.length === 0) {
      pushUnique(raw);
      continue;
    }

    if (matches.length > 1) confirmations.push({ keyword: raw, mode: "files", matches });
    for (const match of matches) pushUnique(match);
  }

  return expanded;
}

/**
 * Script-first / preset-fallback resolution for plain bare CLI args.
 *
 * For each entry in `softwareFiles` that came from a plain bare arg (no `--files=` flag,
 * no `@` prefix — see `BASHRC_BARE_ARGS` set by `parseRawArgs`), if script resolution
 * returns `not_found`, retry as a preset. On a preset hit, splice in the preset's
 * expanded file list at that position. Multiple matches join the preflight approval queue.
 *
 * Entries from `--files=`, `--refresh=`, or `--preset=` expansion are NEVER fallback-eligible;
 * the explicit flag means the user is asserting intent and a typo should fail loudly.
 *
 * Probes script resolution on a SHALLOW COPY of `allRepoFiles` so this helper stays
 * side-effect-free — the real (mutating) resolution happens later in `_runScripts`.
 *
 * @param {string[]} softwareFiles - Caller-supplied script list (post-CSV split).
 * @param {string[]} allRepoFiles - Repo file list for the script-resolution probe.
 * @param {SelectorConfirmation[]} [confirmations] - Output queue for multiple preset matches.
 * @returns {string[]} New list with exact or explicit wildcard preset expansions spliced in.
 * @throws {Error} When preset expansion finds a cycle or an unknown referenced preset.
 */
function _resolveBareArgPresetFallback(softwareFiles, allRepoFiles, confirmations = []) {
  const bareArgsCsv = process.env.BASHRC_BARE_ARGS || "";
  if (!bareArgsCsv) return softwareFiles;
  const bareArgs = new Set(
    bareArgsCsv
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  if (bareArgs.size === 0) return softwareFiles;

  const presetMap = loadPresets();
  const known = Object.keys(presetMap);
  if (known.length === 0) return softwareFiles;

  const result = [];
  for (const entry of softwareFiles) {
    if (!bareArgs.has(entry)) {
      result.push(entry);
      continue;
    }

    // Probe script resolution on a shallow copy so the mutation in _resolveScriptFile
    // (which removes matched entries from allRepoFiles for dedup) doesn't affect the
    // real downstream pass.
    const probe = entry.startsWith("software/") ? entry : `software/scripts/${entry}`;
    const probeRepo = allRepoFiles.slice();
    const resolved = _resolveScriptFile(probe, entry, probeRepo);

    // Script found OR ambiguous → keep as-is; downstream handles the rest.
    if (resolved.fileMatchState !== "not_found") {
      result.push(entry);
      continue;
    }

    const matches = known.filter((name) => _matchesSelector(name, entry));
    if (matches.length > 0) {
      if (matches.length > 1) confirmations.push({ keyword: entry, mode: "presets", matches });
      for (const name of matches) result.push(...expandPresetFiles(name, presetMap));
    } else {
      // Neither script nor preset matched. Leave the entry in place so the existing
      // "File not found" path in _runScripts prints its script-side suggestions;
      // ME also surface the preset list here so the user sees both worlds.
      log(`>> Bare arg "${entry}" matched no script and no preset. Available presets: ${known.join(", ")}`);
      result.push(entry);
    }
  }
  return result;
}

/**
 * Reads a script file's content via readText with caching. Results are cached to avoid
 * re-fetching (e.g. index.js is read once and reused for every .js script).
 * @param {string} file - The repo-relative file path (e.g. "software/index.js")
 * @returns {Promise<string>} The file content
 */
async function _readScriptContent(file) {
  if (_scriptContentCache.has(file)) return _scriptContentCache.get(file);
  const content = await readText`${file}`;
  _scriptContentCache.set(file, content);
  return content;
}

/**
 * Logs a consistent per-script progress line for _runScripts.
 * @param {string} file - The script file path
 * @param {number} index - Zero-based index of the script
 * @param {number} total - Total number of script files
 * @param {string} [bundleLabel] - Optional bundle label to display after the percentage
 */
function _logRunScript(file, index, total, bundleLabel) {
  const label = bundleLabel ? ` [${bundleLabel}]` : "";
  echo(`# _runScripts | ${file} (${calculatePercentage(index + 1, total)}%)${label}`);
}

/**
 * Emits bundled JS script entries as _registerBundledScript() calls.
 * Includes index.js once, wraps each script in a scoped callback, and closes the heredoc.
 * Shared by _emitBundledJsScripts and _emitBundledSuJsScripts.
 * @param {{ resolvedFile: string, isRefreshTarget: boolean, index: number }[]} validEntries - Validated bundle entries
 * @param {number} totalFiles - Total number of script files (for percentage display)
 * @param {string} heredocDelimiter - The heredoc delimiter string
 * @param {string} [bundleLabel] - Optional bundle label for logging
 * @returns {Promise<void>}
 */
async function _emitBundledJsEntries(validEntries, totalFiles, heredocDelimiter, bundleLabel) {
  emitBash(await _readScriptContent("software/index.js"));

  for (let i = 0; i < validEntries.length; i++) {
    const e = validEntries[i];
    const scriptContent = await _readScriptContent(e.resolvedFile);
    const pct = calculatePercentage(e.index + 1, totalFiles);
    emitBash(
      `
      // --- ${e.resolvedFile} ---
      _registerBundledScript(${JSON.stringify(e.resolvedFile)}, ${e.isRefreshTarget}, ${JSON.stringify(pct)}, ${JSON.stringify(bundleLabel || "")}, () => {
        var doWork, undoWork;
        ${scriptContent}
        return { doWork, undoWork };
      });
    `.trim(),
    );
  }

  emitBash(heredocDelimiter);
}

/**
 * Emits a single `node` heredoc that bundles multiple consecutive `.js` scripts.
 * index.js is included once; each script is IIFE-wrapped to isolate scope. A master
 * `doWork`/`undoWork` runs them sequentially with per-script error handling and
 * IS_REFRESH_MODE management.
 * @param {{ file: string, originalFile: string, isRefreshTarget: boolean, index: number }[]} entries - Bundle entries
 * @param {string[]} allRepoFiles - List of all file paths in the repository (mutated)
 * @param {number} totalFiles - Total number of script files (for percentage display)
 * @returns {Promise<void>}
 */
async function _emitBundledJsScripts(entries, allRepoFiles, totalFiles) {
  const bundleLabel = entries.length > 1 ? `Bundle #${++_bundleIdCounter} JS Bundle (${entries.length} scripts)` : undefined;
  const validEntries = [];

  for (const entry of entries) {
    const resolved = entry.resolved;
    if (resolved.fileExists) {
      validEntries.push({ ...entry, file: resolved.resolvedFile, ...resolved });
    } else {
      echo(`>>`, colorOrange(entry.originalFile), colorRed(`does not exist`));
      scriptProcessingResults.push({
        file: entry.originalFile,
        path: resolved.resolvedFile,
        script: "",
        tempFileCommand: "",
        status: "error",
        fileMatchState: resolved.fileMatchState,
        description: resolved.description,
        bundleLabel,
      });
    }
  }

  if (validEntries.length === 0) return;

  // Use sudo runner when any entry in the bundle is a .su.js script (skip sudo in dry run)
  const hasSudo = !IS_DRY_RUN && validEntries.some((e) => e.file.includes(".su.js"));
  const heredocDelimiter = ["_BASHRC", "INLINE", "EOF_"].join("_");
  const nodeBin = process.execPath; // absolute path to the running node binary, works with sudo even when node isn't on root's PATH
  let runner = `${nodeBin}`;
  if (hasSudo) {
    runner = `sudo -E ${nodeBin}`;
    const suScripts = validEntries.filter((e) => e.file.includes(".su.js")).map((e) => e.file);
    log(`[sudo] _emitBundledJsScripts: sudo -E ${nodeBin} for ${suScripts.join(", ")}`);
  }
  const tempFileCommand = `${runner} <<'${heredocDelimiter}'`;
  emitBash(tempFileCommand);
  await _emitBundledJsEntries(validEntries, totalFiles, heredocDelimiter, bundleLabel);

  for (const e of validEntries) {
    scriptProcessingResults.push({
      file: e.originalFile,
      path: e.resolvedFile,
      script: `bundled (${validEntries.length} JS scripts)`,
      tempFileCommand,
      status: "success",
      fileMatchState: e.fileMatchState,
      description: e.description,
      bundleLabel,
    });
  }
}

/**
 * Emits per-script `bash` heredocs for consecutive `.sh` scripts.
 * Each script gets its own `bash <<'DELIM'` block so background tasks in one script
 * don't block the next — non-interactive bash exits immediately when foreground completes,
 * orphaning background jobs to PID 1 where they continue running.
 * Only called in inline mode; non-inline fallback is handled by _runScripts.
 * @param {{ file: string, originalFile: string, isRefreshTarget: boolean, index: number }[]} entries - Bundle entries
 * @param {string[]} allRepoFiles - List of all file paths in the repository (mutated)
 * @param {number} totalFiles - Total number of script files (for percentage display)
 * @returns {Promise<void>}
 */
async function _emitBundledShScripts(entries, allRepoFiles, totalFiles) {
  const bundleLabel = entries.length > 1 ? `Bundle #${++_bundleIdCounter} SH Bundle (${entries.length} scripts)` : undefined;

  // Dry run skips shell scripts entirely — only JS scripts run in dry-run mode
  if (IS_DRY_RUN) {
    for (const entry of entries) {
      _logRunScript(entry.file, entry.index, totalFiles, bundleLabel);
      echo(`>> [DryRun] Skipping shell script: ${entry.file}`);
      scriptProcessingResults.push({
        file: entry.originalFile,
        path: entry.file,
        script: "",
        tempFileCommand: "",
        status: "skipped",
        description: "[DryRun] Shell scripts are skipped in dry-run mode",
        bundleLabel,
      });
    }
    return;
  }

  const validEntries = [];

  for (const entry of entries) {
    const resolved = entry.resolved;
    if (resolved.fileExists) {
      validEntries.push({ ...entry, file: resolved.resolvedFile, ...resolved });
    } else {
      echo(`>>`, colorOrange(entry.originalFile), colorRed(`does not exist`));
      scriptProcessingResults.push({
        file: entry.originalFile,
        path: resolved.resolvedFile,
        script: "",
        tempFileCommand: "",
        status: "error",
        fileMatchState: resolved.fileMatchState,
        description: resolved.description,
        bundleLabel,
      });
    }
  }

  if (validEntries.length === 0) return;

  const heredocDelimiter = ["_BASHRC", "INLINE", "EOF_"].join("_");
  const tempFileCommand = `bash <<'${heredocDelimiter}'`;
  const nodeBin = JSON.stringify(process.execPath);

  for (let i = 0; i < validEntries.length; i++) {
    const e = validEntries[i];
    const scriptContent = await _readScriptContent(e.resolvedFile);

    // Each script gets its own bash process so background tasks cannot block the next script.
    const statusFile = BASHRC_TEMP_DIR ? `${BASHRC_TEMP_DIR}/script-status-${e.index}` : "";
    emitBash(`# --- ${e.resolvedFile} ---`);
    _logRunScript(e.resolvedFile, e.index, totalFiles, bundleLabel);
    emitBash(e.isRefreshTarget ? `export IS_REFRESH_MODE=1` : `unset IS_REFRESH_MODE`);
    if (statusFile) emitBash(`rm -f -- ${JSON.stringify(statusFile)}`);
    emitBash(`_sh_bench_start=$(date +%s)`);
    emitBash(
      statusFile
        ? `if BASHRC_SCRIPT_STATUS_FILE=${JSON.stringify(statusFile)} bash <<'${heredocDelimiter}'`
        : `if bash <<'${heredocDelimiter}'`,
    );
    emitBash(scriptContent);
    emitBash(heredocDelimiter);
    emitBash(`then _sh_exit_status=0; else _sh_exit_status=$?; fi`);
    emitBash(`_sh_bench_dur_ms=$(( ($(date +%s) - _sh_bench_start) * 1000 ))`);
    if (BASHRC_TEMP_DIR) {
      emitBash(
        `_SH_BENCH_FILE=${JSON.stringify(e.resolvedFile)} _SH_BENCH_DUR="$_sh_bench_dur_ms" _SH_EXIT_STATUS="$_sh_exit_status" _SH_STATUS_FILE=${JSON.stringify(statusFile)} ${nodeBin} -e "const fs=require('fs'),p=process.env.BASHRC_TEMP_DIR+'/run_timing.json',d=JSON.parse(fs.readFileSync(p,'utf8')),scripts=d.scripts||{};let status='success',error='';try{error=fs.readFileSync(process.env._SH_STATUS_FILE,'utf8').trim()}catch(e){if(e.code!=='ENOENT')throw e}if(Number(process.env._SH_EXIT_STATUS)!==0){status='error';error='Exited with status '+process.env._SH_EXIT_STATUS}else if(error){status='skipped'}scripts[process.env._SH_BENCH_FILE]={duration_ms:Number(process.env._SH_BENCH_DUR),status,error};d.scripts=scripts;fs.writeFileSync(p,JSON.stringify(d));try{fs.unlinkSync(process.env._SH_STATUS_FILE)}catch(e){if(e.code!=='ENOENT')throw e}"`,
      );
    }
  }

  for (const e of validEntries) {
    scriptProcessingResults.push({
      file: e.originalFile,
      path: e.resolvedFile,
      script: `bundled (${validEntries.length} SH scripts)`,
      tempFileCommand,
      status: "success",
      fileMatchState: e.fileMatchState,
      description: e.description,
      bundleLabel,
    });
  }
}

/**
 * Prints a formatted table of OS flags (is_os_*) to stdout via a generated node command.
 * Respects the SHOULD_PRINT_OS_FLAGS environment variable to suppress output.
 * @returns {void}
 */
function printOsFlags() {
  if (SHOULD_PRINT_OS_FLAGS) {
    printSectionBlock(`OS Flags`);
    Object.keys(process.env)
      .filter((envKey) => envKey.indexOf("is_os_") === 0)
      .forEach((envKey) => {
        const isEnabled = process.env[envKey] === "1";
        const label = envKey.padEnd(30, " ") + ":";
        echo(isEnabled ? `${label} Yes` : colorDim(`${label} No`));
      });
  }
}

/**
 * Prints a formatted list of script files that will be executed to stdout via a generated node command.
 * @param {string[]} scriptsToRun - Array of script file paths to display
 * @returns {void}
 */
function printScriptsToRun(scriptsToRun) {
  echo(`# Scripts to Run: ${scriptsToRun.length} files`);
  for (const script of scriptsToRun) {
    echo(`>>`, script);
  }
}

/**
 * Prints a formatted section block with a header and optional content lines to stdout via a generated node command.
 * @param {string} header - The section header text
 * @param {string[]} [lines=[]] - Optional array of content lines to display between the header and footer
 * @param {boolean} [addBlock=true] - Whether to wrap the section with equal-sign line breaks
 * @returns {void}
 */
function printSectionBlock(header, lines = [], addBlock = true) {
  if (addBlock) echo(colorYellow(LINE_BREAK_EQUAL));
  echo(`# ${header}`);
  for (const line of lines || []) {
    echo(`  ${line}`);
  }
  if (addBlock) echo(colorYellow(LINE_BREAK_EQUAL));
}

// --- doWork: Unified script runner (test files or full run) ---
/**
 * Shared runner for both test-specific and full-run modes.
 * Resolves script file paths, generates bash pipeline commands, and prints results.
 * @param {string[]} softwareFiles - Array of script file paths to execute
 * @param {string[]} allRepoFiles - Array of all repo file paths for matching
 * @param {string} label - Description label for logging
 * @returns {Promise<void>}
 */
async function _runScripts(softwareFiles, allRepoFiles, label) {
  printOsFlags();
  printScriptsToRun(softwareFiles);

  // Build entries with expanded paths, refresh targets, and bundle types.
  // filterRepoScripts() already groups scripts by bundle type (js → su.js → sh),
  // so consecutive grouping here naturally produces mega-bundles.
  // Scripts with ~ prefix (e.g. ~cleanup.js, ~wrapup.sh) are excluded from bundling —
  // they are slow or have special ordering requirements and must run individually.
  let entries = softwareFiles.map((originalFile, i) => {
    let file = originalFile;
    if (!file.startsWith("software/")) {
      file = `software/scripts/${file}`;
    }
    // Resolve exact basenames early so bundle type detection uses the actual file path
    // (e.g. "git" → "software/scripts/git.js" before _getBundleRunnerType checks the extension)
    const resolved = _resolveScriptFile(file, originalFile, allRepoFiles);
    const resolvedFile = resolved.fileExists ? resolved.resolvedFile : file;
    const isRefreshTarget = REFRESH_FILES.size > 0 && _isRefreshTarget(originalFile);
    const isExcludedFromBundle = path.basename(resolvedFile).startsWith("~");
    const bundleType = isExcludedFromBundle ? null : _getBundleRunnerType(resolvedFile);
    return {
      file: resolvedFile,
      originalFile,
      isRefreshTarget,
      index: i,
      bundleType,
      resolved,
    };
  });

  // Re-check resolved paths so an extensionless basename cannot bypass profile policy
  // by resolving to a `.personal.*` or `.work.*` script.
  entries = entries.filter((entry) => _filterFilesByProfile([entry.file], is_work_profile, true).length > 0);
  const total = entries.length;

  // Keep defensive diagnostics for callers outside selector preflight; normal CLI
  // multi-match selections have already expanded and received approval.
  const ambiguous = entries.filter((e) => e.resolved.fileMatchState === "ambiguous");
  for (const entry of ambiguous) {
    echo(`>>`, colorOrange(entry.originalFile), colorRed(`is ambiguous`));
    log(entry.resolved.description);
    scriptProcessingResults.push({
      file: entry.originalFile,
      path: entry.file,
      script: "",
      tempFileCommand: "",
      status: "error",
      fileMatchState: entry.resolved.fileMatchState,
      description: entry.resolved.description,
      bundleLabel: undefined,
    });
  }

  // Group consecutive entries that share the same non-null bundleType.
  // Because filterRepoScripts() sorts by bundle type, this produces one group per type.
  // su.js entries are collected into a single group (not consecutive) to avoid multiple sudo prompts.
  const groups = [];
  let currentGroup = null;
  let suGroup = null;
  for (const entry of entries) {
    if (entry.bundleType === "su.js") {
      if (!suGroup) {
        suGroup = { type: "su.js", entries: [entry] };
        groups.push(suGroup);
      } else {
        suGroup.entries.push(entry);
      }
    } else if (entry.bundleType && currentGroup && currentGroup.type === entry.bundleType) {
      currentGroup.entries.push(entry);
    } else {
      currentGroup = { type: entry.bundleType, entries: [entry] };
      groups.push(currentGroup);
    }
  }

  /** @type {Record<string, (entries: typeof groups[0]["entries"], allRepoFiles: string[], total: number) => Promise<void>>} */
  const bundleEmitters = {
    js: _emitBundledJsScripts,
    "su.js": _emitBundledJsScripts,
    sh: _emitBundledShScripts,
  };

  for (const group of groups) {
    const emitter = bundleEmitters[group.type];
    if (emitter) {
      await emitter(group.entries, allRepoFiles, total);
    } else {
      // unbundleable (e.g. ~prefixed) — route through bundle emitters as bundles of 1
      for (const entry of group.entries) {
        const singleEmitter = bundleEmitters[_getBundleRunnerType(entry.file)];
        if (singleEmitter) {
          await singleEmitter([entry], allRepoFiles, total);
        } else {
          echo(`>> Skipping unsupported script type: ${entry.file}`);
        }
      }
    }
  }

  printScriptProcessingResults(scriptProcessingResults);
}

/* istanbul ignore next -- Serialized into a separate Node process without coverage counters. */
/**
 * Formats one script result row without ANSI color.
 * @param {{ file: string, path: string, status: string, duration_ms?: number, error?: string, description?: string, fileMatchState?: string, tempFileCommand?: string }} result - Per-script result to format.
 * @returns {string} Status, file, optional reason, and optional command without added trailing punctuation.
 */
function _formatScriptResultLine(result) {
  const duration = result.duration_ms == null ? "" : ` (${result.duration_ms}ms)`;
  const reason = String(result.error || result.description || "").trim();
  const reasonSuffix = reason ? `. ${reason.charAt(0).toUpperCase()}${reason.slice(1)}` : "";

  if (result.status === "success") {
    const target = result.fileMatchState ? `${result.file} (${result.path})` : result.file;
    return `  Success${duration} - ${target}${reasonSuffix}`;
  }
  if (result.status === "skipped") return `  Skipped${duration} - ${result.file}${reasonSuffix}`;

  const tempFileCommand = result.tempFileCommand ? ` ${result.tempFileCommand}` : "";
  return `  Error${duration} - ${result.file} (${result.path})${reasonSuffix}${tempFileCommand}`;
}

/**
 * Prints per-script results with color-coded statuses.
 * Success entries are green, errors are red, and skips are light grey.
 * Cleans up temp scripts on success unless IS_DEBUG is on.
 * @param {typeof scriptProcessingResults} results - The scriptProcessingResults array
 * @returns {void}
 */
function printScriptProcessingResults(results) {
  // write results to timing file for post-run display and CI job summary
  if (BASHRC_TEMP_DIR) {
    try {
      const timingPath = path.join(BASHRC_TEMP_DIR, "run_timing.json");
      const existing = _readRunTiming();
      existing.results = results.map((r) => ({
        file: r.file,
        path: r.path,
        status: r.status,
        description: r.description || "",
        bundleLabel: r.bundleLabel || "",
        fileMatchState: r.fileMatchState || "",
        tempFileCommand: r.tempFileCommand || "",
      }));
      fs.writeFileSync(timingPath, JSON.stringify(existing));
    } catch (err) {
      log("> Warning: failed to write results to timing file: " + err);
    }
  }

  // emit a post-run bash command to print consolidated results with per-script timing
  if (BASHRC_TEMP_DIR) {
    const timingPath = path.join(BASHRC_TEMP_DIR, "run_timing.json").replace(/'/g, "'\\''");
    const nodeBin = JSON.stringify(process.execPath);
    const statusColors = JSON.stringify({
      success: IS_NO_COLOR ? "" : LOG_COLORS.green,
      error: IS_NO_COLOR ? "" : LOG_COLORS.red,
      skipped: IS_NO_COLOR ? "" : LOG_COLORS.dim,
    });
    const formatResultLine = _formatScriptResultLine.toString();
    emitBash(`TIMING_FILE="${timingPath}" ${nodeBin} <<'_BASHRC_PRINT_RESULTS_EOF'
const fs = require("fs");
const data = JSON.parse(fs.readFileSync(process.env.TIMING_FILE, "utf8"));
const results = data.results || [];
const scripts = data.scripts || {};
const statusColors = ${statusColors};
const formatResultLine = ${formatResultLine};
const colorStatus = (line, status) => {
  const code = statusColors[status] || statusColors.error;
  return code ? "\\x1b[" + code + line + "\\x1b[0m" : line;
};
const start = data.start || "";
const merged = results.map(r => {
  const t = scripts[r.path] || {};
  return { ...r, status: t.status || r.status, duration_ms: t.duration_ms, error: t.error };
});
const successCount = merged.filter(r => r.status === "success").length;
const errorCount = merged.filter(r => r.status === "error").length;
const skippedCount = merged.filter(r => r.status === "skipped").length;
const log = (...a) => console.error(...a);
log("\\n\\n\\n");
log("#".repeat(80));
log("# Script Processing Results: " + merged.length + " files" + (start ? " (started " + start + ")" : ""));
log("## " + [
  colorStatus(successCount + " Success", "success"),
  colorStatus(errorCount + " Error", "error"),
  colorStatus(skippedCount + " Skipped", "skipped"),
].join(" / "));
let curLabel = null;
for (const r of merged) {
  const label = r.bundleLabel || "";
  if (label !== curLabel) {
    curLabel = label;
    if (label) log("## " + label);
    else if (curLabel !== null) log("## Individual");
  }
  log(colorStatus(formatResultLine(r), r.status));
}
_BASHRC_PRINT_RESULTS_EOF`);
  } else {
    // fallback: print directly when BASHRC_TEMP_DIR is not available
    _printScriptProcessingResultsDirect(results);
  }
}

/**
 * Fallback printer for script processing results when BASHRC_TEMP_DIR is not available.
 * @param {typeof scriptProcessingResults} results - The scriptProcessingResults array
 */
function _printScriptProcessingResultsDirect(results) {
  const successCount = results.filter((r) => r.status === "success").length;
  const errorCount = results.filter((r) => r.status === "error").length;
  const skippedCount = results.filter((r) => r.status === "skipped").length;

  echo(`\n\n\n`);
  echo(LINE_BREAK_HASH);
  echo(`# Script Processing Results: ${results.length} files`);
  echo(`## ${colorGreen(`${successCount} Success`)} / ${colorRed(`${errorCount} Error`)} / ${colorDim(`${skippedCount} Skipped`)}`);

  let currentBundleLabel = null;
  for (const result of results) {
    const label = result.bundleLabel || "";
    if (label !== currentBundleLabel) {
      currentBundleLabel = label;
      if (label) {
        echo(`## ${label}`);
      } else if (currentBundleLabel !== null) {
        echo(`## Individual`);
      }
    }

    const line = _formatScriptResultLine(result);
    const colorLine = result.status === "success" ? colorGreen(line) : result.status === "skipped" ? colorDim(line) : colorRed(line);
    echo(colorLine);
  }
}

/**
 * Reads the run timing JSON file from BASHRC_TEMP_DIR.
 * @returns {{ start?: string, end?: string, duration_seconds?: number, scripts?: Record<string, { duration_ms: number, status: string, error?: string }>, results?: { file: string, path: string, status: string, description: string, bundleLabel: string }[] }}
 */
function _readRunTiming() {
  if (!BASHRC_TEMP_DIR) return {};
  const timingPath = path.join(BASHRC_TEMP_DIR, "run_timing.json");
  try {
    return JSON.parse(fs.readFileSync(timingPath, "utf8"));
  } catch {
    return {};
  }
}

/**
 * Merges per-script timing and status data into the run timing JSON file.
 * Reads existing content and adds a `scripts` object keyed by filename, preserving all other fields.
 * @param {{ file: string, duration_ms: number, status: string, error?: string }[]} timings - Per-script timing entries
 */
function _mergeScriptTimings(timings) {
  if (!BASHRC_TEMP_DIR || timings.length === 0) return;
  const timingPath = path.join(BASHRC_TEMP_DIR, "run_timing.json");
  try {
    const existing = _readRunTiming();
    const scripts = existing.scripts || {};
    for (const t of timings) {
      const entry = { duration_ms: t.duration_ms, status: t.status };
      if (t.error) entry.error = t.error;
      scripts[t.file] = entry;
    }
    existing.scripts = scripts;
    fs.writeFileSync(timingPath, JSON.stringify(existing));
  } catch (err) {
    log("> Warning: failed to write script timing: " + err);
  }
}

/**
 * Confirms broad selections through the shared terminal prompt without consuming pipeline stdin.
 * @param {SelectorConfirmation[]} confirmations - Multiple-match requests collected during resolution.
 * Logs every match warning; --skip-prompt accepts these requests without a terminal.
 * @returns {Promise<void>} Resolves after explicit opt-in or acceptance of every request.
 * @throws {Error} Without opt-in, when confirmation is declined, times out, or has no controlling terminal.
 */
async function _confirmSelectorMatches(confirmations) {
  if (confirmations.length === 0) return;
  const functions = await readText`software/bootstrap/common-env-helpers.bash`;
  for (const { keyword, mode, matches } of confirmations) {
    log(colorRed(`Warning: This keyword matches multiple ${mode}: ${keyword}\n${matches.map((match) => `- ${match}`).join("\n")}`));
    if (_parsedArgs.skipPrompt) continue;
    try {
      execBashSync(`${functions}\nprompt_yes_no "$BASHRC_SELECTOR_PROMPT" Y`, {
        shell: "bash",
        env: { ...process.env, BASHRC_SELECTOR_PROMPT: colorRed("Do you wish to continue") },
        stdio: ["ignore", "pipe", "inherit"],
      });
    } catch (error) {
      if (error.status !== 1 && error.code !== "ETIMEDOUT") throw error;
      throw new Error(
        `Selection cancelled: ${keyword}. Confirmation requires a terminal and an affirmative answer (Enter defaults to Yes).`,
        { cause: error },
      );
    }
  }
}

/**
 * Resolves and confirms all requested selectors before emitting any selected scripts.
 * @returns {Promise<void>}
 * @throws {Error} When a selector cannot be resolved or confirmation is declined.
 */
async function _doWorkTestFiles() {
  if (!TEST_SCRIPT_FILES) {
    echo(`>> Skipped`);
    return;
  }

  const allRepoFiles = await getAllRepoSoftwareFiles();
  let softwareFiles = TEST_SCRIPT_FILES.split(/[,;\s]/)
    .map((s) => s.trim())
    .filter((s) => !!s);

  /** @type {SelectorConfirmation[]} All approvals must finish before the first script is emitted. */
  const confirmations = [..._parsedArgs.confirmations];
  // ---- Bare-arg preset fallback ----
  // For each entry that came from a plain bare arg (no --files=, no @ prefix), if it
  // matches no script, retry as a preset. Runs BEFORE the OS guard so preset-expanded
  // files get the same OS filtering treatment.
  softwareFiles = _resolveBareArgPresetFallback(softwareFiles, allRepoFiles, confirmations);
  softwareFiles = _expandWildcardScriptFiles(softwareFiles, allRepoFiles, confirmations);
  const missing = softwareFiles.filter(
    (file) => _getScriptSelectorMatches(file.startsWith("software/") ? file : `software/scripts/${file}`, allRepoFiles).length === 0,
  );
  if (missing.length > 0)
    throw new Error(
      `No files or presets match: ${missing.join(", ")}. Names match exactly; use explicit edge wildcards for broader selection.`,
    );
  await _confirmSelectorMatches(confirmations);

  // ---- OS folder guard ----
  // Apply the same OS-folder filter that getSoftwareScriptFiles() uses for full runs.
  // Without this, explicit --files= or preset-expanded entries like windows/windows-terminal.js
  // would run on macOS and crash. Each filtered entry is logged so the user can see why.
  softwareFiles = _filterFilesByOsGuard(softwareFiles);
  softwareFiles = _filterFilesByProfile(softwareFiles, is_work_profile, true);

  // Auto-append ~refresh-source.standalone.js to refresh SOURCE blocks in the profile
  // (full runs handle this via ~cleanup.js, but --files runs need it explicitly)
  const refreshScript = "~refresh-source.standalone.js";
  if (!softwareFiles.some((f) => f.includes(refreshScript))) {
    softwareFiles.push(refreshScript);
  }

  echo(`> _doWorkTestFiles => ${softwareFiles.length} Files, and allRepoFiles=${allRepoFiles.length} `);
  await _runScripts(softwareFiles, allRepoFiles, "Test Files");
}

/**
 * OS-folder guard for --files/--preset entries. Filters out scripts that live in an
 * OS subfolder (e.g. `windows/`, `mac/`, `wsl/`) which doesn't match the current platform,
 * and logs each filtered entry so the user can see why it was skipped. Mirrors the
 * `_filterByOsFolders` behavior used by getSoftwareScriptFiles() for full runs, but
 * accepts user-supplied paths that may or may not include the `software/scripts/` prefix.
 * @param {string[]} files - Caller-supplied script paths (e.g. `windows/windows-terminal.js`)
 * @returns {string[]} Files that pass the OS guard for the current platform
 */
function _filterFilesByOsGuard(files) {
  // Build a list of disallowed leading segments (e.g. ["windows/", "mac/"]) for
  // OS folders whose `is_os_*` flag is NOT set on the current platform.
  const disallowed = OS_SCRIPT_PATHS.filter(([valid]) => !valid).map(([, scriptPath]) => `${scriptPath.replace("software/scripts/", "")}/`);

  return files.filter((file) => {
    const norm = file.replace(/^software\/scripts\//, "");
    const hit = disallowed.find((osDir) => norm.startsWith(osDir));
    if (hit) {
      const osName = hit.replace(/\/$/, "");
      log(`>> Skipped [OS guard]: ${file} — current OS is not '${osName}'`);
      return false;
    }
    return true;
  });
}

// --- doWork: Full Run ---
/**
 * Runs the full software setup: discovers platform-applicable script files and executes them.
 * _full-setup.sh files are included only when IS_SETUP is set (--setup flag).
 * @returns {Promise<void>}
 */
async function _doWorkFullRun() {
  const allRepoFiles = await getAllRepoSoftwareFiles();
  const softwareFiles = await getSoftwareScriptFiles();

  echo(`> _doWorkFullRun => software=${softwareFiles.length} allRepoFiles=${allRepoFiles.length} setup=${IS_SETUP} `);
  await _runScripts(softwareFiles, allRepoFiles, IS_SETUP ? "Full Setup" : "Full Run");
}

// --- Bootstrap / Run Info ---

/**
 * Prints the run configuration summary to stderr. Only prints when running as bootstrap (not in script mode).
 * @returns {void}
 */
function printRunInfo() {
  const activeOsFlags = Object.keys(process.env)
    .filter((k) => k.indexOf("is_os_") === 0 && process.env[k] === "1")
    .join(",");

  const lines = [
    `local_repo          = ${IS_LOCAL_REPO}`,
    `files               = ${_parsedArgs.files || "[full run]"}`,
    `force_refresh       = ${_parsedArgs.forceRefresh}`,
    `refresh_files       = ${_parsedArgs.refreshFiles || "[none]"}`,
    `debug               = ${_parsedArgs.debug}`,
    `dryrun              = ${_parsedArgs.dryrun}`,
    `remove              = ${_parsedArgs.remove}`,
    `presets             = ${_parsedArgs.presets.length ? _parsedArgs.presets.join(",") : "[none]"}`,
    `setup               = ${_parsedArgs.setup}`,
    `work_profile        = ${is_work_profile ? "work" : "personal"} (is_work_profile=${Number(is_work_profile)})`,
    `os_flags            = ${activeOsFlags || "[none]"}`,
    `gui_flags           = ${[is_gui && "is_gui", is_gui_x11 && "is_gui_x11", is_gui_wayland && "is_gui_wayland"].filter(Boolean).join(",") || "[headless]"}`,
  ];

  log(LINE_BREAK_HASH);
  log(
    `>> run.sh started at ${new Date()
      .toISOString()
      .replace("T", " ")
      .replace(/\.\d+Z$/, "")}`,
  );
  for (const line of lines) {
    log(line);
  }

  // Detail each chosen preset (description + file list) so users see what's about to run.
  if (_parsedArgs.presets.length > 0) {
    const presetMap = loadPresets();
    log(LINE_BREAK_HASH);
    log(`>> Preset details (${_parsedArgs.presets.length}):`);
    for (const name of _parsedArgs.presets) {
      const preset = presetMap[name] || {};
      const description = preset.description || "[no description]";
      const refs = Array.isArray(preset.presets) ? preset.presets : [];
      // Try recursive expansion so the printed file list reflects what actually runs
      // (own files + files pulled in via `presets:` references). On any structural
      // error (cycle, unknown ref) fall back to the directly-declared files so the
      // run-info block still prints rather than crashing the whole run.
      let presetFiles;
      try {
        presetFiles = expandPresetFiles(name, presetMap);
      } catch {
        presetFiles = Array.isArray(preset.files) ? preset.files : [];
      }
      log(`  - ${name}`);
      log(`      description : ${description}`);
      if (refs.length) log(`      presets (${refs.length}) : ${refs.join(", ")}`);
      log(`      files (${presetFiles.length}) : ${presetFiles.length ? presetFiles.join(", ") : "[none]"}`);
    }
  }

  log(LINE_BREAK_HASH);
}

// --- Bootstrap / Main Entry Point ---
/**
 * Main bootstrap entry point. Validates required environment variables,
 * fetches host configuration, creates necessary directories, sets up
 * global error handlers, and dispatches to the appropriate work mode
 * (test files or full run).
 */
(async function () {
  const missingEnvVars = [
    ["BASH_PROFILE_CODE_REPO_RAW_URL", BASH_PROFILE_CODE_REPO_RAW_URL],
    ["BASH_SYLE_COMMON_PATH", BASH_SYLE_COMMON_PATH],
  ]
    .filter(([, value]) => !value)
    .map(([key]) => key);
  if (missingEnvVars.length > 0) {
    echo(`Missing required environment variables error: ${missingEnvVars.join(", ")}`);
    process.exit(1);
  }

  // getting the ip address mapping
  try {
    const hostnamesData = await readJson`.build/ip-address.config.hostnamesFlattened`;
    HOME_HOST_NAMES = Array.isArray(hostnamesData) ? hostnamesData : [];
  } catch (err) {
    HOME_HOST_NAMES = [];
  }

  // print run configuration (only in bootstrap mode, not script mode)
  // Must be after first await so _registerBundledScript calls from bundled heredocs have executed
  if (typeof doWork !== "function" && _bundled_scripts.length === 0) {
    printRunInfo();
  }

  // create the sy tweak folder
  const pathsToCreateDir = [];
  if (is_os_mac) pathsToCreateDir.push(await getCustomTweaksPath("mac"));
  if (is_os_windows) pathsToCreateDir.push(await getCustomTweaksPath("windows"));
  for (const aPath of pathsToCreateDir) {
    try {
      await mkdir(aPath);
    } catch (err) {
      _warnUnlessErrorCode(err, ["EEXIST"], `create tweaks folder ${aPath}`);
    }
  }

  // for debugging
  process
    .on("unhandledRejection", (reason, p) => {
      echo(`[Error] unhandledRejection ${reason} Unhandled Rejection at Promise ${p}`);
      process.exit(1);
    })
    .on("uncaughtException", (err) => {
      echo(`[Error] uncaughtException ${err} Uncaught Exception thrown`);
      process.exit(1);
    })
    .on("exit", () => {
      // safety net — log if any unflushed blocks remain (should not happen, finally block handles it)
      if (_profileBlockBuffer.size > 0) {
        console.error(`[bashrc] WARNING: ${_profileBlockBuffer.size} unflushed profile block(s) at exit`);
      }
    });

  // start script
  try {
    if (_bundled_scripts.length > 0) {
      // bundle mode: multiple scripts bundled into one process via _bundled_scripts array
      /** @type {{ file: string, duration_ms: number, status: string, error?: string }[]} */
      const _bundledTimings = [];
      for (const s of _bundled_scripts) {
        const _scriptStartMs = Date.now();
        let _scriptStatus = "success";
        let _scriptError = "";
        try {
          if (s.isRefresh) process.env.IS_REFRESH_MODE = "1";
          else delete process.env.IS_REFRESH_MODE;
          if (IS_REMOVE_MODE) {
            if (s.fn.undoWork) await s.fn.undoWork();
            else log("> No undoWork() defined for " + s.file + " — nothing to remove");
          } else {
            log("# _runScripts | " + s.file + " (" + s.pct + "%)" + (s.bundleLabel ? " [" + s.bundleLabel + "]" : ""));
            if (s.fn.doWork) await s.fn.doWork();
          }
        } catch (err) {
          if (err instanceof ScriptSkipError) {
            _scriptStatus = "skipped";
            _scriptError = err.message;
            log(">>> " + err.message);
          } else {
            _scriptStatus = "error";
            _scriptError = String(err);
            log("> Error in " + s.file + ": " + err);
          }
        }
        _bundledTimings.push({
          file: s.file,
          duration_ms: Date.now() - _scriptStartMs,
          status: _scriptStatus,
          error: _scriptError || undefined,
        });
      }
      _mergeScriptTimings(_bundledTimings);
    } else if (typeof doWork === "function") {
      // script mode: doWork/undoWork defined by a concatenated script file
      if (IS_REMOVE_MODE) {
        if (typeof undoWork === "function") {
          await undoWork();
        } else {
          echo(`> No undoWork() defined — nothing to remove`);
        }
      } else {
        await doWork();
      }
    } else if (TEST_SCRIPT_FILES) {
      await _doWorkTestFiles();
    } else {
      await _doWorkFullRun();
    }
  } catch (err) {
    if (err instanceof ScriptSkipError) {
      log(`>>> ${err.message}`);
    } else {
      process.exitCode = 1;
      echo(`> Error ${err}`);
    }
  } finally {
    await flushProfileBlocks();
    await backupProfileSnapshot("bash_syle.4-after-flush");
    await dedupeConfigBackups();
  }
})();

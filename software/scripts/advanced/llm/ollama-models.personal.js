/** Pull the Ollama models for this host's VRAM tier through the daemon's HTTP API, in the background. */

// SOURCE software/scripts/advanced/llm/llm-common.js

/**
 * Ollama daemon base URL. On WSL this reaches the Windows host install (winget
 * Ollama.Ollama, OLLAMA_HOST=0.0.0.0:11434 set by windows/_full-setup.ps1.bash)
 * through the WSL2 bridge, so no Linux `ollama` binary is needed anywhere.
 * @type {string}
 */
const OLLAMA_MODELS_API_URL = `http://127.0.0.1:${OLLAMA_PORT}`;

/**
 * Allowlist for a tag interpolated into the background shell command. Real tags are
 * `name:tag` built from letters, digits, `.`, `_`, `-`, `/` — anything else is rejected
 * rather than quoted.
 * @type {RegExp}
 */
const OLLAMA_MODEL_TAG_PATTERN = /^[A-Za-z0-9._/-]+(:[A-Za-z0-9._-]+)?$/;

/**
 * Skips hosts that must not pull: CI, dry runs, Termux, and GPU-less boxes.
 * @throws {ScriptSkipError} When this host should not pull models.
 */
function _exitIfOllamaModelPullUnsupported() {
  if (IS_CI) throw new ScriptSkipError("ollama model pull: CI");
  if (IS_DRY_RUN) throw new ScriptSkipError("ollama model pull: dry run (multi-GB downloads)");
  exitIfUnsupportedOs("is_os_android_termux");
  if (!is_system_gpu) throw new ScriptSkipError("ollama model pull: no GPU detected");
}

/**
 * Lists the model tags the daemon already has.
 * @returns {Promise<string[]|null>} Installed tags, or null when the daemon is unreachable.
 */
async function _fetchInstalledOllamaModels() {
  try {
    const json = await readJson`${OLLAMA_MODELS_API_URL}/v1/models`;
    if (!json || !Array.isArray(json.data)) return null;
    return json.data.map((m) => m && m.id).filter((id) => typeof id === "string" && id);
  } catch (err) {
    log(">> ollama model pull: /v1/models failed", err);
    return null;
  }
}

/**
 * Per-request timeout for one `/api/pull` inside the detached puller. A `stream:false`
 * pull only answers once the whole multi-GB model is on disk, so the 3s default of
 * makeRESTAPI would abort every pull; 6h bounds a stuck pull without killing a slow link.
 * @type {number}
 */
const OLLAMA_PULL_TIMEOUT_MS = 6 * 60 * 60 * 1000;

/**
 * Prevents overlapping setup runs from asking one daemon to pull the same tags twice.
 * @type {string}
 */
const OLLAMA_PULL_LOCK_PATH = path.join(BASHRC_TEMP_DIR, "ollama-pull.lock");

/**
 * Maximum age for a lock left by a terminated puller before a later run may recover it.
 * @type {number}
 */
const OLLAMA_PULL_LOCK_MAX_AGE_MS = 12 * 60 * 60 * 1000;

/**
 * Claims the pull lock atomically. Directory creation is atomic across WSL and Windows
 * filesystem mounts, unlike a check-then-write lock file.
 * @returns {boolean} True when this run owns the lock.
 */
function _claimOllamaPullLock() {
  try {
    fs.mkdirSync(OLLAMA_PULL_LOCK_PATH);
    return true;
  } catch (err) {
    if (err && err.code !== "EEXIST") throw err;
    try {
      const age = Date.now() - fs.statSync(OLLAMA_PULL_LOCK_PATH).mtimeMs;
      if (age > OLLAMA_PULL_LOCK_MAX_AGE_MS) {
        fs.rmdirSync(OLLAMA_PULL_LOCK_PATH);
        fs.mkdirSync(OLLAMA_PULL_LOCK_PATH);
        return true;
      }
    } catch (recoveryErr) {
      if (recoveryErr && recoveryErr.code !== "ENOENT") throw recoveryErr;
    }
    return false;
  }
}

/**
 * Builds the self-contained JS program the detached puller runs. It carries the real
 * makeRESTAPI / _describeRESTErrorBody source (Function#toString) plus stubs for the
 * index.js globals they touch: no URL cache, no GitHub token, OLLAMA_PULL_TIMEOUT_MS as
 * the timeout, and `log` appending timestamped lines to `logPath`. So a failed pull
 * logs exactly what makeRESTAPI logs everywhere else: method, full URL with port,
 * HTTP status, and the daemon's error message.
 * Blobs are content-addressed: a re-run skips finished layers and resumes partials.
 * @param {string[]} tags - Model tags to pull, all in parallel.
 * @param {string} logPath - Absolute log file path.
 * @returns {string} JS source for `node -e`.
 * @throws {Error} When a tag fails OLLAMA_MODEL_TAG_PATTERN.
 */
function _buildOllamaBackgroundPullProgram(tags, logPath) {
  const unsafe = tags.filter((tag) => !OLLAMA_MODEL_TAG_PATTERN.test(tag));
  if (unsafe.length > 0) throw new Error(`ollama model pull: refusing unsafe model tag(s): ${unsafe.join(", ")}`);
  return [
    `const fs = require("fs");`,
    `const LOG_PATH = ${JSON.stringify(logPath)};`,
    `const API_URL = ${JSON.stringify(OLLAMA_MODELS_API_URL)};`,
    `const TAGS = ${JSON.stringify(tags)};`,
    `function log(...parts) { fs.appendFileSync(LOG_PATH, new Date().toTimeString().slice(0, 8) + " " + parts.join(" ") + "\\n"); }`,
    `const _URL_FETCH_TIMEOUT_MS = ${OLLAMA_PULL_TIMEOUT_MS};`,
    `const LOCK_PATH = ${JSON.stringify(OLLAMA_PULL_LOCK_PATH)};`,
    `function _GITHUB_API_URL_PREFIX() { return null; }`,
    `function _readUrlCache() { return null; }`,
    `function _writeUrlCache() {}`,
    `function _getGitHubApiToken() { return ""; }`,
    `async function execBash() { throw new Error("no fetch in this node; upgrade node to 18+"); }`,
    _describeRESTErrorBody.toString(),
    makeRESTAPI.toString(),
    `(async () => {`,
    `  try {`,
    `  const version = await makeRESTAPI(API_URL + "/api/version");`,
    `  log("ollama daemon at " + API_URL + " version: " + (version || "unknown"));`,
    `  await Promise.all(TAGS.map(async (tag) => {`,
    `    log("pulling: " + tag + " (POST " + API_URL + "/api/pull)");`,
    `    // CLI equivalent: ollama pull <tag>`,
    `    const out = await makeRESTAPI(API_URL + "/api/pull", "POST", { model: tag, stream: false });`,
    `    log((out.includes('"success"') ? "done: " : "FAILED: ") + tag);`,
    `  }));`,
    `  log("all ollama pulls finished");`,
    `  } finally { try { fs.rmdirSync(LOCK_PATH); } catch (err) { log("lock cleanup failed: " + err.message); } }`,
    `})();`,
  ].join("\n");
}

/**
 * Fire-and-forget: starts the puller as a detached `node` child with stdio pointed at
 * the log file and unref()s it, so this run's node exits (and run.sh continues) at once
 * while downloads keep going.
 * @param {string[]} tags - Model tags to pull.
 * @param {string} logPath - Absolute log file path.
 * @returns {void}
 */
function _spawnOllamaBackgroundPull(tags, logPath) {
  const program = _buildOllamaBackgroundPullProgram(tags, logPath);
  const logFd = fs.openSync(logPath, "a");
  const child = require("child_process").spawn(process.execPath, ["-e", program], {
    detached: true,
    stdio: ["ignore", logFd, logFd],
  });
  child.unref();
  fs.closeSync(logFd);
}

/**
 * Registers a currently-served OLLAMA_DEFAULT_MODEL profile block (personal profiles),
 * then resolves this host's VRAM tier from `system_gpu_vram_mib` and starts background
 * pulls for every tier model the daemon does not already have. Side effect: spawns
 * one detached `node` puller (fire-and-forget) that appends to `$BASHRC_TEMP_DIR/ollama-pull.log`.
 * @returns {Promise<void>}
 * @throws {ScriptSkipError} When the host is gated out or the daemon is unreachable.
 */
async function doWork() {
  exitIfGameSystem();
  const providers = await getOllamaProviderInputs();
  const defaultModel = getOllamaDefaultModel(providers);
  if (defaultModel) {
    if (!OLLAMA_MODEL_TAG_PATTERN.test(defaultModel)) throw new Error("ollama: refusing unsafe default model tag");
    registerWithBashSyleProfile("ollama default model", `export OLLAMA_DEFAULT_MODEL="\${OLLAMA_DEFAULT_MODEL:-${defaultModel}}"`);
  } else {
    removeFromBashSyleProfile("ollama default model");
    log(">> ollama default model: removing registration — no reachable host serves a model");
  }

  _exitIfOllamaModelPullUnsupported();

  const tier = getOllamaVramTier(system_gpu_vram_mib);
  const wanted = getOllamaModelsForVram(system_gpu_vram_mib);
  log(`>> ollama model pull: ${system_gpu_vram_mib} MiB VRAM (0 = unknown) → ${tier.id} tier (${tier.description})`);

  const installed = await _fetchInstalledOllamaModels();
  if (installed === null) {
    throw new ScriptSkipError(`ollama model pull: daemon not reachable at ${OLLAMA_MODELS_API_URL}`);
  }

  // Exact tag match, so one quant or size never suppresses another in the same family.
  const missing = wanted.filter((tag) => !installed.includes(tag));
  for (const tag of wanted.filter((t) => installed.includes(t))) {
    log(`>> ollama model pull: ${tag} already present`);
  }
  if (missing.length === 0) return;

  if (!_claimOllamaPullLock()) {
    log(">> ollama model pull: another pull is already running; skipping this run");
    return;
  }

  const logPath = path.join(BASHRC_TEMP_DIR, "ollama-pull.log");
  log(`>> ollama model pull: ${missing.length} model(s) in background: ${missing.join(", ")}`);
  log(`>> ollama model pull: progress → tail -f "${logPath}"`);
  _spawnOllamaBackgroundPull(missing, logPath);
}

/** Install pinned Decky Loader, plugins, and CSS Loader themes during CachyOS setup. */

/** Read the validated CachyOS Decky choices saved by the setup prompt script.
 * @returns {Promise<{enabled: boolean, exportArchivesToDesktop: boolean}>} Decky setup choices.
 * @throws {Error} When the prompt state omits or duplicates either required flag.
 */
async function _readCachyosDeckySetupOptions() {
  const promptState = await readText`${path.join(BASHRC_TEMP_DIR, "cachyos_setup_flags")}`;
  const enabledMatches = promptState.match(/^CACHYOS_DECKY_SETUP_ENABLED=([01])$/gm) || [];
  const backupMatches = promptState.match(/^CACHYOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP=([01])$/gm) || [];
  if (enabledMatches.length !== 1 || backupMatches.length !== 1) {
    throw new Error("CachyOS Decky setup prompt state is missing or invalid.");
  }
  return {
    enabled: enabledMatches[0] === "CACHYOS_DECKY_SETUP_ENABLED=1",
    exportArchivesToDesktop: backupMatches[0] === "CACHYOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP=1",
  };
}

/** Install selected packages once as part of the normal CachyOS setup run.
 * @returns {Promise<void>} Resolves after selected packages install; rejects when staging or runtime execution fails.
 */
async function doWork() {
  const debugPrefix = "[Decky]";
  /** Write detailed Decky diagnostics only when debug mode is enabled.
   * @param {string} message - Diagnostic event to report.
   * @returns {void} Writes one tagged message to stderr only in debug mode.
   */
  function debugDecky(message) {
    if (IS_DEBUG) log(`${debugPrefix}: ${message}`);
  }

  debugDecky(`Setup installer entered; platform=${process.platform}; CI=${IS_CI}; dryRun=${IS_DRY_RUN}`);
  exitIfUnsupportedOs("is_os_wsl");
  exitIfNotTargetOs("is_os_cachyos");
  if (!IS_SETUP || IS_CI || IS_DRY_RUN) {
    debugDecky("Setup installer skipped outside an active CachyOS setup, in CI, or during dry-run.");
    return;
  }

  const setupOptions = await _readCachyosDeckySetupOptions();
  if (!setupOptions.enabled) {
    debugDecky("Decky installation disabled by the setup prompt.");
    return;
  }

  try {
    const folder = fs.mkdtempSync(path.join(BASHRC_TEMP_DIR, "decky-"));
    const runtimeFolder = path.join(folder, "software/scripts/decky");
    const metadataFolder = path.join(folder, "software/metadata");
    fs.mkdirSync(runtimeFolder, { recursive: true });
    fs.mkdirSync(metadataFolder, { recursive: true });
    debugDecky(`Staging runtime helpers in ${folder}`);

    // Direct writes keep shared writeText progress messages out of normal setup output.
    for (const name of ["decky-runtime.common.js", "decky-zip.common.js", "decky-install.common.js", "decky-packages.common.js"]) {
      const target = path.join(runtimeFolder, name);
      /** Source contents staged for the isolated runtime. */
      const helperContents = await readText`software/scripts/decky/${name}`;
      fs.writeFileSync(target, helperContents.trim());
      debugDecky(`Staged helper ${name} at ${target}`);
    }

    const inventoryPath = path.join(metadataFolder, "decky-packages.json");
    /** Source package inventory staged for the isolated runtime. */
    const inventoryContents = await readText`software/metadata/decky-packages.json`;
    fs.writeFileSync(inventoryPath, inventoryContents.trim());
    debugDecky(`Staged package inventory at ${inventoryPath}`);

    const runtimePath = path.join(runtimeFolder, "decky-runtime.common.js");
    const repositoryRoot = process.cwd();
    const repositoryUrl = IS_LOCAL_REPO ? null : getGitHubRawUrl("");
    /** execBash timeout cap from software/index.js. */
    const runtimeCommandTimeoutMs = 300000;
    const runtimeScript = code`
      (async () => {
        process.stderr.write(${JSON.stringify(`${debugPrefix}: Runtime process started`)} + "\\n");
        try {
          await require(${JSON.stringify(runtimePath)}).install({
            repoRoot: ${JSON.stringify(repositoryRoot)},
            repositoryUrl: ${JSON.stringify(repositoryUrl)},
            exportArchivesToDesktop: ${JSON.stringify(setupOptions.exportArchivesToDesktop)},
          });
          process.stderr.write(${JSON.stringify(`${debugPrefix}: Runtime installation resolved`)} + "\\n");
        } catch (error) {
          process.stderr.write(
            ${JSON.stringify(`${debugPrefix}: Runtime installation rejected: `)} +
              (error && error.stack ? error.stack : String(error)) +
              "\\n",
          );
          process.exitCode = 1;
        }
      })();
    `;
    /** Quote one shell argument for the bounded Node runtime command. */
    const quoteShellArgument = (value) => "'" + String(value).replace(/'/g, "'\\''") + "'";
    const statusPrefix = `${debugPrefix}: runtime-exit-status=`;
    const statusCommand = `printf '%s\\n' ${quoteShellArgument(statusPrefix)}"$deckyStatus"`;
    const shellCommand =
      `${quoteShellArgument(process.execPath)} -e ${quoteShellArgument(runtimeScript)} 2>&1\n` + `deckyStatus=$?\n${statusCommand}\n`;

    debugDecky(`Executing staged runtime with timeoutMs=${runtimeCommandTimeoutMs}; repositoryUrl=${repositoryUrl || "local"}`);
    const runtimeOutput = await execBash(shellCommand, { timeout: runtimeCommandTimeoutMs });
    const statusIndex = runtimeOutput.lastIndexOf(statusPrefix);
    const statusText = statusIndex < 0 ? "" : runtimeOutput.slice(statusIndex + statusPrefix.length).split(/\r?\n/, 1)[0];
    for (const line of runtimeOutput.split(/\r\n|\r|\n/).filter(Boolean)) {
      debugDecky(`Runtime output: ${line}`);
    }
    if (!/^[0-9]+$/.test(statusText)) {
      throw new Error(`${debugPrefix}: runtime ended without an exit-status marker; inspect captured output`);
    }
    if (statusText !== "0") throw new Error(`${debugPrefix}: runtime exited with status ${statusText}`);
    debugDecky("Runtime exited with status 0.");
  } catch (error) {
    process.exitCode = 1;
    debugDecky(`Decky installation failed: ${error && error.stack ? error.stack : String(error)}`);
    throw error;
  }
}

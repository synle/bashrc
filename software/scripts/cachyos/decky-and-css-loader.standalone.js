/** Opt-in pinned Decky Loader, plugins, and CSS Loader themes for Linux desktops. */

/** Install selected packages and await the runtime instead of printing an unexecuted shell command.
 * @returns {Promise<void>} Resolves after all selected packages install; rejects when staging or runtime execution fails.
 */
async function doWork() {
  const debugPrefix = "[Decky]";
  /** Write one temporary Decky diagnostic through the runner's stderr logger.
   * @param {string} message - Diagnostic event to report.
   * @returns {void} Writes one tagged message to stderr.
   */
  function debugDecky(message) {
    log(`${debugPrefix}: ${message}`);
  }

  debugDecky(`Standalone installer entered; platform=${process.platform}; CI=${IS_CI}; dryRun=${IS_DRY_RUN}`);
  exitIfUnsupportedOs("is_os_wsl");
  exitIfNotTargetOs("is_os_cachyos", "is_os_steamos", "is_os_arch_linux", "is_os_ubuntu", "is_os_redhat");
  if (IS_CI || IS_DRY_RUN) {
    debugDecky("Explicit installer skipped in CI/dry-run; no downloads or protected writes.");
    return;
  }

  try {
    const folder = fs.mkdtempSync(path.join(BASHRC_TEMP_DIR, "decky-"));
    const runtimeFolder = path.join(folder, "software/scripts/decky");
    const metadataFolder = path.join(folder, "software/metadata");
    fs.mkdirSync(runtimeFolder, { recursive: true });
    fs.mkdirSync(metadataFolder, { recursive: true });
    debugDecky(`Staging runtime helpers in ${folder}`);

    for (const name of ["decky-runtime.common.js", "decky-zip.common.js", "decky-install.common.js", "decky-packages.common.js"]) {
      const target = path.join(runtimeFolder, name);
      await writeText(target, await readText`software/scripts/decky/${name}`);
      debugDecky(`Staged helper ${name} at ${target}`);
    }

    const inventoryPath = path.join(metadataFolder, "decky-packages.json");
    await writeText(inventoryPath, await readText`software/metadata/decky-packages.json`);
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
            exportArchivesToDesktop: ${JSON.stringify(getRuntimeOption("DO_DECKY_PLUGINS_BACKUP_TO_DESKTOP", parseBoolean))},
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
    debugDecky(`Standalone Decky installation failed: ${error && error.stack ? error.stack : String(error)}`);
    throw error;
  }
}

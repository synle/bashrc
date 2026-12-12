/** Relative source folder for the local MCP gateway package. */
const LOCALHOST_SERVICE_GATEWAY_SOURCE_FOLDER = "software/scripts/advanced/llm/mcp/localhost-service-gateway";
/** Maximum runtime for each locked dependency installation command. */
const LOCALHOST_SERVICE_GATEWAY_INSTALL_TIMEOUT_MS = 300000;

/**
 * Installs or verifies the local MCP gateway before a client publishes its config.
 * @param {{refresh?: boolean}} [options] - Force a refresh instead of reusing a healthy install.
 * @returns {Promise<void>} Resolves when the shared package, dependencies, and command shim are ready.
 * @throws {Error} If package metadata, environment, dependency installation, or command verification fails.
 */
async function installLocalhostServiceGateway({ refresh = false } = {}) {
  if (typeof refresh !== "boolean") throw new TypeError("refresh must be a boolean");

  const llmRootFolder = process.env.LLM_ROOT_FOLDER;
  if (!llmRootFolder) throw new Error("LLM_ROOT_FOLDER is not configured");
  const homeFolder = process.env.HOME;
  if (!homeFolder) throw new Error("HOME is not configured");

  const packageFolder = path.resolve(LOCALHOST_SERVICE_GATEWAY_SOURCE_FOLDER);
  const packageJsonPath = path.join(packageFolder, "package.json");
  if (!fs.existsSync(packageJsonPath)) throw new Error("localhost-service-gateway package is missing from this checkout");

  let packageJson;
  try {
    packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Error("localhost-service-gateway package.json is invalid", { cause: error });
  }
  if (
    typeof packageJson.name !== "string" ||
    !/^[a-z0-9][a-z0-9._-]*$/i.test(packageJson.name) ||
    !packageJson.bin ||
    typeof packageJson.bin !== "object" ||
    Array.isArray(packageJson.bin)
  ) {
    throw new Error("localhost-service-gateway package.json must define a valid name and executable");
  }

  const commandName = Object.keys(packageJson.bin)[0];
  const entryPoint = packageJson.bin[commandName];
  if (!commandName || !/^[a-z0-9._-]+$/i.test(commandName) || typeof entryPoint !== "string" || path.isAbsolute(entryPoint)) {
    throw new Error("localhost-service-gateway package.json has no valid executable");
  }

  const mcpFolder = path.join(llmRootFolder, "mcp");
  const installFolder = path.join(mcpFolder, packageJson.name);
  const installedEntryPoint = path.resolve(installFolder, entryPoint);
  if (!installedEntryPoint.startsWith(installFolder + path.sep)) {
    throw new Error("localhost-service-gateway executable must stay inside its package");
  }
  const legacyPackageFolder = path.join(homeFolder, ".local", "lib", "node_modules", packageJson.name);
  const binFolder = path.join(homeFolder, ".local", "bin");
  const commandLink = path.join(binFolder, commandName);

  if (!refresh && _isLocalhostServiceGatewayReady(packageJson, installFolder, installedEntryPoint, legacyPackageFolder, commandLink)) {
    log(">> localhost-service-gateway is already installed");
    return;
  }
  if (IS_DRY_RUN) {
    log(">> [DryRun] Would install localhost-service-gateway before OpenCode MCP configuration");
    return;
  }

  fs.mkdirSync(mcpFolder, { recursive: true });
  fs.rmSync(installFolder, { recursive: true, force: true });
  fs.mkdirSync(installFolder, { recursive: true });
  for (const entry of fs.readdirSync(packageFolder, { withFileTypes: true })) {
    if (entry.name === "node_modules") continue;
    fs.cpSync(path.join(packageFolder, entry.name), path.join(installFolder, entry.name), { recursive: true });
  }

  await execBash("npm ci --omit=dev --ignore-scripts --no-audit --no-fund", {
    cwd: installFolder,
    timeout: LOCALHOST_SERVICE_GATEWAY_INSTALL_TIMEOUT_MS,
  });

  fs.chmodSync(installedEntryPoint, 0o755);
  fs.mkdirSync(binFolder, { recursive: true });
  fs.rmSync(legacyPackageFolder, { recursive: true, force: true });
  fs.rmSync(commandLink, { recursive: true, force: true });
  const installResult = await execBash(
    `npm install --global --prefix "$HOME/.local" --ignore-scripts --package-lock=false . && type -P ${commandName}`,
    {
      cwd: installFolder,
      timeout: LOCALHOST_SERVICE_GATEWAY_INSTALL_TIMEOUT_MS,
    },
  );
  if (
    !installResult.includes(commandName) ||
    !_isLocalhostServiceGatewayReady(packageJson, installFolder, installedEntryPoint, legacyPackageFolder, commandLink)
  ) {
    throw new Error("localhost-service-gateway command or dependencies are not ready after installation");
  }
}

/**
 * Checks that npm's global links resolve to the shared package and its locked dependencies.
 * @param {{dependencies?: Record<string, string>}} packageJson - Source package metadata.
 * @param {string} installFolder - Shared installation folder.
 * @param {string} installedEntryPoint - Expected executable path.
 * @param {string} legacyPackageFolder - npm global package link.
 * @param {string} commandLink - npm global command shim.
 * @returns {boolean} True when every required installed path resolves and is executable.
 */
function _isLocalhostServiceGatewayReady(packageJson, installFolder, installedEntryPoint, legacyPackageFolder, commandLink) {
  try {
    if (fs.realpathSync(legacyPackageFolder) !== fs.realpathSync(installFolder)) return false;
    if (!fs.existsSync(commandLink)) return false;
    if (process.platform !== "win32" && fs.realpathSync(commandLink) !== fs.realpathSync(installedEntryPoint)) return false;
    fs.accessSync(installedEntryPoint, fs.constants.X_OK);
    return Object.keys(packageJson.dependencies || {}).every((name) => fs.existsSync(path.join(installFolder, "node_modules", name)));
  } catch (error) {
    if (["EACCES", "ENOENT", "ENOTDIR"].includes(error.code)) return false;
    throw error;
  }
}

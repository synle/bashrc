/** Refresh the local stdio MCP gateway under the shared LLM home and register its command.
 * @returns {Promise<void>} Resolves after locked dependencies and the npm command shim are ready.
 * @throws {Error} If the shared root, source package, dependency install, or command registration is invalid.
 */
async function doWork() {
  const llmRootFolder = process.env.LLM_ROOT_FOLDER;
  if (!llmRootFolder) {
    throw new Error("LLM_ROOT_FOLDER is not configured");
  }

  const packageFolder = path.resolve("software/scripts/advanced/llm/mcp/localhost-service-gateway");
  const packageJsonPath = path.join(packageFolder, "package.json");
  if (!fs.existsSync(packageJsonPath)) {
    throw new Error("localhost-service-gateway package is missing from this checkout");
  }

  let packageJson;
  try {
    packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Error("localhost-service-gateway package.json is invalid", { cause: error });
  }
  if (!packageJson.name || !packageJson.bin || typeof packageJson.bin !== "object") {
    throw new Error("localhost-service-gateway package.json must define a name and executable");
  }

  const homeFolder = process.env.HOME;
  if (!homeFolder) {
    throw new Error("HOME is not configured");
  }
  const commandName = Object.keys(packageJson.bin)[0];
  const entryPoint = packageJson.bin[commandName];
  if (!commandName || typeof entryPoint !== "string") {
    throw new Error("localhost-service-gateway package.json has no valid executable");
  }

  const mcpFolder = path.join(llmRootFolder, "mcp");
  const installFolder = path.join(mcpFolder, packageJson.name);
  const installedEntryPoint = path.join(installFolder, entryPoint);
  const legacyPackageFolder = path.join(homeFolder, ".local", "lib", "node_modules", packageJson.name);
  const binFolder = path.join(homeFolder, ".local", "bin");
  const commandLink = path.join(binFolder, commandName);

  fs.mkdirSync(mcpFolder, { recursive: true });
  fs.rmSync(installFolder, { recursive: true, force: true });
  fs.mkdirSync(installFolder, { recursive: true });
  for (const entry of fs.readdirSync(packageFolder, { withFileTypes: true })) {
    if (entry.name === "node_modules") continue;
    fs.cpSync(path.join(packageFolder, entry.name), path.join(installFolder, entry.name), { recursive: true });
  }

  await execBash("npm ci --omit=dev --ignore-scripts --no-audit --no-fund", {
    cwd: installFolder,
    timeout: 300000,
  });

  fs.chmodSync(installedEntryPoint, 0o755);
  fs.mkdirSync(binFolder, { recursive: true });
  fs.rmSync(legacyPackageFolder, { recursive: true, force: true });
  fs.rmSync(commandLink, { recursive: true, force: true });
  const installResult = await execBash(
    'npm install --global --prefix "$HOME/.local" --ignore-scripts --package-lock=false . && type -P synle-bashrc-mcp-localhost-service-gateway',
    {
      cwd: installFolder,
      timeout: 300000,
    },
  );
  if (!installResult.includes(commandName) || fs.realpathSync(legacyPackageFolder) !== fs.realpathSync(installFolder)) {
    throw new Error("localhost-service-gateway command does not resolve to the shared installation");
  }
}

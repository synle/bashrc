/** Install the local stdio MCP gateway into the user's npm prefix. */
async function doWork() {
  const packageFolder = path.resolve("software/scripts/advanced/llm/mcp/localhost-service-gateway");
  if (!fs.existsSync(path.join(packageFolder, "package.json"))) {
    throw new Error("localhost-service-gateway package is missing from this checkout");
  }
  const installResult = await execBash(
    'npm install --global --prefix "$HOME/.local" --ignore-scripts . && type -P synle-bashrc-mcp-localhost-service-gateway',
    {
      cwd: packageFolder,
      timeout: 300000,
    },
  );
  if (!installResult.includes("synle-bashrc-mcp-localhost-service-gateway")) {
    throw new Error("localhost-service-gateway installation failed or its executable is not on PATH");
  }
}

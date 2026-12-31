// SOURCE software/scripts/advanced/llm/mcp/localhost-service-gateway.install.common.js

/**
 * Refreshes the local stdio MCP gateway under the shared LLM home.
 * @returns {Promise<void>} Resolves after the package, dependencies, and command shim are ready.
 * @throws {Error} If installation or post-install verification fails.
 */
async function doWork() {
  exitIfGameSystem();
  await installLocalhostServiceGateway({ refresh: true });
}

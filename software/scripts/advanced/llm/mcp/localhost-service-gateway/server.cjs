#!/usr/bin/env node
"use strict";

const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");
const { registerAnyDocTool } = require("./mcp-anydoc.cjs");
const { registerLightOcrTool } = require("./mcp-arcships-light-ocr.cjs");

/** Creates the MCP gateway and registers local document-conversion and OCR actions.
 * @returns {McpServer} Configured MCP server.
 */
function createGatewayServer() {
  const server = new McpServer({
    name: "localhost-service-gateway",
    version: "0.1.0",
  });
  registerAnyDocTool(server);
  registerLightOcrTool(server);
  return server;
}

/** Starts the gateway over MCP stdio; stdout remains reserved for protocol messages.
 * @returns {Promise<void>} Resolves after the transport connects.
 */
async function main() {
  await createGatewayServer().connect(new StdioServerTransport());
}

if (require.main === module) {
  main().catch(() => {
    process.stderr.write("localhost-service-gateway failed to start\n");
    process.exitCode = 1;
  });
}

module.exports = { createGatewayServer };

#!/usr/bin/env node
"use strict";

const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");
const { z } = require("zod");

/** Maximum source document size accepted by the gateway. */
const MAX_INPUT_BYTES = 50 * 1024 * 1024;
/** Maximum Markdown response size returned to the MCP client. */
const MAX_OUTPUT_BYTES = 5 * 1024 * 1024;
/** Maximum time allowed for one conversion, including a cold uvx startup. */
const CONVERSION_TIMEOUT_MS = 5 * 60 * 1000;
/**
 * Resolves a document path and confines it to the MCP client's working folder.
 * @param {string} inputPath - Absolute path or path relative to the working folder.
 * @param {typeof fs} [fileSystem=fs] - Filesystem adapter, injectable for validation tests.
 * @returns {Promise<{filePath: string, workspace: string}>} Validated regular file and workspace root.
 * @throws {Error} If the path is invalid, outside the workspace, not a file, or too large.
 */
async function resolveDocument(inputPath, fileSystem = fs) {
  if (typeof inputPath !== "string" || inputPath.trim() === "" || inputPath.includes("\0")) {
    throw new TypeError("file_path must be a non-empty path");
  }
  const workspace = await fileSystem.realpath(process.cwd());
  let filePath;
  try {
    filePath = await fileSystem.realpath(path.resolve(workspace, inputPath));
  } catch (error) {
    if (error.code === "ENOENT") throw new Error("file_path does not exist or cannot be accessed");
    if (error.code === "EACCES") throw new Error("file_path is not readable");
    throw new Error("file_path could not be resolved");
  }
  const relativePath = path.relative(workspace, filePath);
  if (relativePath === ".." || relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativePath)) {
    throw new Error("file_path must resolve inside the current workspace");
  }
  const details = await fileSystem.stat(filePath);
  if (!details.isFile()) throw new Error("file_path must identify a regular file");
  if (details.size > MAX_INPUT_BYTES) throw new Error(`file exceeds the ${MAX_INPUT_BYTES}-byte limit`);
  return { filePath, workspace };
}

/**
 * Converts one validated document through the repository's MarkItDown uvx command.
 * @param {string} filePath - Validated absolute source file path.
 * @param {string} workspace - Working folder used by uvx and MarkItDown.
 * @param {typeof spawn} spawnProcess - Process launcher, injectable for adapter tests.
 * @returns {Promise<string>} Converted Markdown text.
 * @throws {Error} If uvx fails, conversion times out, or output exceeds the limit.
 */
function convertWithMarkItDown(filePath, workspace, spawnProcess) {
  return new Promise((resolve, reject) => {
    const args = ["--python", "3.12", "--from", "markitdown[all]", "markitdown", filePath];
    const child = spawnProcess("uvx", args, { cwd: workspace, stdio: ["ignore", "pipe", "pipe"] });
    const output = [];
    let outputBytes = 0;
    let failure = "";
    let settled = false;

    const finish = (error, markdown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(markdown);
    };
    const timer = setTimeout(() => {
      failure = "MarkItDown conversion timed out after five minutes";
      child.kill("SIGTERM");
    }, CONVERSION_TIMEOUT_MS);

    child.stdout.on("data", (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > MAX_OUTPUT_BYTES) {
        failure = `Markdown output exceeds the ${MAX_OUTPUT_BYTES}-byte limit`;
        child.kill("SIGTERM");
        return;
      }
      output.push(chunk);
    });
    child.stderr.resume();
    child.on("error", (error) => {
      const message = error.code === "ENOENT" ? "uvx is not installed or is not on PATH" : "could not start MarkItDown";
      finish(new Error(message));
    });
    child.on("close", (code) => {
      if (failure) return finish(new Error(failure));
      if (code !== 0) {
        return finish(new Error(`MarkItDown exited with status ${code}; check the document format and local uvx setup`));
      }
      finish(null, Buffer.concat(output).toString("utf8"));
    });
  });
}

/**
 * Creates the local gateway and registers its single document-conversion action.
 * @param {typeof spawn} [spawnProcess=spawn] - Process launcher, injectable for adapter tests.
 * @returns {McpServer} Configured MCP server.
 */
function createGatewayServer(spawnProcess = spawn) {
  const server = new McpServer(
    { name: "localhost-service-gateway", version: "0.1.0" },
    {
      instructions:
        "Convert a local document to Markdown with the markitdown_convert tool. Use a file path inside the current workspace. The source is read only; the tool returns Markdown and does not write an output file.",
    },
  );
  server.registerTool(
    "markitdown_convert",
    {
      title: "Convert a document to Markdown",
      description:
        "Convert one local PDF, Office, HTML, CSV, JSON, image, audio, or archive document to Markdown with MarkItDown. Pass file_path as an absolute path or a path relative to the current workspace. The file must be inside that workspace and smaller than 50 MiB. The tool reads the source without modifying it and returns Markdown as text; it does not create an output file. The first call may take several minutes while uvx prepares MarkItDown. Use this when you need document content in Markdown, not when you need to edit or regenerate the source document.",
      inputSchema: {
        file_path: z.string().min(1).describe("Path to the document inside the current workspace; absolute or workspace-relative."),
      },
    },
    async ({ file_path }) => {
      try {
        const { filePath, workspace } = await resolveDocument(file_path);
        const markdown = await convertWithMarkItDown(filePath, workspace, spawnProcess);
        return { content: [{ type: "text", text: markdown }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown conversion error";
        return { isError: true, content: [{ type: "text", text: message }] };
      }
    },
  );
  return server;
}

/**
 * Starts the gateway over MCP stdio; stdout remains reserved for protocol messages.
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

module.exports = { convertWithMarkItDown, createGatewayServer, resolveDocument };

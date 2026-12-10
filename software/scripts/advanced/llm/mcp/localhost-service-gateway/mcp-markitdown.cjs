"use strict";

const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const { z } = require("zod");
const { getMarkItDownFormats } = require("./mcp-common-utils.cjs");

/** Maximum source file size accepted by MarkItDown. */
const _MAX_INPUT_BYTES = 150 * 1024 * 1024;
/** Maximum Markdown response returned to the MCP client. */
const _MAX_OUTPUT_BYTES = 5 * 1024 * 1024;
/** Maximum conversion time, including a cold uvx startup. */
const _CONVERSION_TIMEOUT_MS = 5 * 60 * 1000;
/** Pinned MarkItDown sample plugin that adds RTF conversion. */
const _RTF_PLUGIN_PACKAGE = "markitdown-sample-plugin==0.1.0a1";
/** Pinned parser dependency used by the RTF plugin. */
const _RTF_PARSER_PACKAGE = "striprtf==0.0.35";
/** Copy of the shared parser-format registry. */
const _FORMATS = getMarkItDownFormats();
/** Supported extensions indexed for validation. */
const _FORMAT_BY_EXTENSION = new Map(_FORMATS.map((format) => [format.extension, format]));
/** User-facing extension list derived from the shared parser registry. */
const _EXTENSION_LIST = _FORMATS.map(({ extension }) => extension).join(", ");
/** User-facing parser package map derived from the shared parser registry. */
const _PARSER_PACKAGE_LIST = _FORMATS
  .map(({ label, extension, parserPackages }) => `${label} (${extension}): ${parserPackages.join(", ")}`)
  .join("; ");

/**
 * Resolves any readable absolute or working-folder-relative path to a supported regular document.
 * @param {string} inputPath - Absolute path or path relative to the MCP process working folder.
 * @returns {Promise<{filePath: string, format: {extension: string, label: string, parserPackages: string[], signature?: string}}>} Validated source file and format.
 * @throws {Error} If the path is invalid, unreadable, unsupported, not a regular file, or too large.
 */
async function _resolveDocument(inputPath) {
  if (typeof inputPath !== "string" || inputPath.trim() === "" || inputPath.includes("\0")) {
    throw new TypeError("file_path must be a non-empty path");
  }
  let filePath;
  try {
    filePath = await fs.realpath(path.resolve(inputPath));
  } catch (error) {
    if (error.code === "ENOENT") throw new Error("file_path does not exist or cannot be accessed");
    if (error.code === "EACCES") throw new Error("file_path is not readable");
    throw new Error("file_path could not be resolved");
  }
  const extension = path.extname(filePath).toLowerCase();
  const format = _FORMAT_BY_EXTENSION.get(extension);
  if (!format) throw new Error(`file_path must use one of these extensions: ${_EXTENSION_LIST}`);

  let details;
  try {
    details = await fs.stat(filePath);
  } catch (error) {
    if (error.code === "ENOENT") throw new Error("file_path does not exist or cannot be accessed");
    if (error.code === "EACCES") throw new Error("file_path is not readable");
    throw new Error("file_path could not be inspected");
  }
  if (!details.isFile()) throw new Error("file_path must identify a regular file");
  if (details.size > _MAX_INPUT_BYTES) throw new Error(`file exceeds the ${_MAX_INPUT_BYTES}-byte limit`);
  if (!format.signature) return { filePath, format };

  let matchesSignature = false;
  try {
    const handle = await fs.open(filePath, "r");
    try {
      const signature = Buffer.from(format.signature);
      const header = Buffer.alloc(signature.length);
      const { bytesRead } = await handle.read(header, 0, header.length, 0);
      matchesSignature = bytesRead === signature.length && header.equals(signature);
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (error.code === "EACCES") throw new Error("file_path is not readable");
    throw new Error("file_path could not be inspected");
  }
  if (!matchesSignature) throw new Error("file_path is not a valid PDF; MarkItDown was not called");
  return { filePath, format };
}

/**
 * Runs MarkItDown for one validated source file and bounds process time and output size.
 * @param {string} filePath - Canonical absolute path to a validated source file.
 * @param {string} workingDirectory - Folder used as the uvx process working directory.
 * @param {typeof spawn} spawnProcess - Process launcher, injectable for adapter tests.
 * @returns {Promise<string>} Converted Markdown text.
 * @throws {Error} If uvx fails, conversion times out, or output exceeds the configured limit.
 */
function _convertWithMarkItDown(filePath, workingDirectory, spawnProcess) {
  return new Promise((resolve, reject) => {
    const isRtf = path.extname(filePath).toLowerCase() === ".rtf";
    const args = ["--python", "3.12"];
    if (isRtf) args.push("--with", _RTF_PLUGIN_PACKAGE, "--with", _RTF_PARSER_PACKAGE);
    args.push("--from", "markitdown[all]", "markitdown");
    if (isRtf) args.push("--use-plugins");
    args.push(filePath);
    const child = spawnProcess("uvx", args, {
      cwd: workingDirectory,
      stdio: ["ignore", "pipe", "pipe"],
    });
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
    }, _CONVERSION_TIMEOUT_MS);

    child.stdout.on("data", (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > _MAX_OUTPUT_BYTES) {
        failure = `Markdown output exceeds the ${_MAX_OUTPUT_BYTES}-byte limit`;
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
 * Registers the MarkItDown action on an MCP server.
 * @param {import("@modelcontextprotocol/sdk/server/mcp.js").McpServer} server - MCP server receiving the action.
 * @param {typeof spawn} [spawnProcess=spawn] - Process launcher, injectable for adapter tests.
 * @returns {void} Registers `markitdown_convert`.
 */
function registerMarkItDownTool(server, spawnProcess = spawn) {
  server.registerTool(
    "markitdown_convert",
    {
      title: "Convert a supported document to Markdown",
      description: `Convert one local PDF, Office, CSV, EPUB, RTF, or Outlook MSG file to Markdown with Microsoft MarkItDown. Pass file_path as an absolute path or a path relative to this server's working folder. Paths are not restricted to the project workspace; the server can read any regular file that the current user can access. Only these extensions are accepted: ${_EXTENSION_LIST}. PDFs must begin with the %PDF- signature. Input size is limited to 150 MiB. Parser packages by format: ${_PARSER_PACKAGE_LIST}. MarkItDown runs through uvx using --python 3.12 --from "markitdown[all]" markitdown. RTF inputs additionally load the pinned MarkItDown sample plugin and striprtf parser. The tool reads the source without modifying it, returns Markdown as text, and does not create an output file. The first call may take several minutes while uvx prepares dependencies.`,
      inputSchema: {
        file_path: z
          .string()
          .min(1)
          .describe(
            `Path to a local document with one of these extensions: ${_EXTENSION_LIST}; absolute or relative to this server's working folder.`,
          ),
      },
    },
    async ({ file_path }) => {
      try {
        const { filePath } = await _resolveDocument(file_path);
        const markdown = await _convertWithMarkItDown(filePath, process.cwd(), spawnProcess);
        return { content: [{ type: "text", text: markdown }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown conversion error";
        return { isError: true, content: [{ type: "text", text: message }] };
      }
    },
  );
}

module.exports = { registerMarkItDownTool };

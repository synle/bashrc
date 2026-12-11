"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { z } = require("zod");

/**
 * Loads AnyDoc only when a conversion request needs its platform-native package.
 * @param {string} filePath - Canonical source path.
 * @returns {Promise<string>} Converted Markdown.
 * @throws {Error} If the package or its native binding is unavailable, or conversion fails.
 */
function _convertWithAnyDoc(filePath) {
  return require("@firecrawl/anydoc").toMarkdown(filePath);
}

/** Maximum source file size accepted by the gateway. */
const _MAX_INPUT_BYTES = 150 * 1024 * 1024;
/** Maximum Markdown response returned to the MCP client. */
const _MAX_OUTPUT_BYTES = 5 * 1024 * 1024;
/** PDF files must carry this signature before AnyDoc reads them. */
const _PDF_SIGNATURE = "%PDF-";
/** All formats supported by the installed AnyDoc Node package. */
const _SUPPORTED_EXTENSIONS = Object.freeze([
  ".pdf",
  ".doc",
  ".docx",
  ".docm",
  ".ppt",
  ".pps",
  ".pot",
  ".pptx",
  ".pptm",
  ".ppsx",
  ".ppsm",
  ".xls",
  ".xlsx",
  ".xlsm",
  ".xlsb",
  ".odt",
  ".ods",
  ".odp",
  ".rtf",
  ".epub",
  ".csv",
]);
/** Supported extensions indexed for fast validation. */
const _SUPPORTED_EXTENSION_SET = new Set(_SUPPORTED_EXTENSIONS);
/** User-facing extension list derived from the supported-format registry. */
const _EXTENSION_LIST = _SUPPORTED_EXTENSIONS.join(", ");
/** Safe client-facing messages for known AnyDoc failures. */
const _CONVERSION_ERRORS = Object.freeze({
  unsupported: "AnyDoc does not support this document content.",
  needsOcr: "This PDF needs OCR; local AnyDoc conversion does not process scanned pages.",
  malformed: "AnyDoc could not extract usable document content.",
  encrypted: "AnyDoc cannot convert encrypted or password-protected documents.",
  resourceLimit: "The document exceeded an AnyDoc parsing safety limit.",
  missingPart: "The document is incomplete and is missing required content.",
  io: "AnyDoc could not read the document.",
  hosted: "Hosted conversion is disabled for this gateway.",
});

/** Safe request-validation failure whose message can be returned to the caller. */
class _GatewayInputError extends Error {
  /**
   * Creates a client-safe validation error.
   * @param {string} message - Safe validation message.
   */
  constructor(message) {
    super(message);
    this.name = "_GatewayInputError";
  }
}

/**
 * Resolves a readable regular file whose extension AnyDoc supports.
 * @param {string} inputPath - Absolute path or path relative to the MCP process working folder.
 * @returns {Promise<string>} Canonical absolute path to the validated source file.
 * @throws {_GatewayInputError} If the path is invalid, unreadable, unsupported, not a regular file, or too large.
 */
async function _resolveDocument(inputPath) {
  if (typeof inputPath !== "string" || inputPath.trim() === "" || inputPath.includes("\0")) {
    throw new _GatewayInputError("file_path must be a non-empty path");
  }
  let filePath;
  try {
    filePath = await fs.realpath(path.resolve(inputPath));
  } catch (error) {
    if (error.code === "ENOENT") throw new _GatewayInputError("file_path does not exist or cannot be accessed");
    if (error.code === "EACCES") throw new _GatewayInputError("file_path is not readable");
    throw new _GatewayInputError("file_path could not be resolved");
  }

  const extension = path.extname(filePath).toLowerCase();
  if (!_SUPPORTED_EXTENSION_SET.has(extension)) {
    throw new _GatewayInputError(`file_path must use one of these extensions: ${_EXTENSION_LIST}`);
  }

  let details;
  try {
    details = await fs.stat(filePath);
  } catch (error) {
    if (error.code === "ENOENT") throw new _GatewayInputError("file_path does not exist or cannot be accessed");
    if (error.code === "EACCES") throw new _GatewayInputError("file_path is not readable");
    throw new _GatewayInputError("file_path could not be inspected");
  }
  if (!details.isFile()) throw new _GatewayInputError("file_path must identify a regular file");
  if (details.size > _MAX_INPUT_BYTES) throw new _GatewayInputError(`file exceeds the ${_MAX_INPUT_BYTES}-byte limit`);
  if (extension !== ".pdf") return filePath;

  let matchesSignature = false;
  try {
    const handle = await fs.open(filePath, "r");
    try {
      const signature = Buffer.from(_PDF_SIGNATURE);
      const header = Buffer.alloc(signature.length);
      const { bytesRead } = await handle.read(header, 0, header.length, 0);
      matchesSignature = bytesRead === signature.length && header.equals(signature);
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (error.code === "EACCES") throw new _GatewayInputError("file_path is not readable");
    throw new _GatewayInputError("file_path could not be inspected");
  }
  if (!matchesSignature) throw new _GatewayInputError("file_path is not a valid PDF; AnyDoc was not called");
  return filePath;
}

/**
 * Maps a typed AnyDoc failure to a safe client-facing message.
 * @param {unknown} error - Rejection from AnyDoc or gateway validation.
 * @returns {string} Safe message that does not expose local paths or parser details.
 */
function _getConversionErrorMessage(error) {
  if (error instanceof _GatewayInputError) return error.message;
  if (error && typeof error === "object" && "code" in error && error.code === "MODULE_NOT_FOUND") {
    return "AnyDoc or its native binding is not installed for this platform.";
  }
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string" &&
    Object.prototype.hasOwnProperty.call(_CONVERSION_ERRORS, error.code)
  ) {
    return _CONVERSION_ERRORS[error.code];
  }
  return "AnyDoc conversion failed.";
}

/**
 * Registers the AnyDoc action on an MCP server.
 * @param {import("@modelcontextprotocol/sdk/server/mcp.js").McpServer} server - MCP server receiving the action.
 * @param {(filePath: string) => Promise<string>} [convertDocument=_convertWithAnyDoc] - Local converter, injectable for adapter tests.
 * @returns {void} Registers `anydoc_convert`.
 */
function registerAnyDocTool(server, convertDocument = _convertWithAnyDoc) {
  server.registerTool(
    "anydoc_convert",
    {
      title: "Convert a local document with AnyDoc",
      description: `Convert one local PDF, Word, PowerPoint, Excel, OpenDocument, RTF, EPUB, or CSV file to Markdown with Firecrawl AnyDoc. Only these extensions are accepted: ${_EXTENSION_LIST}. Paths may be absolute or relative to this server's working folder, and may refer to any readable regular file. Input is limited to 150 MiB; PDFs must begin with the %PDF- signature. This server calls AnyDoc without OCR or hosted-conversion options, so document conversion stays local; scanned PDFs return an OCR-required error. The tool returns Markdown as text and does not create an output file.`,
      inputSchema: {
        file_path: z.string().min(1).describe(`Path to a supported local document: ${_EXTENSION_LIST}.`),
      },
    },
    async ({ file_path }) => {
      try {
        const filePath = await _resolveDocument(file_path);
        const markdown = await convertDocument(filePath);
        if (typeof markdown !== "string") throw new Error("AnyDoc returned an invalid Markdown result");
        if (Buffer.byteLength(markdown, "utf8") > _MAX_OUTPUT_BYTES) {
          throw new _GatewayInputError(`Markdown output exceeds the ${_MAX_OUTPUT_BYTES}-byte limit`);
        }
        return { content: [{ type: "text", text: markdown }] };
      } catch (error) {
        return { isError: true, content: [{ type: "text", text: _getConversionErrorMessage(error) }] };
      }
    },
  );
}

module.exports = { registerAnyDocTool };

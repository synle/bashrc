"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { z } = require("zod");

/**
 * Loads the native OCR engine only when an image conversion request arrives.
 * @returns {Promise<object>} Local OCR engine.
 * @throws {Error} If the package or its platform-native runtime is unavailable.
 */
function _createOcrEngine() {
  return require("@arcships/light-ocr").createEngine();
}

/**
 * Loads the PDF document API only when a PDF conversion request arrives.
 * @param {string} filePath - Canonical source PDF path.
 * @param {object} options - Bounded document options and request signal.
 * @returns {AsyncGenerator<object>} Recognized PDF pages.
 * @throws {Error} If the package or its platform-native runtime is unavailable.
 */
function _recognizeOcrDocument(filePath, options) {
  return require("@arcships/light-ocr").recognizeDocument(filePath, options);
}

/** Maximum source file size accepted by the gateway and OCR package. */
const _MAX_INPUT_BYTES = 100 * 1024 * 1024;
/** Maximum Markdown response returned to the MCP client. */
const _MAX_OUTPUT_BYTES = 5 * 1024 * 1024;
/** Maximum OCR duration per MCP request. */
const _MAX_CONVERSION_MS = 5 * 60 * 1000;
/** Maximum pages recognized from one PDF. */
const _MAX_PAGES = 100;
/** Maximum pixels rendered for one PDF page. */
const _MAX_PAGE_PIXELS = 4096 * 4096;
/** Maximum rendered pixels across one PDF request. */
const _MAX_TOTAL_PIXELS = 100 * 1024 * 1024;
/** PDF files must carry this signature before Light OCR reads them. */
const _PDF_SIGNATURE = "%PDF-";
/** Formats supported by the Light OCR package's encoded-image and PDF APIs. */
const _SUPPORTED_EXTENSIONS = Object.freeze([".pdf", ".jpg", ".jpeg", ".png"]);
/** Supported extensions indexed for fast validation. */
const _SUPPORTED_EXTENSION_SET = new Set(_SUPPORTED_EXTENSIONS);
/** User-facing extension list derived from the supported-format registry. */
const _EXTENSION_LIST = _SUPPORTED_EXTENSIONS.join(", ");
/** Safe client-facing messages for known Light OCR failures. */
const _OCR_ERRORS = Object.freeze({
  invalid_argument: "Light OCR rejected the input options.",
  invalid_image: "Light OCR could not decode this image.",
  resource_limit_exceeded: "The OCR input exceeded a Light OCR safety limit.",
  package_load_failed: "Light OCR could not load its local runtime.",
  inference_failed: "Light OCR could not recognize text in this input.",
});

/** Safe request-validation failure whose message can be returned to the caller. */
class _OcrInputError extends Error {
  /**
   * Creates a client-safe validation error.
   * @param {string} message - Safe validation message.
   */
  constructor(message) {
    super(message);
    this.name = "_OcrInputError";
  }
}

/**
 * Resolves a readable regular file whose extension Light OCR supports.
 * @param {string} inputPath - Absolute path or path relative to the MCP process working folder.
 * @returns {Promise<{filePath: string, extension: string}>} Validated source file and normalized extension.
 * @throws {_OcrInputError} If the path is invalid, unreadable, unsupported, not a regular file, or too large.
 */
async function _resolveOcrInput(inputPath) {
  if (typeof inputPath !== "string" || inputPath.trim() === "" || inputPath.includes("\0")) {
    throw new _OcrInputError("file_path must be a non-empty path");
  }

  let filePath;
  try {
    filePath = await fs.realpath(path.resolve(inputPath));
  } catch (error) {
    if (error.code === "ENOENT") throw new _OcrInputError("file_path does not exist or cannot be accessed");
    if (error.code === "EACCES") throw new _OcrInputError("file_path is not readable");
    throw new _OcrInputError("file_path could not be resolved");
  }

  const extension = path.extname(filePath).toLowerCase();
  if (!_SUPPORTED_EXTENSION_SET.has(extension)) {
    throw new _OcrInputError(`file_path must use one of these extensions: ${_EXTENSION_LIST}`);
  }

  let details;
  try {
    details = await fs.stat(filePath);
  } catch (error) {
    if (error.code === "ENOENT") throw new _OcrInputError("file_path does not exist or cannot be accessed");
    if (error.code === "EACCES") throw new _OcrInputError("file_path is not readable");
    throw new _OcrInputError("file_path could not be inspected");
  }
  if (!details.isFile()) throw new _OcrInputError("file_path must identify a regular file");
  if (details.size > _MAX_INPUT_BYTES) throw new _OcrInputError(`file exceeds the ${_MAX_INPUT_BYTES}-byte limit`);
  if (extension !== ".pdf") return { filePath, extension };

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
    if (error.code === "EACCES") throw new _OcrInputError("file_path is not readable");
    throw new _OcrInputError("file_path could not be inspected");
  }
  if (!matchesSignature) throw new _OcrInputError("file_path is not a valid PDF; Light OCR was not called");
  return { filePath, extension };
}

/**
 * Converts recognized image lines into plain, readable text.
 * @param {Array<{text: string}>} lines - OCR lines in reading order.
 * @returns {string} Non-empty recognized text, or a clear empty-result message.
 */
function _formatLines(lines) {
  if (!Array.isArray(lines)) throw new Error("Light OCR returned an invalid result");
  const text = lines
    .map((line) => (typeof line?.text === "string" ? line.text.trim() : ""))
    .filter(Boolean)
    .join("\n");
  return text || "No text recognized.";
}

/**
 * Runs OCR for a raster image and always closes its engine.
 * @param {string} filePath - Canonical source image path.
 * @param {Function} createOcrEngine - Light OCR engine factory.
 * @param {AbortSignal} signal - Request deadline signal.
 * @returns {Promise<string>} Recognized text.
 */
async function _recognizeImage(filePath, createOcrEngine, signal) {
  const imageBytes = await fs.readFile(filePath, { signal });
  const engine = await createOcrEngine();
  try {
    const result = await engine.recognizeEncoded(imageBytes, { signal });
    return _formatLines(result.lines);
  } finally {
    await engine.close();
  }
}

/**
 * Streams bounded OCR pages from a PDF into Markdown sections.
 * @param {string} filePath - Canonical source PDF path.
 * @param {Function} recognizeOcrDocument - Light OCR document API.
 * @param {AbortSignal} signal - Request deadline signal.
 * @returns {Promise<string>} Page-headed recognized text.
 */
async function _recognizePdf(filePath, recognizeOcrDocument, signal) {
  const pages = [];
  let outputBytes = 0;
  for await (const page of recognizeOcrDocument(filePath, {
    maxFileBytes: _MAX_INPUT_BYTES,
    maxPages: _MAX_PAGES,
    maxPagePixels: _MAX_PAGE_PIXELS,
    maxTotalPixels: _MAX_TOTAL_PIXELS,
    signal,
  })) {
    const pageText = _formatLines(page.lines);
    if (pageText === "No text recognized.") continue;
    const section = `## Page ${page.index + 1}\n\n${pageText}`;
    outputBytes += Buffer.byteLength(section, "utf8") + 2;
    if (outputBytes > _MAX_OUTPUT_BYTES) throw new _OcrInputError(`OCR output exceeds the ${_MAX_OUTPUT_BYTES}-byte limit`);
    pages.push(section);
  }
  return pages.length > 0 ? pages.join("\n\n") : "No text recognized.";
}

/**
 * Maps a typed Light OCR failure to a safe client-facing message.
 * @param {unknown} error - Rejection from Light OCR or gateway validation.
 * @returns {string} Safe message that does not expose local paths or native diagnostics.
 */
function _getOcrErrorMessage(error) {
  if (error instanceof _OcrInputError) return error.message;
  if (error && typeof error === "object" && "code" in error && error.code === "MODULE_NOT_FOUND") {
    return _OCR_ERRORS.package_load_failed;
  }
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string" &&
    Object.prototype.hasOwnProperty.call(_OCR_ERRORS, error.code)
  ) {
    return _OCR_ERRORS[error.code];
  }
  return "Light OCR conversion failed.";
}

/**
 * Registers the local Light OCR action on an MCP server.
 * @param {import("@modelcontextprotocol/sdk/server/mcp.js").McpServer} server - MCP server receiving the action.
 * @param {{createEngine?: Function, recognizeDocument?: Function}} [ocrApi] - OCR APIs, injectable for adapter tests.
 * @returns {void} Registers `light_ocr_convert`.
 */
function registerLightOcrTool(server, ocrApi = {}) {
  const createOcrEngine = ocrApi.createEngine ?? _createOcrEngine;
  const recognizeOcrDocument = ocrApi.recognizeDocument ?? _recognizeOcrDocument;
  server.registerTool(
    "light_ocr_convert",
    {
      title: "Read text with local Light OCR",
      description: `Run local OCR on one PDF, JPEG, or PNG and return recognized text in reading order. Only these extensions are accepted: ${_EXTENSION_LIST}. Paths may be absolute or relative to this server's working folder and may refer to any readable regular file. Input is limited to 100 MiB. PDF OCR is limited to 100 pages and 100 Mi rendered pixels. Recognition is local and offline; this tool does not send files to a hosted service or create an output file.`,
      inputSchema: {
        file_path: z.string().min(1).describe(`Path to a supported local OCR input: ${_EXTENSION_LIST}.`),
      },
    },
    async ({ file_path }) => {
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, _MAX_CONVERSION_MS);
      timer.unref?.();
      try {
        const { filePath, extension } = await _resolveOcrInput(file_path);
        const text =
          extension === ".pdf"
            ? await _recognizePdf(filePath, recognizeOcrDocument, controller.signal)
            : await _recognizeImage(filePath, createOcrEngine, controller.signal);
        if (Buffer.byteLength(text, "utf8") > _MAX_OUTPUT_BYTES) {
          throw new _OcrInputError(`OCR output exceeds the ${_MAX_OUTPUT_BYTES}-byte limit`);
        }
        return { content: [{ type: "text", text }] };
      } catch (error) {
        const message = timedOut ? "Light OCR conversion timed out after five minutes." : _getOcrErrorMessage(error);
        return { isError: true, content: [{ type: "text", text: message }] };
      } finally {
        clearTimeout(timer);
      }
    },
  );
}

module.exports = { registerLightOcrTool };

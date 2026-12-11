/** Verifies the localhost-service-gateway Light OCR action over MCP transports. */
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "fs";
import fsPromises from "node:fs/promises";
import { tmpdir } from "os";
import path from "path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import lightOcr from "../scripts/advanced/llm/mcp/localhost-service-gateway/mcp-arcships-light-ocr.cjs";

/** Light OCR tool registration under test. */
const { registerLightOcrTool } = lightOcr;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Creates a temporary OCR input outside the repository workspace.
 * @param {string} extension - File extension including its leading dot.
 * @param {string | Buffer} [contents] - Bytes written to the fixture.
 * @returns {{folder: string, filePath: string, cleanup: () => void}} Fixture path and cleanup action.
 */
function createOcrFixture(extension, contents = extension === ".pdf" ? "%PDF-1.7\nSynthetic PDF fixture\n" : "Synthetic image bytes") {
  const folder = mkdtempSync(path.join(tmpdir(), "localhost-light-ocr-"));
  const filePath = path.join(folder, `fixture${extension}`);
  writeFileSync(filePath, contents);
  return {
    folder,
    filePath: realpathSync(filePath),
    cleanup: () => rmSync(folder, { recursive: true }),
  };
}

/** Creates an in-memory MCP server with injected OCR APIs.
 * @param {{createEngine?: Function, recognizeDocument?: Function}} ocrApi - Test OCR APIs.
 * @returns {McpServer} Configured Light OCR server.
 */
function createLightOcrServer(ocrApi) {
  const server = new McpServer({ name: "light-ocr-test", version: "1.0.0" });
  registerLightOcrTool(server, ocrApi);
  return server;
}

/** Calls light_ocr_convert over paired in-memory MCP transports.
 * @param {McpServer} server - Light OCR test server.
 * @param {string} filePath - Tool input path.
 * @returns {Promise<import("@modelcontextprotocol/sdk/types.js").CallToolResult>} MCP result.
 */
async function callLightOcrTool(server, filePath, requestOptions) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "light-ocr-test-client", version: "1.0.0" });
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    return await client.callTool({ name: "light_ocr_convert", arguments: { file_path: filePath } }, undefined, requestOptions);
  } finally {
    try {
      await client.close();
    } finally {
      await server.close();
    }
  }
}

describe("localhost-service-gateway Light OCR action", () => {
  it.each([".jpg", ".jpeg", ".png"])("recognizes supported image input %s and closes its engine", async (extension) => {
    const engine = {
      recognizeEncoded: vi.fn(async () => ({ lines: [{ text: "  HELLO  " }, { text: "WORLD" }] })),
      close: vi.fn(async () => {}),
    };
    const createEngine = vi.fn(async () => engine);
    const recognizeDocument = vi.fn();
    const fixture = createOcrFixture(extension);
    try {
      const result = await callLightOcrTool(createLightOcrServer({ createEngine, recognizeDocument }), fixture.filePath);
      expect(result.isError).toBeUndefined();
      expect(result.content).toMatchInlineSnapshot(`
        [
          {
            "text": "HELLO
        WORLD",
            "type": "text",
          },
        ]
      `);
      expect(createEngine).toHaveBeenCalledOnce();
      expect(engine.recognizeEncoded).toHaveBeenCalledWith(
        expect.any(Uint8Array),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(engine.close).toHaveBeenCalledOnce();
      expect(recognizeDocument).not.toHaveBeenCalled();
    } finally {
      fixture.cleanup();
    }
  });

  it("streams PDF pages with explicit bounds and preserves page order", async () => {
    const createEngine = vi.fn();
    const recognizeDocument = vi.fn(async function* () {
      yield { index: 0, lines: [{ text: "First page" }] };
      yield { index: 1, lines: [{ text: "Second page" }] };
    });
    const fixture = createOcrFixture(".pdf");
    try {
      const result = await callLightOcrTool(createLightOcrServer({ createEngine, recognizeDocument }), fixture.filePath);
      expect(result.isError).toBeUndefined();
      expect(result.content).toMatchInlineSnapshot(`
        [
          {
            "text": "## Page 1

        First page

        ## Page 2

        Second page",
            "type": "text",
          },
        ]
      `);
      expect(recognizeDocument).toHaveBeenCalledWith(
        fixture.filePath,
        expect.objectContaining({
          maxFileBytes: 100 * 1024 * 1024,
          maxPages: 100,
          maxPagePixels: 4096 * 4096,
          maxTotalPixels: 100 * 1024 * 1024,
          signal: expect.any(AbortSignal),
        }),
      );
      expect(createEngine).not.toHaveBeenCalled();
    } finally {
      fixture.cleanup();
    }
  });

  it("rejects unsupported image types before OCR starts", async () => {
    const createEngine = vi.fn();
    const recognizeDocument = vi.fn();
    const fixture = createOcrFixture(".gif");
    try {
      const result = await callLightOcrTool(createLightOcrServer({ createEngine, recognizeDocument }), fixture.filePath);
      expect(result.isError).toMatchInlineSnapshot(`true`);
      expect(result.content).toMatchInlineSnapshot(`
        [
          {
            "text": "file_path must use one of these extensions: .pdf, .jpg, .jpeg, .png",
            "type": "text",
          },
        ]
      `);
      expect(createEngine).not.toHaveBeenCalled();
      expect(recognizeDocument).not.toHaveBeenCalled();
    } finally {
      fixture.cleanup();
    }
  });

  it.each([
    ["ENOENT", "file_path does not exist or cannot be accessed"],
    ["EACCES", "file_path is not readable"],
    ["EIO", "file_path could not be resolved"],
  ])("maps path resolution errors safely (%s)", async (code, expectedMessage) => {
    const fixture = createOcrFixture(".png");
    vi.spyOn(fsPromises, "realpath").mockRejectedValue(Object.assign(new Error("private filesystem diagnostic"), { code }));
    try {
      const result = await callLightOcrTool(createLightOcrServer({}), fixture.filePath);
      expect(result.content).toMatchInlineSnapshot();
    } finally {
      fixture.cleanup();
    }
  });

  it.each([
    ["ENOENT", "file_path does not exist or cannot be accessed"],
    ["EACCES", "file_path is not readable"],
    ["EIO", "file_path could not be inspected"],
  ])("maps input metadata errors safely (%s)", async (code, expectedMessage) => {
    const fixture = createOcrFixture(".png");
    vi.spyOn(fsPromises, "stat").mockRejectedValue(Object.assign(new Error("private filesystem diagnostic"), { code }));
    try {
      const result = await callLightOcrTool(createLightOcrServer({}), fixture.filePath);
      expect(result.content).toMatchInlineSnapshot();
    } finally {
      fixture.cleanup();
    }
  });

  it.each([
    ["EACCES", "file_path is not readable"],
    ["EIO", "file_path could not be inspected"],
  ])("maps PDF signature read errors safely (%s)", async (code, expectedMessage) => {
    const fixture = createOcrFixture(".pdf");
    vi.spyOn(fsPromises, "open").mockRejectedValue(Object.assign(new Error("private filesystem diagnostic"), { code }));
    try {
      const result = await callLightOcrTool(createLightOcrServer({}), fixture.filePath);
      expect(result.content).toMatchInlineSnapshot();
    } finally {
      fixture.cleanup();
    }
  });

  it("rejects a PDF with an invalid signature before OCR starts", async () => {
    const recognizeDocument = vi.fn();
    const fixture = createOcrFixture(".pdf", "not a PDF");
    try {
      const result = await callLightOcrTool(createLightOcrServer({ recognizeDocument }), fixture.filePath);
      expect(result.isError).toMatchInlineSnapshot(`true`);
      expect(result.content).toMatchInlineSnapshot(`
        [
          {
            "text": "file_path is not a valid PDF; Light OCR was not called",
            "type": "text",
          },
        ]
      `);
      expect(recognizeDocument).not.toHaveBeenCalled();
    } finally {
      fixture.cleanup();
    }
  });

  it("hides unknown native OCR errors", async () => {
    const engine = {
      recognizeEncoded: vi.fn(async () => {
        throw new Error("private native diagnostic");
      }),
      close: vi.fn(async () => {}),
    };
    const fixture = createOcrFixture(".png");
    try {
      const result = await callLightOcrTool(createLightOcrServer({ createEngine: async () => engine }), fixture.filePath);
      expect(result.content).toMatchInlineSnapshot(`
        [
          {
            "text": "Light OCR conversion failed.",
            "type": "text",
          },
        ]
      `);
      expect(engine.close).toHaveBeenCalledOnce();
    } finally {
      fixture.cleanup();
    }
  });

  it("closes the image engine when recognition fails and hides native diagnostics", async () => {
    const engine = {
      recognizeEncoded: vi.fn(async () => {
        throw Object.assign(new Error("private native diagnostic"), { code: "inference_failed" });
      }),
      close: vi.fn(async () => {}),
    };
    const fixture = createOcrFixture(".png");
    try {
      const result = await callLightOcrTool(createLightOcrServer({ createEngine: async () => engine }), fixture.filePath);
      expect(result.isError).toMatchInlineSnapshot(`true`);
      expect(result.content).toMatchInlineSnapshot(`
        [
          {
            "text": "Light OCR could not recognize text in this input.",
            "type": "text",
          },
        ]
      `);
      expect(engine.close).toHaveBeenCalledOnce();
    } finally {
      fixture.cleanup();
    }
  });

  it("aborts a stalled image conversion at the request deadline", async () => {
    vi.useFakeTimers();
    let markRecognitionStarted;
    const recognitionStarted = new Promise((resolve) => {
      markRecognitionStarted = resolve;
    });
    const engine = {
      recognizeEncoded: vi.fn((_imageBytes, { signal }) => {
        markRecognitionStarted();
        return new Promise((resolve, reject) => {
          const abort = () => reject(Object.assign(new Error("private abort detail"), { code: "invalid_argument" }));
          if (signal.aborted) abort();
          else signal.addEventListener("abort", abort, { once: true });
        });
      }),
      close: vi.fn(async () => {}),
    };
    const fixture = createOcrFixture(".png");
    try {
      const pending = callLightOcrTool(createLightOcrServer({ createEngine: async () => engine }), fixture.filePath, {
        timeout: 6 * 60 * 1000,
      });
      await recognitionStarted;
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
      vi.useRealTimers();
      const result = await pending;
      expect(result.isError).toMatchInlineSnapshot(`true`);
      expect(result.content).toMatchInlineSnapshot(`
        [
          {
            "text": "Light OCR conversion timed out after five minutes.",
            "type": "text",
          },
        ]
      `);
    } finally {
      vi.useRealTimers();
      fixture.cleanup();
    }
  });

  it("rejects oversized image OCR output", async () => {
    const engine = {
      recognizeEncoded: vi.fn(async () => ({ lines: [{ text: "x".repeat(5 * 1024 * 1024 + 1) }] })),
      close: vi.fn(async () => {}),
    };
    const fixture = createOcrFixture(".png");
    try {
      const result = await callLightOcrTool(createLightOcrServer({ createEngine: async () => engine }), fixture.filePath);
      expect(result.isError).toMatchInlineSnapshot(`true`);
      expect(result.content).toMatchInlineSnapshot(`
        [
          {
            "text": "OCR output exceeds the 5242880-byte limit",
            "type": "text",
          },
        ]
      `);
    } finally {
      fixture.cleanup();
    }
  });

  it("returns a clear result when PDF pages contain no text", async () => {
    const recognizeDocument = vi.fn(async function* () {
      yield { index: 0, lines: [] };
    });
    const fixture = createOcrFixture(".pdf");
    try {
      const result = await callLightOcrTool(createLightOcrServer({ recognizeDocument }), fixture.filePath);
      expect(result.isError).toBeUndefined();
      expect(result.content).toMatchInlineSnapshot(`
        [
          {
            "text": "No text recognized.",
            "type": "text",
          },
        ]
      `);
    } finally {
      fixture.cleanup();
    }
  });

  it("closes PDF iteration when OCR output exceeds the response limit", async () => {
    let iteratorClosed = false;
    async function* pages() {
      try {
        yield { index: 0, lines: [{ text: "x".repeat(5 * 1024 * 1024 + 1) }] };
        yield { index: 1, lines: [{ text: "unreachable page" }] };
      } finally {
        iteratorClosed = true;
      }
    }
    const fixture = createOcrFixture(".pdf");
    try {
      const result = await callLightOcrTool(createLightOcrServer({ recognizeDocument: vi.fn(() => pages()) }), fixture.filePath);
      expect(result.isError).toMatchInlineSnapshot(`true`);
      expect(result.content).toMatchInlineSnapshot(`
        [
          {
            "text": "OCR output exceeds the 5242880-byte limit",
            "type": "text",
          },
        ]
      `);
      expect(iteratorClosed).toMatchInlineSnapshot(`true`);
    } finally {
      fixture.cleanup();
    }
  });
});

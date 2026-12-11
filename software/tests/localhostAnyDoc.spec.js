/** Verifies the localhost-service-gateway AnyDoc adapter over MCP transports. */
import { closeSync, ftruncateSync, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import fsPromises from "node:fs/promises";
import path from "path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import anydoc from "../scripts/advanced/llm/mcp/localhost-service-gateway/mcp-anydoc.cjs";

/** AnyDoc tool registration under test. */
const { registerAnyDocTool } = anydoc;

afterEach(() => vi.restoreAllMocks());

/** Creates a temporary document fixture outside the repository workspace.
 * @param {string} extension - File extension including its leading dot.
 * @param {string | Buffer} [contents] - Bytes written to the fixture.
 * @returns {{folder: string, filePath: string, cleanup: () => void}} Fixture path and cleanup action.
 */
function createDocumentFixture(
  extension,
  contents = extension === ".pdf" ? "%PDF-1.7\nSynthetic PDF fixture\n" : "Synthetic document fixture",
) {
  const folder = mkdtempSync(path.join(tmpdir(), "localhost-anydoc-"));
  const filePath = path.join(folder, `fixture${extension}`);
  writeFileSync(filePath, contents);
  return {
    folder,
    filePath: realpathSync(filePath),
    cleanup: () => rmSync(folder, { recursive: true }),
  };
}

/** Creates an in-memory MCP server with an injected AnyDoc converter.
 * @param {Function} convertDocument - Converter replacement used by the adapter test.
 * @returns {McpServer} Configured AnyDoc server.
 */
function createAnyDocServer(convertDocument) {
  const server = new McpServer({ name: "anydoc-test", version: "1.0.0" });
  registerAnyDocTool(server, convertDocument);
  return server;
}

/** Calls anydoc_convert over paired in-memory MCP transports.
 * @param {McpServer} server - AnyDoc test server.
 * @param {string} filePath - Tool input path.
 * @returns {Promise<import("@modelcontextprotocol/sdk/types.js").CallToolResult>} MCP result.
 */
async function callAnyDocTool(server, filePath) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "anydoc-test-client", version: "1.0.0" });
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    return await client.callTool({ name: "anydoc_convert", arguments: { file_path: filePath } });
  } finally {
    try {
      await client.close();
    } finally {
      await server.close();
    }
  }
}

describe("localhost-service-gateway AnyDoc action", () => {
  it.each([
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
  ])("routes supported %s files to local AnyDoc", async (extension) => {
    const convertDocument = vi.fn(async () => "# converted\n");
    const fixture = createDocumentFixture(extension);
    try {
      const result = await callAnyDocTool(createAnyDocServer(convertDocument), fixture.filePath);
      expect(result.isError).toBeUndefined();
      expect(result.content).toMatchInlineSnapshot(`
        [
          {
            "text": "# converted
        ",
            "type": "text",
          },
        ]
      `);
      expect(convertDocument).toHaveBeenCalledWith(fixture.filePath);
    } finally {
      fixture.cleanup();
    }
  });

  it("rejects unsupported extensions before conversion", async () => {
    const convertDocument = vi.fn(async () => "should not run");
    const fixture = createDocumentFixture(".msg");
    try {
      const result = await callAnyDocTool(createAnyDocServer(convertDocument), fixture.filePath);
      expect(result.isError).toMatchInlineSnapshot(`true`);
      expect(result.content).toEqual([
        {
          type: "text",
          text: "file_path must use one of these extensions: .pdf, .doc, .docx, .docm, .ppt, .pps, .pot, .pptx, .pptm, .ppsx, .ppsm, .xls, .xlsx, .xlsm, .xlsb, .odt, .ods, .odp, .rtf, .epub, .csv",
        },
      ]);
      expect(convertDocument).not.toHaveBeenCalled();
    } finally {
      fixture.cleanup();
    }
  });

  it("rejects whitespace and missing paths before conversion", async () => {
    const convertDocument = vi.fn(async () => "should not run");
    const folder = mkdtempSync(path.join(tmpdir(), "localhost-anydoc-missing-"));
    try {
      const server = createAnyDocServer(convertDocument);
      const whitespace = await callAnyDocTool(server, " ");
      const missing = await callAnyDocTool(createAnyDocServer(convertDocument), path.join(folder, "missing.csv"));
      expect(whitespace.content).toMatchInlineSnapshot(`
        [
          {
            "text": "file_path must be a non-empty path",
            "type": "text",
          },
        ]
      `);
      expect(missing.content).toMatchInlineSnapshot(`
        [
          {
            "text": "file_path does not exist or cannot be accessed",
            "type": "text",
          },
        ]
      `);
      expect(convertDocument).not.toHaveBeenCalled();
    } finally {
      rmSync(folder, { recursive: true });
    }
  });

  it("rejects folders and inputs larger than 150 MiB", async () => {
    const convertDocument = vi.fn(async () => "should not run");
    const folder = mkdtempSync(path.join(tmpdir(), "localhost-anydoc-folder-"));
    const folderPath = path.join(folder, "directory.csv");
    mkdirSync(folderPath);
    const fixture = createDocumentFixture(".csv");
    try {
      const directoryResult = await callAnyDocTool(createAnyDocServer(convertDocument), folderPath);
      const descriptor = openSync(fixture.filePath, "r+");
      try {
        ftruncateSync(descriptor, 150 * 1024 * 1024 + 1);
      } finally {
        closeSync(descriptor);
      }
      const oversizedResult = await callAnyDocTool(createAnyDocServer(convertDocument), fixture.filePath);
      expect(directoryResult.content).toMatchInlineSnapshot(`
        [
          {
            "text": "file_path must identify a regular file",
            "type": "text",
          },
        ]
      `);
      expect(oversizedResult.content).toMatchInlineSnapshot(`
        [
          {
            "text": "file exceeds the 157286400-byte limit",
            "type": "text",
          },
        ]
      `);
      expect(convertDocument).not.toHaveBeenCalled();
    } finally {
      fixture.cleanup();
      rmSync(folder, { recursive: true });
    }
  });

  it.each([
    ["ENOENT", "file_path does not exist or cannot be accessed"],
    ["EACCES", "file_path is not readable"],
    ["EIO", "file_path could not be inspected"],
  ])("maps file metadata errors safely (%s)", async (code, expectedMessage) => {
    const convertDocument = vi.fn(async () => "should not run");
    const fixture = createDocumentFixture(".csv");
    vi.spyOn(fsPromises, "stat").mockRejectedValue(Object.assign(new Error("private filesystem diagnostic"), { code }));
    try {
      const result = await callAnyDocTool(createAnyDocServer(convertDocument), fixture.filePath);
      expect(result.content).toMatchInlineSnapshot();
      expect(convertDocument).not.toHaveBeenCalled();
    } finally {
      fixture.cleanup();
    }
  });

  it("rejects a PDF with an invalid signature before conversion", async () => {
    const convertDocument = vi.fn(async () => "should not run");
    const fixture = createDocumentFixture(".pdf", "not a PDF");
    try {
      const result = await callAnyDocTool(createAnyDocServer(convertDocument), fixture.filePath);
      expect(result.isError).toMatchInlineSnapshot(`true`);
      expect(result.content).toMatchInlineSnapshot(`
        [
          {
            "text": "file_path is not a valid PDF; AnyDoc was not called",
            "type": "text",
          },
        ]
      `);
      expect(convertDocument).not.toHaveBeenCalled();
    } finally {
      fixture.cleanup();
    }
  });

  it.each([
    ["EACCES", "file_path is not readable"],
    ["EIO", "file_path could not be inspected"],
  ])("maps PDF read errors safely (%s)", async (code, expectedMessage) => {
    const convertDocument = vi.fn(async () => "should not run");
    const fixture = createDocumentFixture(".pdf");
    vi.spyOn(fsPromises, "open").mockRejectedValue(Object.assign(new Error("private filesystem diagnostic"), { code }));
    try {
      const result = await callAnyDocTool(createAnyDocServer(convertDocument), fixture.filePath);
      expect(result.content).toMatchInlineSnapshot();
      expect(convertDocument).not.toHaveBeenCalled();
    } finally {
      fixture.cleanup();
    }
  });

  it("maps scanned-PDF errors without exposing parser details", async () => {
    const convertDocument = vi.fn(async () => {
      throw Object.assign(new Error("private parser diagnostic"), { code: "needsOcr" });
    });
    const fixture = createDocumentFixture(".pdf");
    try {
      const result = await callAnyDocTool(createAnyDocServer(convertDocument), fixture.filePath);
      expect(result.isError).toMatchInlineSnapshot(`true`);
      expect(result.content).toEqual([
        {
          type: "text",
          text: "This PDF needs OCR; local AnyDoc conversion does not process scanned pages.",
        },
      ]);
    } finally {
      fixture.cleanup();
    }
  });

  it("hides unknown AnyDoc diagnostics from the client", async () => {
    const convertDocument = vi.fn(async () => {
      throw Object.assign(new Error("private parser diagnostic"), { code: "unknown" });
    });
    const fixture = createDocumentFixture(".csv");
    try {
      const result = await callAnyDocTool(createAnyDocServer(convertDocument), fixture.filePath);
      expect(result.isError).toMatchInlineSnapshot(`true`);
      expect(result.content).toMatchInlineSnapshot(`
        [
          {
            "text": "AnyDoc conversion failed.",
            "type": "text",
          },
        ]
      `);
    } finally {
      fixture.cleanup();
    }
  });

  it("rejects Markdown output above the gateway limit", async () => {
    const convertDocument = vi.fn(async () => "x".repeat(5 * 1024 * 1024 + 1));
    const fixture = createDocumentFixture(".csv");
    try {
      const result = await callAnyDocTool(createAnyDocServer(convertDocument), fixture.filePath);
      expect(result.isError).toMatchInlineSnapshot(`true`);
      expect(result.content).toMatchInlineSnapshot(`
        [
          {
            "text": "Markdown output exceeds the 5242880-byte limit",
            "type": "text",
          },
        ]
      `);
    } finally {
      fixture.cleanup();
    }
  });
});

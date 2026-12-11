/** Verifies the localhost-service-gateway MCP action over stdio and in-memory transports. */
import { EventEmitter } from "events";
import { spawnSync } from "child_process";
import { closeSync, ftruncateSync, mkdtempSync, openSync, realpathSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { PassThrough } from "stream";
import gateway from "../scripts/advanced/llm/mcp/localhost-service-gateway/server.cjs";
import markitdown from "../scripts/advanced/llm/mcp/localhost-service-gateway/mcp-markitdown.cjs";
import commonUtils from "../scripts/advanced/llm/mcp/localhost-service-gateway/mcp-common-utils.cjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import path from "path";

/** Repository root used as the server's working folder for relative input paths. */
const ROOT = path.resolve(".");
/** Entrypoint installed by the LLM preset. */
const SERVER = path.join(ROOT, "software/scripts/advanced/llm/mcp/localhost-service-gateway/server.cjs");
/** Gateway factory owned by the stdio process entrypoint. */
const { createGatewayServer } = gateway;
/** MarkItDown tool registration exported by its isolated adapter. */
const { registerMarkItDownTool } = markitdown;
/** Parser metadata shared by validation and the tool description. */
const { getMarkItDownFormats } = commonUtils;

/** Active stdio client closed after each protocol test. */
let client;

/** Creates a child-process double for testing the MarkItDown process adapter.
 * @param {{output?: string | Buffer, stderr?: string, exitCode?: number, error?: Error}} [options] - Fake process result.
 * @returns {{child: EventEmitter, spawnProcess: import("vitest").Mock}} Child and injectable launcher.
 */
function makeFakeChild({ output = "", stderr = "", exitCode = 0, error } = {}) {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = vi.fn();
  const spawnProcess = vi.fn(() => {
    queueMicrotask(() => {
      if (error) {
        child.emit("error", error);
        setImmediate(() => child.emit("close", exitCode));
        return;
      }
      child.stdout.end(output);
      child.stderr.end(stderr);
      setImmediate(() => child.emit("close", exitCode));
    });
    return child;
  });
  return { child, spawnProcess };
}

/** Creates a temporary document fixture outside the repository workspace.
 * @param {string} extension - File extension including its leading dot.
 * @param {string | Buffer} [contents] - Bytes written to the fixture.
 * @returns {{folder: string, filePath: string, cleanup: () => void}} Fixture path and cleanup action.
 */
function createDocumentFixture(
  extension,
  contents = extension === ".pdf" ? "%PDF-1.7\nSynthetic PDF fixture\n" : "Synthetic document fixture",
) {
  const folder = mkdtempSync(path.join(tmpdir(), "localhost-service-gateway-"));
  const filePath = path.join(folder, `fixture${extension}`);
  writeFileSync(filePath, contents);
  return {
    folder,
    filePath: realpathSync(filePath),
    cleanup: () => rmSync(folder, { recursive: true }),
  };
}

/** Creates an in-memory MCP server with an injected MarkItDown process launcher.
 * @param {typeof import("node:child_process").spawn} spawnProcess - Fake MarkItDown launcher.
 * @returns {McpServer} Configured MCP server.
 */
function createTestGateway(spawnProcess) {
  const server = new McpServer({ name: "gateway-test", version: "1.0.0" });
  registerMarkItDownTool(server, spawnProcess);
  return server;
}

/** Calls one gateway action over paired in-memory MCP transports.
 * @param {McpServer} gatewayServer - Configured gateway.
 * @param {string} filePath - Tool input path.
 * @returns {Promise<import("@modelcontextprotocol/sdk/types.js").CallToolResult>} MCP tool result.
 */
async function callInMemoryTool(gatewayServer, filePath) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const testClient = new Client({
    name: "gateway-in-memory-test",
    version: "1.0.0",
  });
  try {
    await gatewayServer.connect(serverTransport);
    await testClient.connect(clientTransport);
    return await testClient.callTool({
      name: "markitdown_convert",
      arguments: { file_path: filePath },
    });
  } finally {
    try {
      await testClient.close();
    } finally {
      await gatewayServer.close();
    }
  }
}

/** Connects to the local gateway through a real child-process stdio transport.
 * @returns {Promise<Client>} Connected MCP client.
 */
async function connectGateway() {
  client = new Client({ name: "gateway-test", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER],
    cwd: ROOT,
  });
  await client.connect(transport);
  return client;
}

afterEach(async () => {
  if (client) await client.close();
  client = undefined;
});

describe("localhost-service-gateway MCP action", () => {
  it("creates its MCP server before a client connects", () => {
    expect(createGatewayServer().isConnected()).toMatchInlineSnapshot(`false`);
  });

  it("registers tools without loading native converter packages at startup", () => {
    const source = `
const Module = require("module");
const originalLoad = Module._load;
const blockedPackages = new Set(["@firecrawl/anydoc", "@arcships/light-ocr"]);
Module._load = function (request, parent, isMain) {
  if (blockedPackages.has(request)) throw new Error("native converter package loaded too early");
  return originalLoad.call(this, request, parent, isMain);
};
const { createGatewayServer } = require(${JSON.stringify(SERVER)});
createGatewayServer();
`;
    const result = spawnSync(process.execPath, ["-e", source], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 5000,
    });
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`""`);
    expect(result.stderr).toMatchInlineSnapshot(`""`);
  });

  it("lists supported extensions and parser packages from the shared registry", () => {
    expect(getMarkItDownFormats()).toMatchInlineSnapshot(`
      [
        {
          "extension": ".pdf",
          "label": "PDF",
          "parserPackages": [
            "pdfminer.six",
            "pdfplumber",
          ],
          "signature": "%PDF-",
        },
        {
          "extension": ".docx",
          "label": "DOCX",
          "parserPackages": [
            "mammoth",
            "lxml",
          ],
        },
        {
          "extension": ".pptx",
          "label": "PPTX",
          "parserPackages": [
            "python-pptx",
          ],
        },
        {
          "extension": ".xlsx",
          "label": "XLSX",
          "parserPackages": [
            "pandas",
            "openpyxl",
          ],
        },
        {
          "extension": ".xls",
          "label": "XLS",
          "parserPackages": [
            "pandas",
            "xlrd",
          ],
        },
        {
          "extension": ".msg",
          "label": "Outlook MSG",
          "parserPackages": [
            "olefile",
          ],
        },
        {
          "extension": ".epub",
          "label": "EPUB",
          "parserPackages": [
            "MarkItDown core",
          ],
        },
        {
          "extension": ".csv",
          "label": "CSV",
          "parserPackages": [
            "MarkItDown core",
          ],
        },
        {
          "extension": ".rtf",
          "label": "RTF",
          "parserPackages": [
            "markitdown-sample-plugin==0.1.0a1",
            "striprtf==0.0.35",
          ],
        },
      ]
    `);
  });

  it.each([".pdf", ".docx", ".pptx", ".xlsx", ".xls", ".msg", ".epub", ".csv"])("routes %s input to MarkItDown", async (extension) => {
    const { spawnProcess } = makeFakeChild({ output: "# converted\n" });
    const fixture = createDocumentFixture(extension);
    try {
      const result = await callInMemoryTool(createTestGateway(spawnProcess), fixture.filePath);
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
      expect(spawnProcess).toHaveBeenCalledWith("uvx", ["--python", "3.12", "--from", "markitdown[all]", "markitdown", fixture.filePath], {
        cwd: ROOT,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } finally {
      fixture.cleanup();
    }
  });

  it("loads the RTF plugin only for RTF conversions", async () => {
    const { spawnProcess } = makeFakeChild({ output: "# converted\n" });
    const fixture = createDocumentFixture(".rtf");
    try {
      const result = await callInMemoryTool(createTestGateway(spawnProcess), fixture.filePath);
      expect(result.isError).toBeUndefined();
      expect(spawnProcess).toHaveBeenCalledWith(
        "uvx",
        [
          "--python",
          "3.12",
          "--with",
          "markitdown-sample-plugin==0.1.0a1",
          "--with",
          "striprtf==0.0.35",
          "--from",
          "markitdown[all]",
          "markitdown",
          "--use-plugins",
          fixture.filePath,
        ],
        {
          cwd: ROOT,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
    } finally {
      fixture.cleanup();
    }
  });

  it("rejects unsupported extensions before starting MarkItDown", async () => {
    const { spawnProcess } = makeFakeChild({ output: "should not run" });
    const result = await callInMemoryTool(createTestGateway(spawnProcess), path.join(ROOT, "package.json"));
    expect(result.isError).toMatchInlineSnapshot(`true`);
    expect(result.content).toEqual([
      {
        type: "text",
        text: "file_path must use one of these extensions: .pdf, .docx, .pptx, .xlsx, .xls, .msg, .epub, .csv, .rtf",
      },
    ]);
    expect(spawnProcess).not.toHaveBeenCalled();
  });

  it("rejects a PDF with an invalid signature before starting MarkItDown", async () => {
    const { spawnProcess } = makeFakeChild({ output: "should not run" });
    const fixture = createDocumentFixture(".pdf", "not a PDF");
    try {
      const result = await callInMemoryTool(createTestGateway(spawnProcess), fixture.filePath);
      expect(result.isError).toMatchInlineSnapshot(`true`);
      expect(result.content).toEqual([
        {
          type: "text",
          text: "file_path is not a valid PDF; MarkItDown was not called",
        },
      ]);
      expect(spawnProcess).not.toHaveBeenCalled();
    } finally {
      fixture.cleanup();
    }
  });

  it("rejects a missing document with a clear error", async () => {
    const { spawnProcess } = makeFakeChild({ output: "should not run" });
    const missingPath = path.join(tmpdir(), `missing-${process.pid}-document.pdf`);
    const result = await callInMemoryTool(createTestGateway(spawnProcess), missingPath);
    expect(result.isError).toMatchInlineSnapshot(`true`);
    expect(result.content).toMatchInlineSnapshot(`
      [
        {
          "text": "file_path does not exist or cannot be accessed",
          "type": "text",
        },
      ]
    `);
    expect(spawnProcess).not.toHaveBeenCalled();
  });

  it("rejects input larger than 150 MiB", async () => {
    const { spawnProcess } = makeFakeChild({ output: "should not run" });
    const fixture = createDocumentFixture(".pdf");
    try {
      const descriptor = openSync(fixture.filePath, "r+");
      try {
        ftruncateSync(descriptor, 150 * 1024 * 1024 + 1);
      } finally {
        closeSync(descriptor);
      }
      const result = await callInMemoryTool(createTestGateway(spawnProcess), fixture.filePath);
      expect(result.isError).toMatchInlineSnapshot(`true`);
      expect(result.content).toMatchInlineSnapshot(`
        [
          {
            "text": "file exceeds the 157286400-byte limit",
            "type": "text",
          },
        ]
      `);
      expect(spawnProcess).not.toHaveBeenCalled();
    } finally {
      fixture.cleanup();
    }
  });

  it("reports failed launches, nonzero exits, and output overflow safely", async () => {
    const missingLauncher = makeFakeChild({
      error: Object.assign(new Error("missing"), { code: "ENOENT" }),
    });
    const missingFixture = createDocumentFixture(".docx");
    try {
      const missingResult = await callInMemoryTool(createTestGateway(missingLauncher.spawnProcess), missingFixture.filePath);
      expect(missingResult.isError).toMatchInlineSnapshot(`true`);
      expect(missingResult.content).toMatchInlineSnapshot(`
        [
          {
            "text": "uvx is not installed or is not on PATH",
            "type": "text",
          },
        ]
      `);
    } finally {
      missingFixture.cleanup();
    }

    const failedConversion = makeFakeChild({
      stderr: "private diagnostic",
      exitCode: 2,
    });
    const failedFixture = createDocumentFixture(".docx");
    try {
      const failedResult = await callInMemoryTool(createTestGateway(failedConversion.spawnProcess), failedFixture.filePath);
      expect(failedResult.isError).toMatchInlineSnapshot(`true`);
      expect(failedResult.content).toEqual([
        {
          type: "text",
          text: "MarkItDown exited with status 2; check the document format and local uvx setup",
        },
      ]);
    } finally {
      failedFixture.cleanup();
    }

    const oversizedOutput = makeFakeChild({
      output: Buffer.alloc(5 * 1024 * 1024 + 1),
    });
    const oversizedFixture = createDocumentFixture(".docx");
    try {
      const outputResult = await callInMemoryTool(createTestGateway(oversizedOutput.spawnProcess), oversizedFixture.filePath);
      expect(outputResult.isError).toMatchInlineSnapshot(`true`);
      expect(outputResult.content).toEqual([
        {
          type: "text",
          text: "Markdown output exceeds the 5242880-byte limit",
        },
      ]);
    } finally {
      oversizedFixture.cleanup();
    }
  });

  it("advertises AnyDoc conversion and local OCR as separate tools", async () => {
    const { tools } = await connectGateway().then((connected) => connected.listTools());
    const anydocAction = tools.find(({ name }) => name === "anydoc_convert");
    const ocrAction = tools.find(({ name }) => name === "light_ocr_convert");
    expect(tools.map(({ name }) => name)).toMatchInlineSnapshot(`
      [
        "anydoc_convert",
        "light_ocr_convert",
      ]
    `);
    expect(anydocAction.title).toMatchInlineSnapshot(`"Convert a local document with AnyDoc"`);
    expect(anydocAction.description).toContain("Firecrawl AnyDoc");
    expect(anydocAction.description).toContain("without OCR or hosted-conversion options");
    expect(anydocAction.description).toContain(".doc, .docx, .docm");
    expect(anydocAction.inputSchema.properties.file_path.description).toContain(".rtf");
    expect(ocrAction.title).toMatchInlineSnapshot(`"Read text with local Light OCR"`);
    expect(ocrAction.description).toContain("local OCR");
    expect(ocrAction.description).toContain(".pdf, .jpg, .jpeg, .png");
  });

  it("starts the server over stdio and rejects unsupported extensions", async () => {
    const result = await (
      await connectGateway()
    ).callTool({
      name: "anydoc_convert",
      arguments: { file_path: path.join(ROOT, "package.json") },
    });
    expect(result.isError).toMatchInlineSnapshot(`true`);
    expect(result.content).toMatchObject([
      {
        type: "text",
        text: "file_path must use one of these extensions: .pdf, .doc, .docx, .docm, .ppt, .pps, .pot, .pptx, .pptm, .ppsx, .ppsm, .xls, .xlsx, .xlsm, .xlsb, .odt, .ods, .odp, .rtf, .epub, .csv",
      },
    ]);
  });
});

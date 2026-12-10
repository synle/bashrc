/** Verifies the localhost-service-gateway MCP tool over its real stdio transport. */
import { EventEmitter } from "events";
import { closeSync, ftruncateSync, mkdtempSync, openSync, realpathSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { PassThrough } from "stream";
import gateway from "../scripts/advanced/llm/mcp/localhost-service-gateway/server.cjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import path from "path";

/** Repository root used as the server's working folder for relative input paths. */
const ROOT = path.resolve(".");
/** Entrypoint installed by the LLM preset. */
const SERVER = path.join(ROOT, "software/scripts/advanced/llm/mcp/localhost-service-gateway/server.cjs");
const { convertWithMarkItDown, createGatewayServer, resolveDocument } = gateway;

/** Active MCP client closed after each protocol test. */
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

/** Creates a temporary PDF fixture outside the repository workspace.
 * @param {string | Buffer} [contents="%PDF-1.7"] - Bytes written to the fixture.
 * @returns {{folder: string, filePath: string, cleanup: () => void}} Fixture path and cleanup action.
 */
function createPdfFixture(contents = "%PDF-1.7\nSynthetic PDF fixture\n") {
  const folder = mkdtempSync(path.join(tmpdir(), "localhost-service-gateway-"));
  const filePath = path.join(folder, "fixture.pdf");
  writeFileSync(filePath, contents);
  return { folder, filePath: realpathSync(filePath), cleanup: () => rmSync(folder, { recursive: true }) };
}

/** Calls one gateway action over in-memory MCP transports.
 * @param {import("@modelcontextprotocol/sdk/server/mcp.js").McpServer} gatewayServer - Configured gateway.
 * @param {string} filePath - Tool input path.
 * @returns {Promise<import("@modelcontextprotocol/sdk/types.js").CallToolResult>} MCP tool result.
 */
async function callInMemoryTool(gatewayServer, filePath) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const testClient = new Client({ name: "gateway-in-memory-test", version: "1.0.0" });
  try {
    await gatewayServer.connect(serverTransport);
    await testClient.connect(clientTransport);
    return await testClient.callTool({ name: "markitdown_convert", arguments: { file_path: filePath } });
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
  const transport = new StdioClientTransport({ command: process.execPath, args: [SERVER], cwd: ROOT });
  await client.connect(transport);
  return client;
}

afterEach(async () => {
  if (client) await client.close();
  client = undefined;
});

describe("localhost-service-gateway MCP tool", () => {
  it("constructs its MCP server before a client connects", () => {
    expect(createGatewayServer().isConnected()).toBe(false);
  });

  it("accepts a valid PDF outside the project workspace", async () => {
    const fixture = createPdfFixture();
    try {
      expect(await resolveDocument(fixture.filePath)).toBe(fixture.filePath);
    } finally {
      fixture.cleanup();
    }
  });

  it("rejects empty, missing, non-PDF, and invalid-PDF paths", async () => {
    await expect(resolveDocument(null)).rejects.toThrow("file_path must be a non-empty path");
    await expect(resolveDocument("document\0.pdf")).rejects.toThrow("file_path must be a non-empty path");
    await expect(resolveDocument("")).rejects.toThrow("file_path must be a non-empty path");
    await expect(resolveDocument("missing-document.pdf")).rejects.toThrow("file_path does not exist or cannot be accessed");
    await expect(resolveDocument(path.join(ROOT, "package.json"))).rejects.toThrow("file_path must use the .pdf extension");

    const fixture = createPdfFixture("not a PDF");
    try {
      await expect(resolveDocument(fixture.filePath)).rejects.toThrow("file_path is not a PDF; MarkItDown was not called");
    } finally {
      fixture.cleanup();
    }
  });

  it("maps unreadable and unknown path resolution failures safely", async () => {
    const deniedFileSystem = {
      realpath: vi.fn().mockRejectedValueOnce(Object.assign(new Error("denied"), { code: "EACCES" })),
      stat: vi.fn(),
    };
    await expect(resolveDocument("report.pdf", deniedFileSystem)).rejects.toThrow("file_path is not readable");

    const unknownFileSystem = {
      realpath: vi.fn().mockRejectedValueOnce(Object.assign(new Error("failed"), { code: "EIO" })),
      stat: vi.fn(),
    };
    await expect(resolveDocument("report.pdf", unknownFileSystem)).rejects.toThrow("file_path could not be resolved");
  });

  it("rejects PDFs larger than 150 MiB", async () => {
    const fixture = createPdfFixture();
    try {
      const descriptor = openSync(fixture.filePath, "r+");
      try {
        ftruncateSync(descriptor, 150 * 1024 * 1024 + 1);
      } finally {
        closeSync(descriptor);
      }
      await expect(resolveDocument(fixture.filePath)).rejects.toThrow("file exceeds the 157286400-byte limit");
    } finally {
      fixture.cleanup();
    }
  });

  it("returns Markdown emitted by the uvx MarkItDown command", async () => {
    const { spawnProcess } = makeFakeChild({ output: "# converted\n" });
    const filePath = "/outside-workspace/input.pdf";
    expect(await convertWithMarkItDown(filePath, ROOT, spawnProcess)).toBe("# converted\n");
    expect(spawnProcess).toHaveBeenCalledWith("uvx", ["--python", "3.12", "--from", "markitdown[all]", "markitdown", filePath], {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
    });
  });

  it("reports failed launches and nonzero converter exits without exposing stderr", async () => {
    const missingLauncher = makeFakeChild({ error: Object.assign(new Error("missing"), { code: "ENOENT" }) });
    await expect(convertWithMarkItDown("/workspace/input.pdf", "/workspace", missingLauncher.spawnProcess)).rejects.toThrow(
      "uvx is not installed or is not on PATH",
    );
    const deniedLauncher = makeFakeChild({ error: Object.assign(new Error("denied"), { code: "EACCES" }) });
    await expect(convertWithMarkItDown("/workspace/input.pdf", "/workspace", deniedLauncher.spawnProcess)).rejects.toThrow(
      "could not start MarkItDown",
    );
    const failedConversion = makeFakeChild({ stderr: "private diagnostic", exitCode: 2 });
    await expect(convertWithMarkItDown("/workspace/input.pdf", "/workspace", failedConversion.spawnProcess)).rejects.toThrow(
      "MarkItDown exited with status 2; check the document format and local uvx setup",
    );
  });

  it("stops collecting output after the Markdown response limit", async () => {
    const oversized = makeFakeChild({ output: Buffer.alloc(5 * 1024 * 1024 + 1) });
    await expect(convertWithMarkItDown("/workspace/input.pdf", "/workspace", oversized.spawnProcess)).rejects.toThrow(
      "Markdown output exceeds the 5242880-byte limit",
    );
    expect(oversized.child.kill).toHaveBeenCalledWith("SIGTERM");
  });

  it("converts an outside-workspace PDF through the MarkItDown MCP action", async () => {
    const { spawnProcess } = makeFakeChild({ output: "# in-memory conversion\n" });
    const gatewayServer = createGatewayServer(spawnProcess);
    const fixture = createPdfFixture();
    try {
      const result = await callInMemoryTool(gatewayServer, fixture.filePath);
      expect(result.isError).toBeUndefined();
      expect(result.content).toEqual([{ type: "text", text: "# in-memory conversion\n" }]);
      expect(spawnProcess).toHaveBeenCalledWith("uvx", ["--python", "3.12", "--from", "markitdown[all]", "markitdown", fixture.filePath], {
        cwd: ROOT,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } finally {
      fixture.cleanup();
    }
  });

  it("rejects non-PDF input before starting MarkItDown", async () => {
    const { spawnProcess } = makeFakeChild({ output: "should not run" });
    const gatewayServer = createGatewayServer(spawnProcess);
    const result = await callInMemoryTool(gatewayServer, path.join(ROOT, "package.json"));
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: "text", text: "file_path must use the .pdf extension; other formats are not allowed" }]);
    expect(spawnProcess).not.toHaveBeenCalled();
  });

  it("returns a safe fallback for non-Error converter failures", async () => {
    const nonErrorFailure = Object.freeze({ code: "synthetic" });
    const gatewayServer = createGatewayServer(() => {
      throw nonErrorFailure;
    });
    const fixture = createPdfFixture();
    try {
      const result = await callInMemoryTool(gatewayServer, fixture.filePath);
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([{ type: "text", text: "Unknown conversion error" }]);
    } finally {
      fixture.cleanup();
    }
  });

  it("advertises one clearly scoped MarkItDown conversion action", async () => {
    const { tools } = await connectGateway().then((connected) => connected.listTools());
    expect(tools).toMatchObject([
      {
        name: "markitdown_convert",
        title: "Convert a document to Markdown",
        description: expect.stringContaining("Paths are not restricted to the project workspace"),
        inputSchema: {
          properties: {
            file_path: { description: expect.stringContaining("server's working folder"), type: "string" },
          },
          required: ["file_path"],
        },
      },
    ]);
  });

  it("rejects non-PDF paths over the real stdio transport", async () => {
    const result = await (
      await connectGateway()
    ).callTool({
      name: "markitdown_convert",
      arguments: { file_path: path.join(ROOT, "package.json") },
    });
    expect(result.isError).toBe(true);
    expect(result.content).toMatchObject([{ type: "text", text: "file_path must use the .pdf extension; other formats are not allowed" }]);
  });
});

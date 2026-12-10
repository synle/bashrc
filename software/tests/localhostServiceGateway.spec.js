/** Verifies the localhost-service-gateway MCP tool over its real stdio transport. */
import { EventEmitter } from "events";
import { closeSync, ftruncateSync, mkdtempSync, openSync, rmSync } from "fs";
import { PassThrough } from "stream";
import gateway from "../scripts/advanced/llm/mcp/localhost-service-gateway/server.cjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import path from "path";

/** Repository root used as the server's allowed document workspace. */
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

  it("accepts a regular document file inside the current workspace", async () => {
    const filePath = "software/scripts/advanced/llm/mcp/localhost-service-gateway/package.json";
    expect(await resolveDocument(filePath)).toEqual({ filePath: path.join(ROOT, filePath), workspace: ROOT });
  });

  it("rejects empty, missing, outside-workspace, and directory paths", async () => {
    await expect(resolveDocument(null)).rejects.toThrow("file_path must be a non-empty path");
    await expect(resolveDocument("document\0.pdf")).rejects.toThrow("file_path must be a non-empty path");
    await expect(resolveDocument("")).rejects.toThrow("file_path must be a non-empty path");
    await expect(resolveDocument("missing-document.pdf")).rejects.toThrow("file_path does not exist or cannot be accessed");
    await expect(resolveDocument("..")).rejects.toThrow("file_path must resolve inside the current workspace");
    await expect(resolveDocument("software/scripts")).rejects.toThrow("file_path must identify a regular file");
  });

  it("maps unreadable and unknown path resolution failures safely", async () => {
    const deniedFileSystem = {
      realpath: vi
        .fn()
        .mockResolvedValueOnce(ROOT)
        .mockRejectedValueOnce(Object.assign(new Error("denied"), { code: "EACCES" })),
      stat: vi.fn(),
    };
    await expect(resolveDocument("report.pdf", deniedFileSystem)).rejects.toThrow("file_path is not readable");

    const unknownFileSystem = {
      realpath: vi
        .fn()
        .mockResolvedValueOnce(ROOT)
        .mockRejectedValueOnce(Object.assign(new Error("failed"), { code: "EIO" })),
      stat: vi.fn(),
    };
    await expect(resolveDocument("report.pdf", unknownFileSystem)).rejects.toThrow("file_path could not be resolved");
  });

  it("rejects documents larger than 50 MiB", async () => {
    const folder = mkdtempSync(path.join(ROOT, "software/tests/.mcp-gateway-"));
    try {
      const oversizedPath = path.join(folder, "large-document.bin");
      const descriptor = openSync(oversizedPath, "w");
      try {
        ftruncateSync(descriptor, 50 * 1024 * 1024 + 1);
      } finally {
        closeSync(descriptor);
      }
      await expect(resolveDocument(path.relative(ROOT, oversizedPath))).rejects.toThrow("file exceeds the 52428800-byte limit");
    } finally {
      rmSync(folder, { recursive: true });
    }
  });

  it("returns Markdown emitted by the uvx MarkItDown command", async () => {
    const { spawnProcess } = makeFakeChild({ output: "# converted\n" });
    const filePath = path.join(ROOT, "input.docx");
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

  it("returns converted Markdown through an MCP tool call", async () => {
    const { spawnProcess } = makeFakeChild({ output: "# in-memory conversion\n" });
    const gatewayServer = createGatewayServer(spawnProcess);
    const result = await callInMemoryTool(gatewayServer, "software/scripts/advanced/llm/mcp/localhost-service-gateway/package.json");
    expect(result.isError).toBeUndefined();
    expect(result.content).toEqual([{ type: "text", text: "# in-memory conversion\n" }]);
  });

  it("returns a safe fallback for non-Error converter failures", async () => {
    const nonErrorFailure = Object.freeze({ code: "synthetic" });
    const gatewayServer = createGatewayServer(() => {
      throw nonErrorFailure;
    });
    const result = await callInMemoryTool(gatewayServer, "software/scripts/advanced/llm/mcp/localhost-service-gateway/package.json");
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: "text", text: "Unknown conversion error" }]);
  });

  it("advertises one clearly scoped MarkItDown conversion action", async () => {
    const { tools } = await connectGateway().then((connected) => connected.listTools());
    expect(tools).toMatchObject([
      {
        name: "markitdown_convert",
        title: "Convert a document to Markdown",
        description: expect.stringContaining("returns Markdown as text"),
        inputSchema: {
          properties: {
            file_path: { description: expect.stringContaining("current workspace"), type: "string" },
          },
          required: ["file_path"],
        },
      },
    ]);
  });

  it("rejects paths outside the active workspace without running a converter", async () => {
    const result = await (
      await connectGateway()
    ).callTool({
      name: "markitdown_convert",
      arguments: { file_path: ".." },
    });
    expect(result.isError).toBe(true);
    expect(result.content).toMatchObject([{ type: "text", text: "file_path must resolve inside the current workspace" }]);
  });
});

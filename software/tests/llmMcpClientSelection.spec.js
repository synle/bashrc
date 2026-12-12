/** Client exclusions must not leak registry metadata or mutate native user configuration. */
import { beforeEach, describe, expect, it } from "vitest";
import { fetchResponses, fileSystem, getIndexFunction, loadScriptHelpers, mockFsExistence, setSandboxGlobal } from "./setup.js";

/** Registry path consumed by the real shared loader. */
const REGISTRY_PATH = "software/scripts/advanced/llm/_common/mcp-servers.jsonc";

beforeEach(() => {
  loadScriptHelpers("software/scripts/advanced/llm/llm-common.js");
  setSandboxGlobal("is_os_mac", false);
});

describe("MCP client selection", () => {
  it("preserves legacy deployment calls that omit client and format arguments", async () => {
    fetchResponses[REGISTRY_PATH] = JSON.stringify({
      mcpServers: { lens: { command: "server", excludeClients: ["pi"] } },
    });
    await getIndexFunction("deploySharedMcpServers")("/mock/mcp.json");
    expect(JSON.parse(fileSystem["/mock/mcp.json"])).toMatchInlineSnapshot(`
      {
        "mcpServers": {
          "sy-mcp-lens": {
            "command": "server",
          },
        },
      }
    `);
  });

  it("returns the unfiltered inventory when platform and client arguments are omitted", async () => {
    fetchResponses[REGISTRY_PATH] = JSON.stringify({
      mcpServers: { lens: { command: "server", argsOnMac: ["mac"], args: ["other"], excludeClients: ["pi"] } },
    });
    expect(await getIndexFunction("loadSharedMcpServers")()).toMatchInlineSnapshot(`
      {
        "lens": {
          "args": [
            "other",
          ],
          "command": "server",
        },
      }
    `);
  });

  it.each([
    ["pi", {}],
    ["claude", { lens: { command: "pi-lens-mcp", args: [] } }],
    ["copilot", { lens: { command: "pi-lens-mcp", args: [] } }],
    ["gemini", { lens: { command: "pi-lens-mcp", args: [] } }],
    ["opencode", { lens: { command: "pi-lens-mcp", args: [] } }],
    ["zed", { lens: { command: "pi-lens-mcp", args: [] } }],
    ["all", { lens: { command: "pi-lens-mcp", args: [] } }],
  ])("resolves eligible servers for %s without metadata", async (client, expected) => {
    fetchResponses[REGISTRY_PATH] = JSON.stringify({
      mcpServers: { lens: { command: "pi-lens-mcp", args: [], excludeClients: ["pi"] } },
    });
    expect(await getIndexFunction("loadSharedMcpServers")(false, client)).toEqual(expected);
  });

  it("returns the selected servers and complete cleanup inventory from one snapshot", async () => {
    fetchResponses[REGISTRY_PATH] = JSON.stringify({
      mcpServers: {
        visible: { command: "server" },
        hidden: { command: "private-server", excludeClients: ["zed"] },
      },
    });
    expect(await getIndexFunction("loadSharedMcpServerSnapshot")(false, "zed")).toEqual({
      servers: { visible: { command: "server" } },
      names: ["visible", "hidden"],
    });
  });

  it("combines platform arguments with an empty client exclusion list", async () => {
    fetchResponses[REGISTRY_PATH] = JSON.stringify({
      mcpServers: { lens: { command: "server", args: ["linux"], argsOnMac: ["mac"], excludeClients: [] } },
    });
    expect(await getIndexFunction("loadSharedMcpServers")(true, "pi")).toMatchInlineSnapshot(`
      {
        "lens": {
          "args": [
            "mac",
          ],
          "command": "server",
        },
      }
    `);
  });

  it.each([null, "pi", [""], ["typo"], [0], [null], {}])("rejects invalid exclusions %j before writing", async (excludeClients) => {
    fetchResponses[REGISTRY_PATH] = JSON.stringify({ mcpServers: { lens: { command: "server", excludeClients } } });
    fileSystem["/mock/mcp.json"] = '{"keep":true}';
    await expect(getIndexFunction("deploySharedMcpServers")("/mock/mcp.json", {}, "standard", "pi")).rejects.toThrow(
      "MCP excludeClients must be an array of supported client names",
    );
    expect(fileSystem["/mock/mcp.json"]).toMatchInlineSnapshot(`"{"keep":true}"`);
    expect(fileSystem["/mock/mcp.json.bak_original"]).toBeUndefined();
    expect(fileSystem["/mock/mcp.json.bak_latest"]).toBeUndefined();
  });

  it.each(["", "typo", null, 0])("rejects unknown client %j before writing", async (client) => {
    fetchResponses[REGISTRY_PATH] = '{"mcpServers":{}}';
    await expect(getIndexFunction("deploySharedMcpServers")("/mock/mcp.json", {}, "standard", client)).rejects.toThrow(
      "Unknown MCP deployment client",
    );
    expect(fileSystem["/mock/mcp.json"]).toBeUndefined();
  });

  it("removes bare and prefixed excluded entries and writes other eligible servers", async () => {
    fetchResponses[REGISTRY_PATH] = JSON.stringify({
      mcpServers: { lens: { command: "managed", excludeClients: ["pi"] }, other: { command: "server" } },
    });
    fileSystem["/mock/mcp.json"] = '{"mcpServers":{"lens":{"command":"old"},"sy-mcp-lens":{"command":"old"}}}';
    await getIndexFunction("deploySharedMcpServers")("/mock/mcp.json", {}, "standard", "pi");
    expect(JSON.parse(fileSystem["/mock/mcp.json"])).toMatchInlineSnapshot(`
      {
        "mcpServers": {
          "sy-mcp-other": {
            "command": "server",
          },
        },
      }
    `);
  });

  it("cleans excluded-only standard inventory without adding servers", async () => {
    fetchResponses[REGISTRY_PATH] = JSON.stringify({
      mcpServers: { "pi-lens": { command: "managed", excludeClients: ["pi"] } },
    });
    mockFsExistence["/mock/mcp.json"] = true;
    fileSystem["/mock/mcp.json"] = JSON.stringify({
      keep: true,
      mcpServers: {
        "pi-lens": { command: "old" },
        "sy-mcp-pi-lens": { command: "old" },
        "sy-mcp-": { command: "old" },
        "pi-lens-extra": { command: "personal" },
        captain: { command: "captain" },
      },
    });
    const original = fileSystem["/mock/mcp.json"];
    await getIndexFunction("deploySharedMcpServers")("/mock/mcp.json", {}, "standard", "pi");
    expect(JSON.parse(fileSystem["/mock/mcp.json"])).toEqual({
      keep: true,
      mcpServers: { "pi-lens-extra": { command: "personal" }, captain: { command: "captain" } },
    });
    expect(fileSystem["/mock/mcp.json.bak_original"]).toBe(original);
  });

  it("cleans excluded-only OpenCode inventory into native server config", async () => {
    fetchResponses[REGISTRY_PATH] = JSON.stringify({
      mcpServers: { "pi-lens": { command: "managed", excludeClients: ["pi"] } },
    });
    mockFsExistence["/mock/mcp.json"] = true;
    fileSystem["/mock/mcp.json"] = JSON.stringify({
      keep: true,
      mcp: {
        "pi-lens": { command: "old" },
        "sy-mcp-pi-lens": { command: "old" },
        "sy-mcp-": { command: "old" },
        "pi-lens-extra": { command: "personal" },
        captain: { command: "captain" },
      },
    });
    const original = fileSystem["/mock/mcp.json"];
    await getIndexFunction("deploySharedMcpServers")("/mock/mcp.json", {}, "opencode", "pi");
    const result = JSON.parse(fileSystem["/mock/mcp.json"]);
    expect(result.keep).toBe(true);
    expect(result.mcp.servers).toEqual({
      "pi-lens-extra": { type: "local", command: ["personal"], disabled: false },
      captain: { type: "local", command: ["captain"], disabled: false },
    });
    expect(fileSystem["/mock/mcp.json.bak_original"]).toBe(original);
  });

  it("rejects malformed entries before native deployment", async () => {
    fetchResponses[REGISTRY_PATH] = '{"mcpServers":{"missing":null,"text":"bad"}}';
    await expect(getIndexFunction("loadSharedMcpServers")(false, "pi")).rejects.toThrow("object value");
  });

  it("matches standard server names case-sensitively at exact boundaries", async () => {
    fetchResponses[REGISTRY_PATH] = JSON.stringify({ mcpServers: { playwright: { command: "managed", excludeClients: ["pi"] } } });
    fileSystem["/mock/mcp.json"] = JSON.stringify({
      mcpServers: {
        playwright: { command: "old" },
        "sy-mcp-playwright": { command: "old" },
        Playwright: { command: "custom" },
        "SY-MCP-playwright": { command: "custom" },
        "sy-MCP-playwright": { command: "custom" },
        "sy-playwright": { command: "custom" },
        "playwright-extra": { command: "custom" },
        "custom-sy-mcp-playwright": { command: "custom" },
      },
    });
    await getIndexFunction("deploySharedMcpServers")("/mock/mcp.json", {}, "standard", "pi");
    expect(JSON.parse(fileSystem["/mock/mcp.json"]).mcpServers).toEqual({
      Playwright: { command: "custom" },
      "SY-MCP-playwright": { command: "custom" },
      "sy-MCP-playwright": { command: "custom" },
      "sy-playwright": { command: "custom" },
      "playwright-extra": { command: "custom" },
      "custom-sy-mcp-playwright": { command: "custom" },
    });
  });

  it("matches OpenCode server names case-sensitively at exact boundaries", async () => {
    fetchResponses[REGISTRY_PATH] = JSON.stringify({ mcpServers: { playwright: { command: "managed", excludeClients: ["pi"] } } });
    fileSystem["/mock/mcp.json"] = JSON.stringify({
      mcp: {
        playwright: { command: "old" },
        "sy-mcp-playwright": { command: "old" },
        Playwright: { command: "custom" },
        "SY-MCP-playwright": { command: "custom" },
        "sy-MCP-playwright": { command: "custom" },
        "sy-playwright": { command: "custom" },
        "playwright-extra": { command: "custom" },
        "custom-sy-mcp-playwright": { command: "custom" },
      },
    });
    await getIndexFunction("deploySharedMcpServers")("/mock/mcp.json", {}, "opencode", "pi");
    expect(JSON.parse(fileSystem["/mock/mcp.json"]).mcp.servers).toEqual({
      Playwright: { type: "local", command: ["custom"], disabled: false },
      "SY-MCP-playwright": { type: "local", command: ["custom"], disabled: false },
      "sy-MCP-playwright": { type: "local", command: ["custom"], disabled: false },
      "sy-playwright": { type: "local", command: ["custom"], disabled: false },
      "playwright-extra": { type: "local", command: ["custom"], disabled: false },
      "custom-sy-mcp-playwright": { type: "local", command: ["custom"], disabled: false },
    });
  });

  it("writes lowercase managed standard names while preserving launcher casing", async () => {
    fetchResponses[REGISTRY_PATH] = JSON.stringify({
      mcpServers: { PLAYWrite: { command: "CaseSensitiveBinary", args: ["MixedCase"] } },
    });
    fileSystem["/mock/mcp.json"] = JSON.stringify({
      mcpServers: { PLAYWrite: { command: "old" }, playwrite: { command: "custom" }, captain: { command: "captain" } },
    });
    await getIndexFunction("deploySharedMcpServers")("/mock/mcp.json", {}, "standard");
    expect(JSON.parse(fileSystem["/mock/mcp.json"]).mcpServers).toEqual({
      playwrite: { command: "custom" },
      captain: { command: "captain" },
      "sy-mcp-playwrite": { command: "CaseSensitiveBinary", args: ["MixedCase"] },
    });
  });

  it("writes lowercase OpenCode names while preserving launcher casing", async () => {
    fetchResponses[REGISTRY_PATH] = JSON.stringify({
      mcpServers: { PLAYWrite: { command: "CaseSensitiveBinary", args: ["MixedCase"] } },
    });
    fileSystem["/mock/mcp.json"] = JSON.stringify({
      mcp: { PLAYWrite: { command: "old" }, playwrite: { command: "custom" }, captain: { command: "captain" } },
    });
    await getIndexFunction("deploySharedMcpServers")("/mock/mcp.json", {}, "opencode");
    expect(JSON.parse(fileSystem["/mock/mcp.json"]).mcp.servers).toEqual({
      playwrite: { type: "local", command: ["custom"], disabled: false },
      captain: { type: "local", command: ["captain"], disabled: false },
      "sy-mcp-playwrite": { type: "local", command: ["CaseSensitiveBinary", "MixedCase"], disabled: false },
    });
  });

  it("rejects names that collide after lowercasing without backups or writes", async () => {
    fetchResponses[REGISTRY_PATH] = JSON.stringify({
      mcpServers: { Browser: { command: "one" }, browser: { command: "two" } },
    });
    fileSystem["/mock/mcp.json"] = '{"mcpServers":{"captain":{"command":"captain"}}}';
    await expect(getIndexFunction("deploySharedMcpServers")("/mock/mcp.json")).rejects.toThrow(
      "MCP registry names must be unique after lowercasing",
    );
    expect(fileSystem["/mock/mcp.json"]).toMatchInlineSnapshot(`"{"mcpServers":{"captain":{"command":"captain"}}}"`);
    expect(fileSystem["/mock/mcp.json.bak_original"]).toBeUndefined();
  });
});

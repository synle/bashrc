/** Verifies shared MCP deployment through native setup destinations and owned-name reconciliation. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchResponses, fileSystem, getIndexConstant, getIndexFunction, mockFsExistence, setSandboxGlobal } from "./setup.js";

import { CLIENTS, REGISTRY, REQUESTED_SERVERS, SHIPPED_REGISTRY, loadClient } from "./llmMcpDeployment.helpers.js";

/** Original backup implementation, restored after safety-test spies. */
const ORIGINAL_BACKUP = getIndexFunction("backupConfigFile");

beforeEach(() => {
  setSandboxGlobal("backupConfigFile", ORIGINAL_BACKUP);
  setSandboxGlobal("is_os_mac", false);
  setSandboxGlobal("is_os_wsl", false);
  fetchResponses["software/scripts/advanced/llm/_common/mcp-servers.jsonc"] = JSON.stringify(REGISTRY);
});

describe.each(CLIENTS)("$cli native MCP deployment", ({ cli, target, key }) => {
  it("writes managed servers, preserves user-only entries, and remains stable on rerun", async () => {
    loadClient(cli);
    mockFsExistence[target] = true;
    fileSystem[target] = JSON.stringify({
      customSetting: "kept",
      [key]: {
        personal: { command: "personal-server" },
        captain: { command: "captain", args: ["start"] },
        browser: { command: "old-server" },
        "sy-mcp-browser": { command: "stale-server" },
        "sy-mcp-retired": { command: "retired-server" },
        "browser-extra": { command: "user-server" },
        "custom-sy-browser": { command: "user-server" },
      },
    });

    await getIndexFunction("doWork")();

    const result = JSON.parse(fileSystem[target]);
    expect(result.customSetting).toMatchInlineSnapshot(`"kept"`);
    expect(result[key]).toEqual(
      cli === "opencode"
        ? {
            personal: { type: "local", command: ["personal-server"], enabled: true },
            captain: { type: "local", command: ["captain", "start"], enabled: true },
            "browser-extra": { type: "local", command: ["user-server"], enabled: true },
            "custom-sy-browser": { type: "local", command: ["user-server"], enabled: true },
            "sy-mcp-browser": { type: "local", command: ["npx", "browser", "--headless"], environment: { MODE: "test" }, enabled: true },
            "sy-mcp-docs": { type: "remote", url: "https://example.com/mcp", enabled: true },
          }
        : {
            personal: { command: "personal-server" },
            captain: { command: "captain", args: ["start"] },
            "browser-extra": { command: "user-server" },
            "custom-sy-browser": { command: "user-server" },
            "sy-mcp-browser": { command: "npx", args: ["browser", "--headless"], env: { MODE: "test" } },
            "sy-mcp-docs": { type: "http", url: "https://example.com/mcp" },
          },
    );
    const first = fileSystem[target];
    await getIndexFunction("doWork")();
    expect(fileSystem[target]).toBe(first);
  });

  it.each([false, true])("deploys shipped servers and removes retired AnyDoc registration (macOS: %s)", async (isMac) => {
    loadClient(cli);
    setSandboxGlobal("is_os_mac", isMac);
    fetchResponses["software/scripts/advanced/llm/_common/mcp-servers.jsonc"] = SHIPPED_REGISTRY;
    mockFsExistence[target] = true;
    fileSystem[target] = JSON.stringify({
      customSetting: "kept",
      [key]: {
        personal: { command: "personal-server" },
        context7: { command: "old-server" },
        "pi-lens": { command: "old-lens" },
        "sy-mcp-pi-lens": { command: "old-lens" },
        "sy-mcp-anydoc": { command: "retired-anydoc" },
      },
    });

    await getIndexFunction("doWork")();

    const result = JSON.parse(fileSystem[target]);
    expect(result.customSetting).toMatchInlineSnapshot(`"kept"`);
    const servers = result[key];
    expect(Object.keys(servers).sort()).toEqual(
      cli === "pi"
        ? ["personal", "sy-mcp-codegraph", "sy-mcp-context7", "sy-mcp-localhost-service-gateway", "sy-mcp-playwright"]
        : ["personal", "sy-mcp-codegraph", "sy-mcp-context7", "sy-mcp-localhost-service-gateway", "sy-mcp-pi-lens", "sy-mcp-playwright"],
    );
    expect(servers["sy-mcp-pi-lens"]).toEqual(
      cli === "pi"
        ? undefined
        : cli === "opencode"
          ? { type: "local", command: ["pi-lens-mcp"], enabled: true }
          : { command: "pi-lens-mcp", args: [] },
    );
    expect(servers["sy-mcp-codegraph"]).toEqual(REQUESTED_SERVERS[key].codegraph);
    expect(servers.personal).toEqual(
      cli === "opencode" ? { type: "local", command: ["personal-server"], enabled: true } : { command: "personal-server" },
    );
    expect(servers["sy-mcp-context7"]).toEqual(REQUESTED_SERVERS[key].context7);
    expect(servers).not.toHaveProperty("sy-mcp-anydoc");
    expect(servers["sy-mcp-localhost-service-gateway"]).toEqual(REQUESTED_SERVERS[key]["localhost-service-gateway"]);
    const first = fileSystem[target];
    await getIndexFunction("doWork")();
    expect(fileSystem[target]).toBe(first);
  });

  it("rejects malformed native config before any setup writer replaces it", async () => {
    loadClient(cli);
    mockFsExistence[target] = true;
    fileSystem[target] = "{broken";
    await expect(getIndexFunction("doWork")()).rejects.toThrow();
    expect(fileSystem[target]).toMatchInlineSnapshot(`"{broken"`);
  });

  it("creates the native config on a first run", async () => {
    loadClient(cli);
    await getIndexFunction("doWork")();
    const result = JSON.parse(fileSystem[target]);
    expect(result[key]["sy-mcp-browser"]).toEqual(
      cli === "opencode"
        ? { type: "local", command: ["npx", "browser", "--headless"], environment: { MODE: "test" }, enabled: true }
        : { command: "npx", args: ["browser", "--headless"], env: { MODE: "test" } },
    );
  });

  it("preserves user servers when the registry is empty", async () => {
    loadClient(cli);
    fetchResponses["software/scripts/advanced/llm/_common/mcp-servers.jsonc"] = '{"mcpServers":{}}';
    mockFsExistence[target] = true;
    fileSystem[target] = JSON.stringify({ [key]: { personal: { command: "personal-server" } } });
    await getIndexFunction("doWork")();
    const servers = JSON.parse(fileSystem[target])[key];
    expect(servers).toEqual(
      cli === "opencode"
        ? { personal: { type: "local", command: ["personal-server"], enabled: true } }
        : { personal: { command: "personal-server" } },
    );
  });

  it("cleans retired prefixed servers even when the registry is empty", async () => {
    loadClient(cli);
    fetchResponses["software/scripts/advanced/llm/_common/mcp-servers.jsonc"] = '{"mcpServers":{}}';
    mockFsExistence[target] = true;
    fileSystem[target] = JSON.stringify({ [key]: { "sy-mcp-retired": { command: "old" }, captain: { command: "captain" } } });
    await getIndexFunction("doWork")();
    const servers = JSON.parse(fileSystem[target])[key];
    expect(servers).toEqual(
      cli === "opencode" ? { captain: { type: "local", command: ["captain"], enabled: true } } : { captain: { command: "captain" } },
    );
  });
});

describe("OpenCode v1 rollback", () => {
  it("leaves config untouched when only v2 is installed", async () => {
    loadClient("opencode");
    setSandboxGlobal("execBash", async () => "opencode v2.5.1");
    await getIndexFunction("doWork")();
    expect(fileSystem[CLIENTS.find(({ cli }) => cli === "opencode").target]).toBeUndefined();
  });

  it("backs up v2 settings and restores portable settings to the v1 schema", async () => {
    loadClient("opencode");
    const { target } = CLIENTS.find(({ cli }) => cli === "opencode");
    const original = JSON.stringify({
      providers: { custom: {} },
      agents: { custom: { model: "custom/model", system: "Keep me" } },
      permissions: [{ action: "shell", resource: "*", effect: "ask" }],
      plugins: [{ package: "v2-only" }],
      mcp: { servers: { personal: { type: "local", command: ["mine"], disabled: true } } },
    });
    fileSystem[target] = original;
    mockFsExistence[target] = true;
    const backup = vi.fn();
    setSandboxGlobal("backupConfigFile", backup);
    await getIndexFunction("doWork")();
    expect(backup).toHaveBeenCalledWith(target);
    const config = JSON.parse(fileSystem[target]);
    expect(config.provider).toHaveProperty("custom");
    expect(config.agent.custom.prompt).toBe("Keep me");
    expect(config.permission.bash["*"]).toBe("ask");
    expect(config.mcp.personal.enabled).toBe(false);
    expect(config).not.toHaveProperty("plugins");
    expect(config.mcp).not.toHaveProperty("servers");
    const first = fileSystem[target];
    await getIndexFunction("doWork")();
    expect(fileSystem[target]).toBe(first);
  });
});

describe("shared MCP write safety", () => {
  beforeEach(() => loadClient("pi"));

  it.each(["ENOENT", "EACCES"])("handles file read failure %s without dropping an existing config", async (code) => {
    const read = vi.spyOn(getIndexConstant("fs"), "readFileSync").mockImplementation(() => {
      throw Object.assign(new Error("read failed"), { code });
    });
    const backup = vi.fn();
    setSandboxGlobal("backupConfigFile", backup);
    try {
      if (code === "ENOENT") {
        await getIndexFunction("deploySharedMcpServers")("/mock/mcp.json");
        expect(JSON.parse(fileSystem["/mock/mcp.json"]).mcpServers["sy-mcp-browser"].command).toMatchInlineSnapshot(`"npx"`);
      } else {
        await expect(getIndexFunction("deploySharedMcpServers")("/mock/mcp.json")).rejects.toMatchInlineSnapshot(
          { code },
          `
          {
            "code": "EACCES",
          }
        `,
        );
        expect(fileSystem["/mock/mcp.json"]).toBeUndefined();
        expect(backup).not.toHaveBeenCalled();
      }
    } finally {
      read.mockRestore();
    }
  });

  it("rejects JavaScript expressions without evaluating them", async () => {
    setSandboxGlobal("mcpExecuted", false);
    fileSystem["/mock/mcp.json"] = '{"mcpServers": (global.mcpExecuted = true, {})}';
    await expect(getIndexFunction("deploySharedMcpServers")("/mock/mcp.json")).rejects.toThrow("valid JSON or JSONC");
    expect(getIndexFunction("mcpExecuted")).toMatchInlineSnapshot(`false`);
  });

  it("rejects an unsupported format without writing", async () => {
    await expect(getIndexFunction("deploySharedMcpServers")("/mock/mcp.json", {}, "unknown")).rejects.toThrow(
      "Unsupported MCP config format",
    );
    expect(fileSystem["/mock/mcp.json"]).toBeUndefined();
  });

  it("does not write when backup fails", async () => {
    fileSystem["/mock/mcp.json"] = '{"mcpServers":{}}';
    setSandboxGlobal("backupConfigFile", async () => {
      throw new Error("backup failed");
    });
    await expect(getIndexFunction("deploySharedMcpServers")("/mock/mcp.json")).rejects.toThrow("backup failed");
    expect(fileSystem["/mock/mcp.json"]).toMatchInlineSnapshot(`"{"mcpServers":{}}"`);
  });

  it.each(["{broken", "null", "[]", '"text"', '{"mcpServers":[]}', '{"mcpServers":null}', '{"mcpServers":false}'])(
    "rejects invalid existing config %s without backups or writes",
    async (content) => {
      mockFsExistence["/mock/mcp.json"] = true;
      fileSystem["/mock/mcp.json"] = content;
      const backup = vi.fn();
      setSandboxGlobal("backupConfigFile", backup);
      await expect(getIndexFunction("deploySharedMcpServers")("/mock/mcp.json")).rejects.toThrow();
      expect(fileSystem["/mock/mcp.json"]).toBe(content);
      expect(backup).not.toHaveBeenCalled();
    },
  );

  it("reads JSONC, backs up before writing, and preserves other config keys", async () => {
    mockFsExistence["/mock/mcp.json"] = true;
    fileSystem["/mock/mcp.json"] =
      '{ // user config\n "autoEnableCodemode": false, "mcpServers": { "personal": { "command": "custom" }, }, }';
    const backup = vi.fn(() => expect(fileSystem["/mock/mcp.json"]).toContain("// user config"));
    setSandboxGlobal("backupConfigFile", backup);
    await getIndexFunction("deploySharedMcpServers")("/mock/mcp.json");
    expect(backup).toHaveBeenCalledWith("/mock/mcp.json");
    const config = JSON.parse(fileSystem["/mock/mcp.json"]);
    expect({ autoEnableCodemode: config.autoEnableCodemode, mcpServers: { personal: { command: config.mcpServers.personal.command } } })
      .toMatchInlineSnapshot(`
      {
        "autoEnableCodemode": false,
        "mcpServers": {
          "personal": {
            "command": "custom",
          },
        },
      }
    `);
  });

  it("does not write or back up when no registry entries or managed settings exist", async () => {
    fetchResponses["software/scripts/advanced/llm/_common/mcp-servers.jsonc"] = '{"mcpServers":{}}';
    const backup = vi.fn();
    setSandboxGlobal("backupConfigFile", backup);
    await getIndexFunction("deploySharedMcpServers")("/mock/mcp.json");
    expect(fileSystem["/mock/mcp.json"]).toBeUndefined();
    expect(backup).not.toHaveBeenCalled();
  });
});

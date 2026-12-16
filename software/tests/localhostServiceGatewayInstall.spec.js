/** Verifies shared gateway installation and OpenCode setup readiness behavior. */
import * as fs from "fs";
import { tmpdir } from "os";
import path from "path";
import * as vm from "vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getIndexFunction, loadScriptHelpers, setSandboxGlobal } from "./setup.js";

/** Source file whose declarations are loaded into an isolated installer sandbox. */
const INSTALL_SOURCE = path.resolve("software/scripts/advanced/llm/mcp/localhost-service-gateway.install.common.js");
/** Repository package copied by the tested installation flow. */
const PACKAGE_FOLDER = path.resolve("software/scripts/advanced/llm/mcp/localhost-service-gateway");
/** Temporary roots removed after each test. */
const TEMP_FOLDERS = [];

/** Creates an isolated gateway installer and simulates npm's package and command links.
 * @param {{installDependencies?: boolean, dryRun?: boolean}} [options] - Dependency-install and dry-run behavior.
 * @returns {{install: (options?: {refresh?: boolean}) => Promise<void>, execBash: import("vitest").Mock, homeFolder: string, llmRootFolder: string}}
 */
function createInstaller({ installDependencies = true, dryRun = false } = {}) {
  const folder = fs.mkdtempSync(path.join(tmpdir(), "localhost-service-gateway-install-"));
  TEMP_FOLDERS.push(folder);
  const homeFolder = path.join(folder, "home");
  const llmRootFolder = path.join(homeFolder, "_extra/ai_llm");
  const packageJson = JSON.parse(fs.readFileSync(path.join(PACKAGE_FOLDER, "package.json"), "utf8"));
  const execBash = vi.fn(async (command, options) => {
    if (command.startsWith("npm ci ")) {
      if (installDependencies) {
        for (const dependency of Object.keys(packageJson.dependencies)) {
          const dependencyFolder = path.join(options.cwd, "node_modules", dependency);
          fs.mkdirSync(dependencyFolder, { recursive: true });
        }
      }
      return "";
    }
    if (command.startsWith("npm install --global ")) {
      const installFolder = options.cwd;
      const globalPackage = path.join(homeFolder, ".local/lib/node_modules", packageJson.name);
      const commandLink = path.join(homeFolder, ".local/bin", Object.keys(packageJson.bin)[0]);
      const entryPoint = path.join(installFolder, packageJson.bin[Object.keys(packageJson.bin)[0]]);
      fs.mkdirSync(path.dirname(globalPackage), { recursive: true });
      fs.mkdirSync(path.dirname(commandLink), { recursive: true });
      fs.symlinkSync(installFolder, globalPackage, process.platform === "win32" ? "junction" : "dir");
      if (process.platform === "win32") fs.writeFileSync(commandLink, "fixture command shim");
      else fs.symlinkSync(path.relative(path.dirname(commandLink), entryPoint), commandLink);
      return commandLink;
    }
    throw new Error("unexpected npm command");
  });
  const sandbox = {
    fs,
    path,
    process: { env: { HOME: homeFolder, LLM_ROOT_FOLDER: llmRootFolder }, platform: process.platform },
    IS_DRY_RUN: dryRun,
    log: vi.fn(),
    execBash,
  };
  vm.runInNewContext(`${fs.readFileSync(INSTALL_SOURCE, "utf8")}\nthis.installGateway = installLocalhostServiceGateway;`, sandbox, {
    filename: INSTALL_SOURCE,
  });
  return { install: sandbox.installGateway, execBash, homeFolder, llmRootFolder };
}

afterEach(() => {
  for (const folder of TEMP_FOLDERS.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
});

describe("localhost-service-gateway installation", () => {
  it("installs the launcher and locked dependencies before reporting ready", async () => {
    const installer = createInstaller();

    await installer.install();

    expect(installer.execBash.mock.calls.map(([command]) => command.split(" ").slice(0, 2).join(" "))).toMatchInlineSnapshot(`
      [
        "npm ci",
        "npm install",
      ]
    `);
    const commandLink = path.join(installer.homeFolder, ".local/bin/synle-bashrc-mcp-localhost-service-gateway");
    expect(fs.existsSync(commandLink)).toBe(true);
    if (process.platform !== "win32") {
      expect(fs.realpathSync(commandLink)).toBe(
        fs.realpathSync(path.join(installer.llmRootFolder, "mcp/synle-bashrc-mcp-localhost-service-gateway/server.cjs")),
      );
    }
  });

  it("reuses a healthy install during later OpenCode setup", async () => {
    const installer = createInstaller();
    await installer.install();
    installer.execBash.mockClear();

    await installer.install();

    expect(installer.execBash).not.toHaveBeenCalled();
  });

  it("refreshes a healthy installation when the installer is explicitly selected", async () => {
    const installer = createInstaller();
    await installer.install();
    installer.execBash.mockClear();

    await installer.install({ refresh: true });

    expect(installer.execBash.mock.calls.map(([command]) => command.startsWith("npm ci "))).toMatchInlineSnapshot(`
      [
        true,
        false,
      ]
    `);
  });

  it("rejects an installation when locked dependencies are incomplete", async () => {
    const installer = createInstaller({ installDependencies: false });

    await expect(installer.install()).rejects.toThrow("command or dependencies are not ready");
  });

  it("does not write gateway files during a dry run", async () => {
    const installer = createInstaller({ dryRun: true });

    await installer.install();

    expect(fs.existsSync(installer.llmRootFolder)).toBe(false);
    expect(installer.execBash).not.toHaveBeenCalled();
  });

  it("installs the gateway before OpenCode writes MCP configuration", async () => {
    loadScriptHelpers("software/scripts/advanced/llm/opencode/setup.js");
    const setup = getIndexFunction("doWork");
    const names = [
      "isBinaryFound",
      "execBash",
      "_retireLegacyOpencodePreviewInstall",
      "installLocalhostServiceGateway",
      "getLLMConfigHome",
      "mkdir",
      "_ensureOpencodeAuthSymlink",
      "getOllamaProviderInputs",
      "getLmStudioProviderInputs",
      "deploySharedLLMInstructions",
      "_doOpencodePersonaPluginWork",
      "_doOpencodePrLedgerPluginWork",
      "_buildOpencodeConfig",
      "deploySharedMcpServers",
      "_writeOpencodeCliConfig",
      "_doOpencodeInstructionsWork",
      "_syncOpencodeCommandSymlinks",
      "deploySharedLLMSkills",
      "_syncOpencodeSkillCommandSymlinks",
      "deploySharedLLMAgents",
      "log",
    ];
    const original = Object.fromEntries(names.map((name) => [name, getIndexFunction(name)]));
    const events = [];
    const stubs = {
      isBinaryFound: async () => true,
      execBash: async () => "opencode v2.5.1",
      _retireLegacyOpencodePreviewInstall: async () => {},
      installLocalhostServiceGateway: async () => events.push("gateway-ready"),
      getLLMConfigHome: () => "/mock/home",
      mkdir: async () => {},
      _ensureOpencodeAuthSymlink: async () => {},
      getOllamaProviderInputs: async () => [],
      getLmStudioProviderInputs: async () => [],
      deploySharedLLMInstructions: async () => {},
      _doOpencodePersonaPluginWork: async () => "plugin",
      _doOpencodePrLedgerPluginWork: async () => {},
      _buildOpencodeConfig: () => ({}),
      deploySharedMcpServers: async () => events.push("mcp-config-written"),
      _writeOpencodeCliConfig: async () => {},
      _doOpencodeInstructionsWork: async () => {},
      _syncOpencodeCommandSymlinks: async () => {},
      deploySharedLLMSkills: async () => {},
      _syncOpencodeSkillCommandSymlinks: async () => {},
      deploySharedLLMAgents: async () => {},
      log: () => {},
    };

    try {
      for (const [name, stub] of Object.entries(stubs)) setSandboxGlobal(name, stub);
      await setup();
      expect(events).toMatchInlineSnapshot(`
        [
          "gateway-ready",
          "mcp-config-written",
        ]
      `);

      events.length = 0;
      setSandboxGlobal("installLocalhostServiceGateway", async () => {
        events.push("gateway-install-failed");
        throw new Error("gateway install failed");
      });
      await expect(setup()).rejects.toThrow("gateway install failed");
      expect(events).toMatchInlineSnapshot(`
        [
          "gateway-install-failed",
        ]
      `);
    } finally {
      for (const name of names) setSandboxGlobal(name, original[name]);
    }
  });
});

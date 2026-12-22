/** Verifies OpenCode's generated provider and model picker behavior. */

import fs from "fs";
import os from "os";
import path from "path";
import vm from "vm";
import { execFileSync } from "child_process";
import { beforeAll, describe, expect, it } from "vitest";
import { fileSystem, getIndexFunction, loadScriptHelpers, setSandboxGlobal } from "./setup.js";

const OPENCODE_INSTALL_SCRIPT = path.resolve("software/scripts/advanced/llm/opencode/install.sh");
const OPENCODE_PROFILE = path.resolve("software/scripts/advanced/llm/opencode/opencode.profile.bash");

/**
 * Loads the integrated preview-prefix cleanup with real filesystem operations.
 * @param {string} fakeHome - Temporary home root for the migration.
 * @returns {Record<string, any>} Sandbox containing the cleanup callback.
 */
function loadOpencodePreviewCleanupSandbox(fakeHome) {
  const cleanup = getIndexFunction("_retireLegacyOpencodePreviewInstall").toString();
  const source = `${cleanup}\nthis.doWork = _retireLegacyOpencodePreviewInstall;`;
  const sandbox = {
    BASE_HOMEDIR_LINUX: fakeHome,
    IS_DRY_RUN: false,
    fs,
    path,
    log: () => {},
    mkdir: async (folder) => fs.mkdirSync(folder, { recursive: true }),
  };
  vm.runInNewContext(source, sandbox);
  return sandbox;
}

/**
 * Runs the OpenCode installer with package and binary operations stubbed.
 * @param {{refreshMode?: boolean, seedLegacyConfig?: boolean, seedV2Config?: boolean}} [options] - Installer mode and fixture V1/V2 configuration state.
 * @returns {{ stable: string, npm: string, uninstall: string, legacyConfigDuringInstall: string, configEntriesAfterInstall: string[] }} Observed installer effects.
 */
function runOpencodeInstall({ refreshMode = false, seedLegacyConfig = false, seedV2Config = false } = {}) {
  const tempFolder = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-install-"));
  const homeFolder = path.join(tempFolder, "home");
  const v2BinaryPath = path.join(homeFolder, ".local/bin/opencode");
  const installedPackagePath = path.join(homeFolder, ".local/lib/node_modules/@opencode/cli");
  const configFolder = path.join(homeFolder, ".config/opencode");
  const legacyConfigPath = path.join(configFolder, "tui.json");
  const npmMarkerPath = path.join(tempFolder, "npm-args");
  const legacyConfigMarkerPath = path.join(tempFolder, "legacy-config-during-install");
  fs.mkdirSync(path.dirname(v2BinaryPath), { recursive: true });
  fs.mkdirSync(installedPackagePath, { recursive: true });
  fs.mkdirSync(configFolder, { recursive: true });
  fs.writeFileSync(path.join(installedPackagePath, "package.json"), '{"name":"@opencode/cli","version":"2.5.1"}');
  fs.writeFileSync(v2BinaryPath, "#!/bin/bash\nprintf 'opencode v2.5.1\\n'\n");
  fs.chmodSync(v2BinaryPath, 0o755);
  if (seedLegacyConfig) {
    fs.writeFileSync(legacyConfigPath, '{"theme":"legacy"}');
    fs.writeFileSync(`${legacyConfigPath}.bak_original`, '{"theme":"legacy-original"}');
    fs.writeFileSync(`${legacyConfigPath}.bak_latest`, '{"theme":"legacy-latest"}');
  }
  if (seedV2Config) {
    fs.writeFileSync(path.join(configFolder, "cli.json"), '{"theme":{"name":"v2"}}');
    fs.writeFileSync(path.join(configFolder, "opencode.json"), '{"providers":{"custom":{}}}');
    fs.writeFileSync(path.join(configFolder, "user-note.txt"), "keep this");
  }
  const script = [
    `HOME=${JSON.stringify(homeFolder)}`,
    `IS_REFRESH_MODE=${refreshMode ? 1 : 0}`,
    `BASHRC_TEMP_DIR=${JSON.stringify(tempFolder)}`,
    `PATH=${JSON.stringify(path.join(homeFolder, ".local/bin"))}:$PATH`,
    `function npm_install_global() { if [ -e ${JSON.stringify(legacyConfigPath)} ] || [ -L ${JSON.stringify(legacyConfigPath)} ]; then printf present > ${JSON.stringify(legacyConfigMarkerPath)}; else printf absent > ${JSON.stringify(legacyConfigMarkerPath)}; fi; printf '%s' "$*" > ${JSON.stringify(npmMarkerPath)}; }`,
    `function npm_uninstall_global() { printf '%s' "$*" > ${JSON.stringify(path.join(tempFolder, "uninstall-args"))}; }`,
    "function has_persistent_binary() { return 0; }",
    `function opencode() { printf '%s' "$*" > ${JSON.stringify(path.join(tempFolder, "stable-args"))}; }`,
    `source ${JSON.stringify(OPENCODE_INSTALL_SCRIPT)}`,
  ].join("\n");

  try {
    execFileSync("/bin/bash", ["-c", script]);
    return {
      npm: fs.existsSync(npmMarkerPath) ? fs.readFileSync(npmMarkerPath, "utf-8") : "",
      stable: fs.existsSync(path.join(tempFolder, "stable-args")) ? fs.readFileSync(path.join(tempFolder, "stable-args"), "utf-8") : "",
      uninstall: fs.existsSync(path.join(tempFolder, "uninstall-args"))
        ? fs.readFileSync(path.join(tempFolder, "uninstall-args"), "utf-8")
        : "",
      legacyConfigDuringInstall: fs.existsSync(legacyConfigMarkerPath) ? fs.readFileSync(legacyConfigMarkerPath, "utf-8") : "",
      configEntriesAfterInstall: fs.readdirSync(configFolder).sort(),
    };
  } finally {
    fs.rmSync(tempFolder, { recursive: true, force: true });
  }
}

/**
 * Runs the canonical OpenCode command against a fixture v2 binary.
 * @returns {string[]} Output from the canonical command and alias.
 */
function runOpencodeAliases() {
  const tempFolder = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-aliases-"));
  const binaryPath = path.join(tempFolder, ".local/bin/opencode");
  fs.mkdirSync(path.dirname(binaryPath), { recursive: true });
  fs.writeFileSync(binaryPath, "#!/bin/bash\nprintf 'v2:%s\\n' \"$*\"\n");
  fs.chmodSync(binaryPath, 0o755);
  const script = [
    `HOME=${JSON.stringify(tempFolder)}`,
    `PATH=${JSON.stringify(path.join(tempFolder, ".local/bin"))}:$PATH`,
    "function is_help_arg() { return 1; }",
    "function llm_setup_activate() { return 0; }",
    `source ${JSON.stringify(OPENCODE_PROFILE)}`,
    "opencode --version",
    "eval 'op --version'",
  ].join("\n");

  try {
    return execFileSync("/bin/bash", ["-O", "expand_aliases", "-c", script], { encoding: "utf-8" }).trim().split("\n");
  } finally {
    fs.rmSync(tempFolder, { recursive: true, force: true });
  }
}

beforeAll(() => {
  loadScriptHelpers("software/scripts/advanced/llm/opencode/setup.js");
});

describe("OpenCode Ollama metadata", () => {
  it("refreshes the upstream model catalog during an explicit script refresh", () => {
    const result = runOpencodeInstall({ refreshMode: true });

    expect(result.stable).toMatchInlineSnapshot(`"models --refresh"`);
  });

  it("does not refresh the upstream model catalog during a normal setup run", () => {
    const result = runOpencodeInstall();

    expect(result.stable).toMatchInlineSnapshot(`""`);
  });

  it("installs the latest OpenCode package as the canonical command", () => {
    const npmArgs = runOpencodeInstall().npm;

    expect(npmArgs.trim()).toMatchInlineSnapshot(`"@opencode/cli@2.5.1 opencode @opencode/cli true"`);
  });

  it("removes the legacy package when version output includes the executable prefix", () => {
    expect(runOpencodeInstall().uninstall).toBe("opencode-ai");
  });

  it("removes V1 config and known backups before install while preserving V2 and user files", () => {
    const result = runOpencodeInstall({ seedLegacyConfig: true, seedV2Config: true });

    expect(result.legacyConfigDuringInstall).toBe("absent");
    expect(result.configEntriesAfterInstall).toMatchInlineSnapshot(`
      [
        "cli.json",
        "opencode.json",
        "user-note.txt",
      ]
    `);
  });

  it("leaves the config folder untouched when no V1 config exists", () => {
    const result = runOpencodeInstall({ seedV2Config: true });

    expect(result.legacyConfigDuringInstall).toBe("absent");
    expect(result.configEntriesAfterInstall).toMatchInlineSnapshot(`
      [
        "cli.json",
        "opencode.json",
        "user-note.txt",
      ]
    `);
  });

  it("routes opencode and op to the canonical v2 binary", () => {
    expect(runOpencodeAliases()).toMatchInlineSnapshot(`
      [
        "v2:--version",
        "v2:--version",
      ]
    `);
  });

  it("migrates the isolated prefix into a backup without touching shared data", async () => {
    const tempFolder = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-migration-"));
    const legacyPrefix = path.join(tempFolder, ".local/opencode-2");
    const canonicalBinary = path.join(tempFolder, ".local/bin/opencode");
    fs.mkdirSync(legacyPrefix, { recursive: true });
    fs.mkdirSync(path.dirname(canonicalBinary), { recursive: true });
    fs.writeFileSync(canonicalBinary, "v2");
    try {
      await loadOpencodePreviewCleanupSandbox(tempFolder).doWork();
      expect(fs.existsSync(legacyPrefix)).toMatchInlineSnapshot(`false`);
      expect(fs.readdirSync(path.join(tempFolder, ".local/opencode-migrations"))).toHaveLength(1);
      expect(fs.readFileSync(canonicalBinary, "utf-8")).toMatchInlineSnapshot(`"v2"`);
    } finally {
      fs.rmSync(tempFolder, { recursive: true, force: true });
    }
  });

  it("allows one nested dispatcher level and grants the general agent subagent access", () => {
    const config = getIndexFunction("_buildOpencodeConfig")([]);

    expect(config.experimental.subagent_depth).toBe(2);
    expect(config.agents.general).toEqual({
      permissions: [{ action: "subagent", resource: "*", effect: "allow" }],
    });
  });

  it("keeps review permissions and inherits the active model when nested dispatch is enabled", () => {
    const config = getIndexFunction("_buildOpencodeConfig")([]);

    expect(config.agents.review.permissions).toEqual([
      { action: "edit", resource: "*", effect: "deny" },
      { action: "shell", resource: "*", effect: "allow" },
    ]);
    expect(config.agents.review).not.toHaveProperty("model");
    expect(config.agents).not.toHaveProperty("local");
  });

  it("keeps CLI-only paste preferences out of the server config", () => {
    const config = getIndexFunction("_buildOpencodeConfig")([]);

    expect(config.experimental).toEqual({ subagent_depth: 2 });
  });

  it("leaves Copilot model discovery native and lets review inherit the active model", () => {
    const config = getIndexFunction("_buildOpencodeConfig")([]);

    expect(config.providers).not.toHaveProperty("github-copilot");
    expect(config.agents.review).not.toHaveProperty("model");
  });

  it("pulls the requested default models on a 24 GB card", () => {
    const getOllamaModelsForVram = getIndexFunction("getOllamaModelsForVram");
    expect(getOllamaModelsForVram(24576)).toMatchInlineSnapshot(`
      [
        "qwen3.8:latest",
        "qwen2.5-coder:32b",
        "gemma4:26b",
        "qwen2.5-coder:3b-base",
      ]
    `);
  });

  it("pulls the medium tier on a 16 GB card", () => {
    const getOllamaModelsForVram = getIndexFunction("getOllamaModelsForVram");
    expect(getOllamaModelsForVram(16376)).toMatchInlineSnapshot(`
      [
        "gpt-oss:20b",
        "gemma4:12b",
        "qwen2.5-coder:3b-base",
      ]
    `);
  });

  it("drops a 12 GB card to the small tier", () => {
    const getOllamaModelsForVram = getIndexFunction("getOllamaModelsForVram");
    expect(getOllamaModelsForVram(12288)).toMatchInlineSnapshot(`
      [
        "qwen2.5-coder:7b",
        "gemma3:4b",
        "qwen2.5-coder:1.5b-base",
      ]
    `);
  });

  it("pulls the small tier on an 8 GB card", () => {
    const getOllamaModelsForVram = getIndexFunction("getOllamaModelsForVram");
    expect(getOllamaModelsForVram(8192)).toMatchInlineSnapshot(`
      [
        "qwen2.5-coder:7b",
        "gemma3:4b",
        "qwen2.5-coder:1.5b-base",
      ]
    `);
  });

  it("falls back to the tiny tier when VRAM is unknown", () => {
    const getOllamaModelsForVram = getIndexFunction("getOllamaModelsForVram");
    expect(getOllamaModelsForVram(0)).toMatchInlineSnapshot(`
      [
        "qwen2.5-coder:3b",
        "gemma3:4b",
        "qwen2.5-coder:1.5b-base",
      ]
    `);
  });

  it("falls back to the tiny tier on a 6 GB card", () => {
    const getOllamaModelsForVram = getIndexFunction("getOllamaModelsForVram");
    expect(getOllamaModelsForVram(6144)).toMatchInlineSnapshot(`
      [
        "qwen2.5-coder:3b",
        "gemma3:4b",
        "qwen2.5-coder:1.5b-base",
      ]
    `);
  });

  it("prefers the configured Qwen model for the local coding agent", () => {
    const buildOpencodeConfig = getIndexFunction("_buildOpencodeConfig");
    const config = buildOpencodeConfig([
      {
        id: "ollama-local",
        name: "Ollama - 127.0.0.1:11434",
        baseURL: "http://127.0.0.1:11434/v1",
        models: [{ name: "glm-4.7-flash" }, { name: "qwen3.8:latest" }],
      },
    ]);

    expect(config.agents.local.model).toMatchInlineSnapshot(`"ol-local/qwen3.8:latest"`);
    expect(config.providers["ol-local"].models["qwen3.8:latest"]).not.toHaveProperty("limit");
  });

  it("shows the short host name, model, and Ollama address without duplicate labels", () => {
    const buildOpencodeConfig = getIndexFunction("_buildOpencodeConfig");
    const config = buildOpencodeConfig([
      {
        id: "ollama-my-desktop",
        name: "My-desktop - 192.168.1.45:11434",
        baseURL: "http://192.168.1.45:11434/v1",
        models: [{ name: "gpt-oss:20b" }],
      },
    ]);

    expect(config.providers["ol-my-desktop"].name).toMatchInlineSnapshot(`"ol-my-desktop"`);
    expect(config.providers["ol-my-desktop"].models["gpt-oss:20b"].name).toMatchInlineSnapshot(`"gpt-oss:20b / 192.168.1.45:11434"`);
    expect(config.agents.local.model).toMatchInlineSnapshot(`"ol-my-desktop/gpt-oss:20b"`);
    expect(config.providers["ollama-my-desktop"]).toBeUndefined();
  });

  it("maps LM Studio providers to the lm- prefix and keeps the /v1 base URL", () => {
    const buildOpencodeConfig = getIndexFunction("_buildOpencodeConfig");
    const config = buildOpencodeConfig([
      {
        id: "lm-studio-my-desktop",
        name: "My-desktop - 192.0.2.45:1234",
        baseURL: "http://192.0.2.45:1234/v1",
        models: [{ name: "qwen/qwen3.8-27b" }],
      },
    ]);

    const provider = config.providers["lm-my-desktop"];
    expect(provider.options.baseURL).toMatchInlineSnapshot(`"http://192.0.2.45:1234/v1"`);
    expect(provider.models["qwen/qwen3.8-27b"].name).toMatchInlineSnapshot(`"qwen/qwen3.8-27b / 192.0.2.45:1234"`);
    expect(config.providers["lm-studio-my-desktop"]).toBeUndefined();
  });
});

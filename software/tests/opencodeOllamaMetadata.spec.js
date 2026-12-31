/** Verifies OpenCode's generated provider and model picker behavior. */

import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { beforeAll, describe, expect, it } from "vitest";
import { fileSystem, getIndexFunction, loadScriptHelpers, setSandboxGlobal } from "./setup.js";

const OPENCODE_INSTALL_SCRIPT = path.resolve("software/scripts/advanced/llm/opencode/install.sh");
const OPENCODE_PROFILE = path.resolve("software/scripts/advanced/llm/opencode/opencode.profile.bash");
const COMMON_FUNCTIONS = fs.readFileSync("software/bootstrap/common-functions.bash", "utf8");
/** Production game-system guard used by the OpenCode installer. */
const GAME_SYSTEM_GUARD = COMMON_FUNCTIONS.match(/^function exit_if_game_system\(\) \{[\s\S]*?^\}/m)[0];

/**
 * Runs the OpenCode installer with package and binary operations stubbed.
 * @param {{refreshMode?: boolean, seedLegacyConfig?: boolean, seedV2Config?: boolean, version?: string}} [options] - Installer mode and fixture V1/V2 configuration state.
 * @returns {{ stable: string, npm: string, uninstall: string, legacyConfigDuringInstall: string, configEntriesAfterInstall: string[] }} Observed installer effects.
 */
function runOpencodeInstall({ refreshMode = false, seedLegacyConfig = false, seedV2Config = false, version = "1.19.6" } = {}) {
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
  fs.writeFileSync(v2BinaryPath, `#!/bin/bash\nprintf 'opencode v${version}\\n'\n`);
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
    GAME_SYSTEM_GUARD,
    `function npm_install_global() { if [ -e ${JSON.stringify(legacyConfigPath)} ] || [ -L ${JSON.stringify(legacyConfigPath)} ]; then printf present > ${JSON.stringify(legacyConfigMarkerPath)}; else printf absent > ${JSON.stringify(legacyConfigMarkerPath)}; fi; printf '%s' "$*" > ${JSON.stringify(npmMarkerPath)}; }`,
    `function npm_uninstall_global() { printf '%s' "$*" > ${JSON.stringify(path.join(tempFolder, "uninstall-args"))}; }`,
    `function has_persistent_binary() { printf '%s\\n' ${JSON.stringify(v2BinaryPath)}; }`,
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
 * Runs the canonical OpenCode command against a fixture v1 binary.
 * @returns {string[]} Output from the canonical command and alias.
 */
function runOpencodeAliases() {
  const tempFolder = fs.mkdtempSync(path.join(os.tmpdir(), "opencode-aliases-"));
  const binaryPath = path.join(tempFolder, ".local/bin/opencode");
  fs.mkdirSync(path.dirname(binaryPath), { recursive: true });
  fs.writeFileSync(binaryPath, "#!/bin/bash\nprintf 'v1:%s\\n' \"$*\"\n");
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

  it("installs the pinned OpenCode package as the canonical command", () => {
    const npmArgs = runOpencodeInstall().npm;

    expect(npmArgs.trim()).toMatchInlineSnapshot(`"opencode-ai@1.19.6 opencode opencode-ai true"`);
  });

  it("preserves both generations of config and their backups", () => {
    const result = runOpencodeInstall({ seedLegacyConfig: true, seedV2Config: true });
    expect(result.legacyConfigDuringInstall).toMatchInlineSnapshot(`"present"`);
    expect(result.uninstall).toMatchInlineSnapshot(`""`);
    expect(result.configEntriesAfterInstall).toContain("tui.json.bak_latest");
    expect(result.configEntriesAfterInstall).toContain("cli.json");
  });

  it("rejects a v2 launcher after installation", () => {
    expect(() => runOpencodeInstall({ version: "2.5.1" })).toThrow("OpenCode 1.19.6 verification failed");
  });

  it("routes both shell names to the same binary", () => {
    expect(runOpencodeAliases()).toMatchInlineSnapshot(`
      [
        "v1:--version",
        "v1:--version",
      ]
    `);
  });

  it("configures bounded recovery for explicit transient HTTP errors", () => {
    const [[name, options]] = getIndexFunction("_buildOpencodeConfig")([]).plugin;
    expect(name).toMatchInlineSnapshot(`"opencode-auto-resume@1.2.17"`);
    expect(options.maxRetries).toMatchInlineSnapshot(`5`);
    expect(options.maxRecoveryRetries).toMatchInlineSnapshot(`5`);
    const matches = (message) => options.streamingFailureMessagePatterns.some((pattern) => new RegExp(pattern, "i").test(message));
    expect(matches("github-copilot API error (499): Client Closed Request")).toMatchInlineSnapshot(`true`);
    expect(matches("HTTP 503 Service Unavailable")).toMatchInlineSnapshot(`true`);
    expect(matches("status code 429")).toMatchInlineSnapshot(`true`);
    expect(matches("request id 499abcd failed")).toMatchInlineSnapshot(`false`);
    expect(matches("HTTP 401 Unauthorized")).toMatchInlineSnapshot(`false`);
  });

  it("restores v1 nested dispatch and review permissions", () => {
    const config = getIndexFunction("_buildOpencodeConfig")([]);
    expect(config.subagent_depth).toMatchInlineSnapshot(`2`);
    expect(config.agent.general.permission.task).toMatchInlineSnapshot(`"allow"`);
    expect(config.agent.review.permission.edit).toMatchInlineSnapshot(`"deny"`);
    expect(config.agent.review).not.toHaveProperty("model");
    expect(config.experimental.disable_paste_summary).toMatchInlineSnapshot(`false`);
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

    expect(config.agent.local.model).toMatchInlineSnapshot(`"ol-local/qwen3.8:latest"`);
    expect(config.provider["ol-local"].models["qwen3.8:latest"]).not.toHaveProperty("limit");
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

    expect(config.provider["ol-my-desktop"].name).toMatchInlineSnapshot(`"ol-my-desktop"`);
    expect(config.provider["ol-my-desktop"].models["gpt-oss:20b"].name).toMatchInlineSnapshot(`"gpt-oss:20b / 192.168.1.45:11434"`);
    expect(config.agent.local.model).toMatchInlineSnapshot(`"ol-my-desktop/gpt-oss:20b"`);
    expect(config.provider["ollama-my-desktop"]).toBeUndefined();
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

    const provider = config.provider["lm-my-desktop"];
    expect(provider.options.baseURL).toMatchInlineSnapshot(`"http://192.0.2.45:1234/v1"`);
    expect(provider.models["qwen/qwen3.8-27b"].name).toMatchInlineSnapshot(`"qwen/qwen3.8-27b / 192.0.2.45:1234"`);
    expect(config.provider["lm-studio-my-desktop"]).toBeUndefined();
  });
});

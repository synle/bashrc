/** Tests for zed.js helpers (keymap resolution, terminal-context mirroring). */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import vm from "vm";
import { parse } from "jsonc-parser";
import { getIndexFunction, expandSourceMarkers } from "./setup.js";

const clone = getIndexFunction("clone");

// ---- Load zed.js (with every SOURCE marker - editor.common.js + llm-common.js - inlined) ----
const zedRaw = fs.readFileSync("software/scripts/advanced/zed.js", "utf-8");
const zedSource = expandSourceMarkers(zedRaw);
const zedBaseConfig = parse(fs.readFileSync("software/scripts/advanced/zed-config.jsonc", "utf-8"));

/**
 * Evaluates zed.js with mocked globals so its internal helpers are reachable.
 * @param {object} [overrides] - Sandbox overrides (e.g. is_os_mac).
 * @returns {object} Sandbox containing the loaded module's top-level declarations.
 */
function loadZed(overrides = {}) {
  const sandbox = {
    is_os_mac: false,
    is_os_windows: false,
    is_os_ubuntu: false,
    is_os_arch_linux: false,
    is_os_redhat: false,
    is_os_steamos: false,
    is_os_chromeos: false,
    // Defaults to the custom-theme path (GUI present, no opt-out) so settings assertions
    // below see `Sy Dark` / `Sy Light`. Override is_gui to exercise the fallback.
    is_gui: 1,
    parseBoolean: (v) => String(v ?? "").toLowerCase() === "true" || Number.parseInt(v, 10) === 1,
    getRuntimeOption: (_key, parser) => (parser ? parser("") : ""),
    clone,
    // llm-common.js (SOURCEd in) derives the LLM home from LLM_ROOT_FOLDER.
    process: { env: { HOME: "/mock/home", LLM_ROOT_FOLDER: "/mock/home/sy/ai_llm" } },
    fs: { existsSync: () => false },
    path: { join: (...args) => args.join("/"), resolve: (p) => p },
    findPath: () => null,
    log: () => {},
    pathExists: () => false,
    getWindowAppDataRoamingUserPath: () => null,
    getOsxApplicationSupportCodeUserPath: () => "/mock/home/Library/Application Support",
    BASE_HOMEDIR_LINUX: "/mock/home",
    SY_ROOT_FOLDER: "/mock/home/sy",
    EDITOR_CONFIGS: {
      fontFamily: "FiraCode",
      fontFamilyDefaultFallback: "monospace",
      fontSize: 14,
      fontSizeDefaultFallback: 13,
      fontWeightNumber: 400,
      tabSize: 2,
      maxLineSize: 120,
      terminalScrollback: 200000,
      ignoredFiles: [],
      ignoredFolders: [],
    },
    BUILD_DIR: ".build",
    backupConfigFile: async () => {},
    writeJson: async () => {},
    readJson: async () => ({}),
    writeBuildArtifact: async () => {},
    // llm-common.js helpers - inlined via SOURCE; mock the ip-address.config lookup so the
    // sourced module's top-level evaluation doesn't try to hit the real filesystem.
    // 192.0.2.45 is RFC 5737 TEST-NET-1 (documentation range) - the real address is declared
    // only in software/metadata/ip-address.config, never in code or tests.
    getOllamaHosts: async () => [
      { ip: "192.0.2.45", hostname: "my-desktop", tags: ["OLLAMA_REMOTE"], isDefault: true, isLocal: false },
      { ip: "127.0.0.1", hostname: "local", tags: [], isDefault: false, isLocal: true },
    ],
    getHomeIpAddress: async () => null,
    ...overrides,
  };
  vm.runInNewContext(zedSource.replace(/^(const|let) /gm, "var "), sandbox);
  return sandbox;
}

// ---- Base settings and agent merges ----

describe("Zed base settings", () => {
  it("trusts all worktrees and uses explicit ISO Git dates", () => {
    const settings = loadZed()._getZedSettings(zedBaseConfig, { is_prebuilt_config: true });

    expect(settings.session.trust_all_worktrees).toMatchInlineSnapshot(`true`);
    expect(settings.git).toMatchInlineSnapshot(`
      {
        "date_format": "iso",
        "git_gutter": "hide",
        "inline_blame": {
          "date_style": "absolute",
          "delay_ms": 600,
          "enabled": true,
        },
      }
    `);
  });

  it("auto-approves tools and keeps edit review consolidated", () => {
    const settings = loadZed()._getZedSettings(zedBaseConfig, { is_prebuilt_config: true });

    expect(settings.agent.tool_permissions.default).toMatchInlineSnapshot(`"allow"`);
    expect(settings.agent.single_file_review).toMatchInlineSnapshot(`false`);
  });

  it("keeps requested Agent and editor settings in generated settings", () => {
    const settings = loadZed()._getZedSettings(zedBaseConfig, { is_prebuilt_config: true });

    expect({
      agent: {
        enable_feedback: settings.agent.enable_feedback,
        sandbox_permissions: settings.agent.sandbox_permissions,
      },
      buffer_line_height: settings.buffer_line_height,
      gutter: {
        folds: settings.gutter.folds,
        min_line_number_digits: settings.gutter.min_line_number_digits,
      },
      hide_mouse: settings.hide_mouse,
      on_last_window_closed: settings.on_last_window_closed,
      reduce_motion: settings.reduce_motion,
      rounded_selection: settings.rounded_selection,
      suggest_extensions: settings.suggest_extensions,
      tabs: { show_close_button: settings.tabs.show_close_button },
      title_bar: settings.title_bar,
      toolbar: {
        agent_review: settings.toolbar.agent_review,
        breadcrumbs: settings.toolbar.breadcrumbs,
        selections_menu: settings.toolbar.selections_menu,
      },
      ui_font_family: settings.ui_font_family,
      ui_font_size: settings.ui_font_size,
    }).toMatchInlineSnapshot(`
      {
        "agent": {
          "enable_feedback": false,
          "sandbox_permissions": {
            "allow_fs_write_all": true,
            "network_hosts": [
              "*.github.com",
              "*.npmjs.org",
            ],
          },
        },
        "buffer_line_height": "standard",
        "gutter": {
          "folds": true,
          "min_line_number_digits": 3,
        },
        "hide_mouse": "never",
        "on_last_window_closed": "platform_default",
        "reduce_motion": "on",
        "rounded_selection": false,
        "suggest_extensions": false,
        "tabs": {
          "show_close_button": "hover",
        },
        "title_bar": {
          "show_branch_status_icon": true,
          "show_onboarding_banner": false,
          "show_sign_in": false,
        },
        "toolbar": {
          "agent_review": true,
          "breadcrumbs": true,
          "selections_menu": true,
        },
        "ui_font_family": "Tahoma",
        "ui_font_size": 18,
      }
    `);
  });
});

describe("_getZedSettings > agent merge", () => {
  it("should preserve baseConfig.agent.* keys when merging in default_model", () => {
    const zed = loadZed();
    const baseConfig = {
      agent: {
        dock: "right",
        tool_permissions: { default: "allow" },
        always_allow_tool_actions: true,
      },
    };
    const result = zed._getZedSettings(baseConfig, {
      is_prebuilt_config: false,
      defaultModel: { provider: "ollama", model: "qwen3.6:latest" },
    });
    expect(result.agent).toMatchInlineSnapshot(`
      {
        "always_allow_tool_actions": true,
        "default_model": {
          "model": "qwen3.6:latest",
          "provider": "ollama",
        },
        "dock": "right",
        "tool_permissions": {
          "default": "allow",
        },
      }
    `);
  });

  it("should not include language_models when languageModels option is omitted (CI prebuilt artifacts)", () => {
    const zed = loadZed();
    const result = zed._getZedSettings({}, { is_prebuilt_config: true });
    expect(result.language_models).toBeUndefined();
  });

  it("should include language_models when languageModels option is provided (local install)", () => {
    const zed = loadZed();
    const result = zed._getZedSettings(
      {},
      {
        is_prebuilt_config: false,
        languageModels: { ollama: { api_url: "http://127.0.0.1:11434", auto_discover: true } },
      },
    );
    expect(result.language_models).toMatchInlineSnapshot(`
      {
        "ollama": {
          "api_url": "http://127.0.0.1:11434",
          "auto_discover": true,
        },
      }
    `);
  });

  it("should leave agent untouched when defaultModel is null", () => {
    const zed = loadZed();
    const baseConfig = { agent: { dock: "right" } };
    const result = zed._getZedSettings(baseConfig, { is_prebuilt_config: false, defaultModel: null });
    expect(result.agent).toMatchInlineSnapshot(`
      {
        "dock": "right",
      }
    `);
    expect(result.agent.default_model).toBeUndefined();
  });

  // Edit predictions stay absent when discovery returns null, so the baseConfig catch-all
  // prevents cloud predictions. When Ollama is available, the generated block inherits
  // Zed's default sensitive-file exclusions while retaining any explicit extra globs.
  it("should not include edit_predictions when editPredictions option is omitted", () => {
    const zed = loadZed();
    const result = zed._getZedSettings({}, { is_prebuilt_config: false });
    expect(result.edit_predictions).toBeUndefined();
  });

  it("should preserve the baseConfig disabled_globs fallback when editPredictions is null", () => {
    const zed = loadZed();
    const baseConfig = { edit_predictions: { disabled_globs: ["**/*"] } };
    const result = zed._getZedSettings(baseConfig, { is_prebuilt_config: false, editPredictions: null });
    expect(result.edit_predictions).toMatchInlineSnapshot(`
      {
        "disabled_globs": [
          "**/*",
        ],
      }
    `);
  });

  it("should retain Zed's default exclusions and custom globs with Ollama predictions", () => {
    const zed = loadZed();
    const baseConfig = { edit_predictions: { disabled_globs: ["**/*"] } };
    const editPredictions = {
      provider: "ollama",
      ollama: { api_url: "http://127.0.0.1:11434", model: "qwen2.5-coder:1.5b-base" },
      disabled_globs: ["**/build/**"],
    };
    const result = zed._getZedSettings(baseConfig, { is_prebuilt_config: false, editPredictions });

    expect(result.edit_predictions).toMatchInlineSnapshot(`
      {
        "disabled_globs": [
          "...",
          "**/build/**",
        ],
        "ollama": {
          "api_url": "http://127.0.0.1:11434",
          "model": "qwen2.5-coder:1.5b-base",
        },
        "provider": "ollama",
      }
    `);
  });

  it("should include inherited exclusions with Ollama predictions when no base block exists", () => {
    const zed = loadZed();
    const editPredictions = {
      provider: "ollama",
      ollama: { api_url: "http://127.0.0.1:11434", model: "qwen2.5-coder:1.5b-base" },
    };
    const result = zed._getZedSettings({}, { is_prebuilt_config: false, editPredictions });

    expect(result.edit_predictions.disabled_globs).toMatchInlineSnapshot(`
      [
        "...",
      ]
    `);
  });
});

// ---- _buildZedAgentServersBlock: external ACP agents ----
//
// Zed's `CustomAgentServerSettings` is an internally-tagged enum (`#[serde(tag = "type")]`),
// so every entry MUST carry an explicit snake_case `type`. Agents that speak ACP natively
// (`opencode acp`, `copilot --acp`) map to `custom`; Claude Code has no ACP mode of its own,
// so it maps to Zed's built-in `claude-acp` registry id with a `CLAUDE_CODE_EXECUTABLE`
// override pointing at our install instead of the copy Zed vendors.

describe("Zed personal instructions deployment", () => {
  /**
   * Runs the real Zed setup with local discovery and writes stubbed, returning managed-instruction calls.
   * @param {boolean} configExists - Whether the Zed config directory should be discoverable.
   * @returns {Promise<{shared: number, personal: number}>} Instruction deployment call counts.
   */
  async function runZedSetup(configExists) {
    const configDir = "/mock/home/.config/zed";
    const calls = { shared: 0, personal: 0 };
    const zed = loadZed();

    zed.is_os_ubuntu = true;
    zed.pathExists = (candidate) => configExists && candidate === configDir;
    zed.readJson = async (segments) => (segments[0].includes("zed-keys") ? [] : {});
    zed.readSyTheme = async () => ({});
    zed.getOllamaProviderInputs = async () => [];
    zed.getLmStudioProviderInputs = async () => [];
    zed.getAutocompleteProvider = async () => null;
    zed.getAcpAgentInputs = async () => [];
    zed.loadSharedMcpServerSnapshot = async () => ({ servers: {}, names: [] });
    zed._readExistingZedContextServersBlock = async () => ({});
    zed._readExistingZedLspBlock = async () => null;
    zed.shouldInstallCustomTheme = () => false;
    zed.backupConfigFile = async () => {};
    zed.writeJson = async () => {};
    zed.writeBuildArtifact = async () => {};
    zed.deploySharedLLMInstructions = async () => {
      calls.shared++;
    };
    zed._doZedInstructionsWork = async (targetDir) => {
      expect(targetDir).toBe(configDir);
      calls.personal++;
    };

    await zed.doWork();
    return calls;
  }

  it("deploys instructions only when the Zed config directory already exists", async () => {
    await expect(runZedSetup(false)).resolves.toMatchInlineSnapshot(`
      {
        "personal": 0,
        "shared": 0,
      }
    `);
    await expect(runZedSetup(true)).resolves.toMatchInlineSnapshot(`
      {
        "personal": 1,
        "shared": 1,
      }
    `);
  });
});

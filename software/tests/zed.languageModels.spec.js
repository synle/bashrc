/** Tests for zed.js helpers (keymap resolution, terminal-context mirroring). */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import vm from "vm";
import { parse } from "jsonc-parser";
import { getIndexFunction, expandSourceMarkers } from "./setup.js";

const clone = getIndexFunction("clone");

// --- Load zed.js (with every SOURCE marker \u2014 editor.common.js + llm-common.js \u2014 inlined) ---
const zedRaw = fs.readFileSync("software/scripts/advanced/zed.js", "utf-8");
const zedSource = expandSourceMarkers(zedRaw);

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
    // llm-common.js helpers \u2014 inlined via SOURCE; mock the ip-address.config lookup so the
    // sourced module's top-level evaluation doesn't try to hit the real filesystem.
    // 192.0.2.45 is RFC 5737 TEST-NET-1 (documentation range) \u2014 the real address is declared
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

// --- Generated reload keybindings ---

describe.each([
  { platform: "macOS", isMac: true, chord: "cmd-shift-r" },
  { platform: "Linux/Windows", isMac: false, chord: "alt-shift-r" },
])("generated $platform reload keybindings", ({ isMac, chord }) => {
  it("uses the documented file reload action for global and mirrored shortcuts", () => {
    const source = parse(fs.readFileSync("software/scripts/advanced/zed-keys.common.jsonc", "utf8"));
    const result = loadZed()._getZedKeymap(source, isMac);
    const globalBindings = result.find((entry) => !entry.context).bindings;
    const terminalBindings = result.filter((entry) => entry.context === "Terminal").map((entry) => entry.bindings);

    expect({
      f5: globalBindings.f5,
      reloadChord: globalBindings[chord],
      terminalReload: Object.assign({}, ...terminalBindings)[chord],
    }).toMatchInlineSnapshot(`
      {
        "f5": "editor::ReloadFile",
        "reloadChord": "editor::ReloadFile",
        "terminalReload": "editor::ReloadFile",
      }
    `);
  });
});

describe.each([
  { platform: "macOS", isMac: true, modifier: "cmd" },
  { platform: "Linux/Windows", isMac: false, modifier: "alt" },
])("generated $platform editor-only shortcuts", ({ isMac, modifier }) => {
  it("binds bookmarks, branch comparison, and indentation folding outside Terminal", () => {
    const source = parse(fs.readFileSync("software/scripts/advanced/zed-keys.common.jsonc", "utf8"));
    const keymap = loadZed()._getZedKeymap(source, isMac);
    const editorBindings = keymap.find((entry) => entry.context === "Editor").bindings;
    const terminalBindings = keymap.find((entry) => entry.context === "Terminal").bindings;

    expect(editorBindings).toEqual({
      [`${modifier}-b`]: "editor::ToggleBookmark",
      [`${modifier}-shift-b`]: "project_bookmarks::Toggle",
      [`${modifier}-ctrl-shift-g`]: "git_panel::CompareAgainstBase",
      [`${modifier}-ctrl-,`]: "editor::FoldAtCurrentIndentationLevel",
    });
    expect(terminalBindings).not.toHaveProperty(`${modifier}-b`);
    expect(terminalBindings).not.toHaveProperty(`${modifier}-shift-b`);
    expect(terminalBindings).not.toHaveProperty(`${modifier}-ctrl-shift-g`);
    expect(terminalBindings).not.toHaveProperty(`${modifier}-ctrl-,`);
  });
});

// --- _getZedKeymap: OS_KEY substitution ---

describe("_getZedKeymap > OS_KEY substitution", () => {
  it("should substitute OS_KEY -> alt on Windows/Linux", () => {
    const zed = loadZed();
    const result = zed._getZedKeymap([{ bindings: { "OS_KEY-\\": "workspace::ToggleLeftDock" } }], false);
    expect(result[0].bindings).toMatchInlineSnapshot(`
      {
        "alt-\\": "workspace::ToggleLeftDock",
      }
    `);
  });

  it("should substitute OS_KEY -> cmd on macOS", () => {
    const zed = loadZed();
    const result = zed._getZedKeymap([{ bindings: { "OS_KEY-\\": "workspace::ToggleLeftDock" } }], true);
    expect(result[0].bindings).toMatchInlineSnapshot(`
      {
        "cmd-\\": "workspace::ToggleLeftDock",
      }
    `);
  });
});

// --- _getZedKeymap: terminal-context mirroring ---

describe("_getZedKeymap > terminal-context mirroring", () => {
  it("should mirror alt- bindings into a Terminal-context entry on Linux/Windows", () => {
    const zed = loadZed();
    const result = zed._getZedKeymap(
      [
        {
          bindings: {
            "OS_KEY-\\": "workspace::ToggleLeftDock",
            "OS_KEY-|": "workspace::ToggleRightDock",
            "ctrl-`": "terminal_panel::Toggle",
            f5: "editor::ReloadFile",
          },
        },
      ],
      false,
    );
    // Original entry resolved.
    expect(result[0].context).toBeUndefined();
    // Mirror entry appended.
    const mirror = result.find((e) => e.context === "Terminal");
    expect(mirror).toBeDefined();
    // Only OS-modifier bindings are in the mirror \u2014 ctrl-` and f5 are NOT.
    expect(mirror.bindings).toEqual({
      "alt-\\": "workspace::ToggleLeftDock",
      "alt-|": "workspace::ToggleRightDock",
    });
  });

  it("should mirror cmd- bindings into a Terminal-context entry on macOS", () => {
    const zed = loadZed();
    const result = zed._getZedKeymap(
      [{ bindings: { "OS_KEY-\\": "workspace::ToggleLeftDock", "ctrl-`": "terminal_panel::Toggle" } }],
      true,
    );
    const mirror = result.find((e) => e.context === "Terminal");
    expect(mirror.bindings).toMatchInlineSnapshot(`
      {
        "cmd-\\": "workspace::ToggleLeftDock",
      }
    `);
  });

  it("should mirror compound chords containing the OS modifier (ctrl-alt-X)", () => {
    const zed = loadZed();
    const result = zed._getZedKeymap([{ bindings: { "ctrl-OS_KEY-|": "editor::ToggleSoftWrap" } }], false);
    const mirror = result.find((e) => e.context === "Terminal");
    // ctrl-alt-| has alt as a token in the chord \u2014 should be mirrored.
    expect(mirror.bindings).toMatchInlineSnapshot(`
      {
        "ctrl-alt-|": "editor::ToggleSoftWrap",
      }
    `);
  });

  it("should NOT mirror bindings without the OS modifier", () => {
    const zed = loadZed();
    const result = zed._getZedKeymap(
      [{ bindings: { "ctrl-`": "terminal_panel::Toggle", f5: "editor::ReloadFile", "ctrl-shift-p": "command_palette::Toggle" } }],
      false,
    );
    // No OS-modifier bindings \u2014 no Terminal entry should be appended.
    const mirror = result.find((e) => e.context === "Terminal");
    expect(mirror).toBeUndefined();
  });

  it("should NOT match prefixes that share letters (e.g. `command-x` is not `cmd-x`)", () => {
    const zed = loadZed();
    const result = zed._getZedKeymap([{ bindings: { "command-x": "fake::Action" } }], true);
    const mirror = result.find((e) => e.context === "Terminal");
    expect(mirror).toBeUndefined();
  });

  it("should leave entries with an existing context untouched (do not duplicate)", () => {
    const zed = loadZed();
    const result = zed._getZedKeymap(
      [
        { context: "Editor", bindings: { "OS_KEY-d": "editor::DuplicateLine" } },
        { bindings: { "OS_KEY-\\": "workspace::ToggleLeftDock" } },
      ],
      false,
    );
    // The Editor-context entry stays untouched.
    expect(result[0]).toEqual({ context: "Editor", bindings: { "alt-d": "editor::DuplicateLine" } });
    // Only the no-context binding is mirrored \u2014 the Editor one is not.
    const mirror = result.find((e) => e.context === "Terminal");
    expect(mirror.bindings).toMatchInlineSnapshot(`
      {
        "alt-\\": "workspace::ToggleLeftDock",
      }
    `);
    expect(mirror.bindings).not.toHaveProperty("alt-d");
  });

  it("should not append a Terminal entry when the input has no OS-modifier bindings", () => {
    const zed = loadZed();
    const result = zed._getZedKeymap([{ bindings: { f5: "editor::ReloadFile" } }], false);
    expect((result).length).toMatchInlineSnapshot(`1`);
    expect(result[0].context).toBeUndefined();
  });
});

// --- _buildZedLanguageModelsBlock: Ollama provider pre-registration ---
//
// New signature (post-DRY refactor against llm-common.js's getOllamaProviderInputs):
//   _buildZedLanguageModelsBlock(providers) where each provider is
//   { id, name, baseURL, models: [{name}] }. Local provider is identified by
//   baseURL containing "127.0.0.1"; everything else is treated as remote.

/**
 * Helper: builds a getOllamaProviderInputs-shaped provider entry for tests.
 * @param {string} host - The host portion (e.g. "127.0.0.1", or "192.0.2.45" standing in
 *   for the OLLAMA_REMOTE host whose real address lives in
 *   `software/metadata/ip-address.config`).
 * @param {string[]} modelNames - Model names to embed.
 * @returns {{id: string, name: string, baseURL: string, models: Array<{name: string}>}}
 */

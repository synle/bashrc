/** Verifies OpenCode 2 native CLI settings and the V1 TUI-config cleanup. */
import fs from "fs";
import path from "path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fetchResponses, fileSystem, getIndexFunction, loadScriptHelpers, mockExecCommands, mockFsExistence } from "./setup.js";

/** Fixture configuration home with spaces to exercise path handling. */
const HOME = "/mock/home with spaces";
/** OpenCode 2 global terminal-client settings. */
const CLI_PATH = `${HOME}/.config/opencode/cli.json`;
/** V1 terminal-client file used only for one-time preference migration. */
const LEGACY_PATH = `${HOME}/.config/opencode/tui.json`;
/** Shared LLM root fixture used by the installed PR ledger. */
const LLM_ROOT = "/mock/home/_extra/ai_llm";

beforeAll(() => {
  loadScriptHelpers("software/scripts/advanced/llm/opencode/setup.js");
});

beforeEach(() => {
  for (const name of ["common", "windows"]) {
    const source = `software/scripts/advanced/llm/opencode/opencode-keys.${name}.jsonc`;
    fileSystem[source] = fs.readFileSync(path.resolve(source), "utf8");
    mockFsExistence[source] = true;
  }
});

describe("OpenCode 2 CLI settings", () => {
  it("deploys the PR ledger sidebar as one bundled module", async () => {
    const bundleSource = path.resolve(".build/pr-ledger-opencode-plugin.mjs");
    const manifestSource = path.resolve(".build/pr-ledger-opencode-plugin.package.json");
    mockFsExistence[bundleSource] = true;
    mockFsExistence[manifestSource] = true;
    fileSystem[bundleSource] = 'Plugin.define({ id: "sy-pr-ledger-sidebar" });';
    fileSystem[manifestSource] = JSON.stringify(
      {
        name: "sy-pr-ledger-sidebar",
        exports: { "./tui": "./pr-ledger-opencode-plugin.mjs" },
      },
      null,
      2,
    );
    await getIndexFunction("_doOpencodePrLedgerPluginWork")();
    const pluginFolder = path.join(LLM_ROOT, "plugins/sy-pr-ledger-sidebar");
    const packageJson = JSON.parse(fileSystem[path.join(pluginFolder, "package.json")]);
    const deployedFiles = Object.keys(fileSystem)
      .filter((filePath) => filePath.startsWith(`${pluginFolder}${path.sep}`))
      .map((filePath) => path.basename(filePath))
      .sort();

    expect(packageJson.exports["./tui"]).toBe("./pr-ledger-opencode-plugin.mjs");
    expect(deployedFiles).toMatchInlineSnapshot(`
      [
        "package.json",
        "pr-ledger-opencode-plugin.mjs",
      ]
    `);
  });

  it("downloads generated plugin files when local build outputs are absent", async () => {
    const getRawUrl = getIndexFunction("getGitHubRawUrl");
    const bundleSource = ".build/pr-ledger-opencode-plugin.mjs";
    const manifestSource = ".build/pr-ledger-opencode-plugin.package.json";
    fetchResponses[getRawUrl(bundleSource)] = 'Plugin.define({ id: "sy-pr-ledger-sidebar" });';
    fetchResponses[getRawUrl(manifestSource)] = JSON.stringify(
      {
        name: "sy-pr-ledger-sidebar",
        exports: { "./tui": "./pr-ledger-opencode-plugin.mjs" },
      },
      null,
      2,
    );

    await getIndexFunction("_doOpencodePrLedgerPluginWork")();

    const pluginFolder = path.join(LLM_ROOT, "plugins/sy-pr-ledger-sidebar");
    expect(JSON.parse(fileSystem[path.join(pluginFolder, "package.json")]).exports["./tui"]).toBe("./pr-ledger-opencode-plugin.mjs");
    expect(
      Object.keys(fileSystem)
        .filter((filePath) => filePath.startsWith(`${pluginFolder}${path.sep}`))
        .map((filePath) => path.basename(filePath))
        .sort(),
    ).toMatchInlineSnapshot(`
      [
        "package.json",
        "pr-ledger-opencode-plugin.mjs",
      ]
    `);
  });

  it("removes only old managed sidebar source modules", async () => {
    const bundleSource = path.resolve(".build/pr-ledger-opencode-plugin.mjs");
    const manifestSource = path.resolve(".build/pr-ledger-opencode-plugin.package.json");
    mockFsExistence[bundleSource] = true;
    mockFsExistence[manifestSource] = true;
    fileSystem[bundleSource] = 'Plugin.define({ id: "sy-pr-ledger-sidebar" });';
    fileSystem[manifestSource] = JSON.stringify(
      {
        name: "sy-pr-ledger-sidebar",
        exports: { "./tui": "./pr-ledger-opencode-plugin.mjs" },
      },
      null,
      2,
    );
    const pluginFolder = path.join(LLM_ROOT, "plugins/sy-pr-ledger-sidebar");
    const staleFiles = [
      ["model.mjs", "Sy-managed PR ledger sidebar model"],
      ["status.cjs", "Shared PR status labels"],
      ["status.common.cjs", "Shared PR status labels and logic"],
      ["tui.tsx", "Sy-managed PR ledger sidebar"],
    ];
    for (const [name, marker] of staleFiles) {
      const target = path.join(pluginFolder, name);
      fileSystem[target] = marker;
      mockFsExistence[target] = true;
    }

    await getIndexFunction("_doOpencodePrLedgerPluginWork")();

    expect(mockExecCommands.filter((command) => command.startsWith("rm -f ")).map((command) => command.slice(7, -1)))
      .toMatchInlineSnapshot(`
      [
        "/mock/home/_extra/ai_llm/plugins/sy-pr-ledger-sidebar/model.mjs",
        "/mock/home/_extra/ai_llm/plugins/sy-pr-ledger-sidebar/status.cjs",
        "/mock/home/_extra/ai_llm/plugins/sy-pr-ledger-sidebar/status.common.cjs",
        "/mock/home/_extra/ai_llm/plugins/sy-pr-ledger-sidebar/tui.tsx",
      ]
    `);
  });

  it("keeps existing plugin files unchanged when an old target is unowned", async () => {
    const bundleSource = path.resolve(".build/pr-ledger-opencode-plugin.mjs");
    const manifestSource = path.resolve(".build/pr-ledger-opencode-plugin.package.json");
    mockFsExistence[bundleSource] = true;
    mockFsExistence[manifestSource] = true;
    fileSystem[bundleSource] = 'Plugin.define({ id: "sy-pr-ledger-sidebar" });';
    fileSystem[manifestSource] = JSON.stringify(
      {
        name: "sy-pr-ledger-sidebar",
        exports: { "./tui": "./pr-ledger-opencode-plugin.mjs" },
      },
      null,
      2,
    );
    const pluginFolder = path.join(LLM_ROOT, "plugins/sy-pr-ledger-sidebar");
    const unownedTarget = path.join(pluginFolder, "model.mjs");
    fileSystem[unownedTarget] = "user-owned plugin module";
    mockFsExistence[unownedTarget] = true;

    await expect(getIndexFunction("_doOpencodePrLedgerPluginWork")()).rejects.toThrow("not managed: model.mjs");

    expect(fileSystem).not.toHaveProperty(path.join(pluginFolder, "package.json"));
    expect(fileSystem[unownedTarget]).toBe("user-owned plugin module");
    expect(mockExecCommands.filter((command) => command.startsWith("rm -f "))).toEqual([]);
  });

  it("writes V2 schema, settings, and native keybind identifiers", async () => {
    await getIndexFunction("_writeOpencodeCliConfig")(HOME, false);
    const config = JSON.parse(fileSystem[CLI_PATH]);

    expect({
      schema: config.$schema,
      theme: config.theme.name,
      paste: config.prompt.paste,
      imagePreview: config.prompt.image_preview,
      sidebar: config.session.sidebar,
      managedLedgerPlugin: config.plugins.find((entry) => entry?.package === path.join(LLM_ROOT, "plugins/sy-pr-ledger-sidebar")),
      scrollbar: config.session.scrollbar,
      transcriptImagePreview: config.session.image_preview,
      thinking: config.session.thinking,
      tps: config.session.tps,
      verbosity: config.session.verbosity,
      permissions: config.session.permissions,
      markdown: config.session.markdown,
      diffWrap: config.diffs.wrap,
      diffSingle: config.diffs.single,
      highlights: config.highlights,
      tabMode: config.tabs.mode,
      tabIndicators: config.tabs.indicators,
      editor: config.keybinds["prompt.editor"],
      transcriptStart: config.keybinds["session.first"],
    }).toMatchInlineSnapshot(`
      {
        "diffSingle": false,
        "diffWrap": "word",
        "editor": "ctrl+g,ctrl+x",
        "highlights": false,
        "imagePreview": true,
        "managedLedgerPlugin": {
          "options": {
            "ledgerCommand": "/mock/home/.local/bin/pr_ledger",
            "ledgerRoot": "/mock/home/_extra/ai_llm",
            "listPrsCommand": "/mock/home/.local/bin/list_prs",
          },
          "package": "/mock/home/_extra/ai_llm/plugins/sy-pr-ledger-sidebar",
        },
        "markdown": "rendered",
        "paste": "compact",
        "permissions": "autoaccept",
        "schema": "https://opencode.ai/v2/cli.json",
        "scrollbar": true,
        "sidebar": "auto",
        "tabIndicators": "status",
        "tabMode": "off",
        "theme": "sy",
        "thinking": "hide",
        "tps": false,
        "transcriptImagePreview": true,
        "transcriptStart": "ctrl+home,ctrl+alt+shift+g",
        "verbosity": "low",
      }
    `);
    expect(config.keybinds).not.toHaveProperty("editor_open");
    expect(config).not.toHaveProperty("diff_style");
  });

  it("migrates user theme and unrelated keybinds, then backs up and retires tui.json", async () => {
    mockFsExistence[LEGACY_PATH] = true;
    fileSystem[LEGACY_PATH] = JSON.stringify({
      theme: "foreign",
      keybinds: { model_list: "f4", input_buffer_home: "ctrl+home" },
    });

    await getIndexFunction("_writeOpencodeCliConfig")(HOME, false);

    const config = JSON.parse(fileSystem[CLI_PATH]);
    expect(config.theme.name).toBe("foreign");
    expect(config.keybinds.model_list).toBe("f4");
    expect(config.keybinds["input.buffer.home"]).toBe("super+home");
    expect(fileSystem).not.toHaveProperty(LEGACY_PATH);
    expect(fileSystem).toHaveProperty(`${LEGACY_PATH}.bak_original`);
  });

  it("preserves unrelated V2 settings and stays byte-stable on reruns", async () => {
    fileSystem[CLI_PATH] = JSON.stringify({
      plugins: ["user-plugin"],
      session: { image_preview: false },
      tabs: { mode: "on" },
      userPreference: 0,
    });
    await getIndexFunction("_writeOpencodeCliConfig")(HOME, false);
    const first = fileSystem[CLI_PATH];
    const config = JSON.parse(first);
    expect(config.plugins[0]).toBe("user-plugin");
    expect(config.plugins).toHaveLength(2);
    expect(config.session.image_preview).toBe(true);
    expect(config.tabs.mode).toBe("off");
    expect(config.userPreference).toBe(0);

    await getIndexFunction("_writeOpencodeCliConfig")(HOME, false);
    expect(fileSystem[CLI_PATH]).toBe(first);
  });

  it("rejects malformed plugin settings before writing", async () => {
    fileSystem[CLI_PATH] = JSON.stringify({ plugins: "not-an-array" });
    const before = fileSystem[CLI_PATH];
    await expect(getIndexFunction("_writeOpencodeCliConfig")(HOME, false)).rejects.toThrow("OpenCode CLI plugins must be an array");
    expect(fileSystem[CLI_PATH]).toBe(before);
  });
});

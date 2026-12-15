/** Verifies OpenCode 2 native CLI settings and the V1 TUI-config cleanup. */
import fs from "fs";
import path from "path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fileSystem, getIndexFunction, loadScriptHelpers, mockFsExistence } from "./setup.js";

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
  it("deploys the managed PR ledger sidebar into the shared plugin root", async () => {
    const sourceFolder = "software/scripts/advanced/llm/opencode/pr-ledger-sidebar";
    for (const name of ["package.json", "model.mjs", "tui.tsx"]) {
      const source = path.resolve(sourceFolder, name);
      fileSystem[source] = fs.readFileSync(source, "utf8");
      mockFsExistence[source] = true;
    }
    await getIndexFunction("_doOpencodePrLedgerPluginWork")();
    const pluginFolder = path.join(LLM_ROOT, "plugins/sy-pr-ledger-sidebar");
    expect(JSON.parse(fileSystem[path.join(pluginFolder, "package.json")]).name).toBe("sy-pr-ledger-sidebar");
    expect(fileSystem[path.join(pluginFolder, "model.mjs")]).toContain("Sy-managed PR ledger sidebar model");
    expect(fileSystem[path.join(pluginFolder, "tui.tsx")]).toContain("Sy-managed PR ledger sidebar");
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

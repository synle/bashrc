import fs from "fs";
import { beforeAll, describe, expect, it } from "vitest";
import { fileSystem, getIndexFunction, loadScriptHelpers } from "./setup.js";

/** Fixture configuration home for the OpenCode global plugin folder. */
const HOME = "/mock/home with spaces";
/** Generated plugin bundle required by OpenCode setup. */
const BUNDLE_SOURCE = ".build/pr-ledger-opencode-plugin.mjs";
/** Source manifest copied beside the generated bundle. */
const MANIFEST_SOURCE = "software/scripts/advanced/llm/opencode/pr-ledger-sidebar/package.json";
/** Global folder registered in OpenCode v1's TUI plugin list. */
const PLUGIN_FOLDER = `${HOME}/.config/opencode/plugins/sy-pr-ledger-sidebar`;
/** OpenCode TUI configuration written by the deployment seam. */
const TUI_PATH = `${HOME}/.config/opencode/tui.json`;

beforeAll(() => {
  loadScriptHelpers("software/scripts/advanced/llm/opencode/setup.js");
});

/** Provides the generated artifact and package manifest through the sandboxed file system.
 * @param {string} [bundle] Generated plugin bytes.
 * @returns {void} Seeds only source inputs needed by OpenCode setup.
 */
function seedSidebarPackage(bundle = "// AUTO-GENERATED - DO NOT EDIT export default {};") {
  fileSystem[BUNDLE_SOURCE] = bundle;
  fileSystem[MANIFEST_SOURCE] = fs.readFileSync(MANIFEST_SOURCE, "utf8");
}

describe("OpenCode v1 PR Ledger sidebar deployment", () => {
  it("builds the v1 TUI module export that OpenCode validates", () => {
    const bundle = fs.readFileSync(BUNDLE_SOURCE, "utf8");

    expect(bundle).toContain('id: "sy-pr-ledger-sidebar"');
    expect(bundle).toContain("async tui(api, options = {})");
    expect(bundle).not.toContain("Plugin.define");
  });

  it("installs the generated package and registers it without dropping user plugins", async () => {
    seedSidebarPackage();
    fileSystem[TUI_PATH] = JSON.stringify({ plugin: ["foreign-plugin", "sy-ui-preferences.mjs"], keep: true });

    await getIndexFunction("_writeOpencodeTuiConfig")(HOME, false);

    const config = JSON.parse(fileSystem[TUI_PATH]);
    const manifest = JSON.parse(fileSystem[`${PLUGIN_FOLDER}/package.json`]);
    expect({
      plugin: config.plugin,
      keep: config.keep,
      packageName: manifest.name,
      tuiExport: manifest.exports["./tui"],
      bundle: fileSystem[`${PLUGIN_FOLDER}/pr-ledger-opencode-plugin.mjs`],
    }).toMatchInlineSnapshot(`
      {
        "bundle": "// AUTO-GENERATED - DO NOT EDIT export default {};",
        "keep": true,
        "packageName": "sy-pr-ledger-sidebar",
        "plugin": [
          "foreign-plugin",
          "sy-ui-preferences.mjs",
          "/mock/home with spaces/.config/opencode/sy-ui-preferences.mjs",
          "/mock/home with spaces/.config/opencode/plugins/sy-pr-ledger-sidebar",
        ],
        "tuiExport": "./pr-ledger-opencode-plugin.mjs",
      }
    `);
  });

  it("keeps the package and registration stable across repeated setup", async () => {
    seedSidebarPackage();

    await getIndexFunction("_writeOpencodeTuiConfig")(HOME, false);
    const config = fileSystem[TUI_PATH];
    const bundle = fileSystem[`${PLUGIN_FOLDER}/pr-ledger-opencode-plugin.mjs`];
    await getIndexFunction("_writeOpencodeTuiConfig")(HOME, false);

    expect(fileSystem[TUI_PATH]).toBe(config);
    expect(fileSystem[`${PLUGIN_FOLDER}/pr-ledger-opencode-plugin.mjs`]).toBe(bundle);
    expect(JSON.parse(fileSystem[TUI_PATH]).plugin).toEqual([
      `${HOME}/.config/opencode/sy-ui-preferences.mjs`,
      PLUGIN_FOLDER,
    ]);
  });

  it("fails before writing config when the generated plugin bundle is missing", async () => {
    fileSystem[MANIFEST_SOURCE] = fs.readFileSync(MANIFEST_SOURCE, "utf8");
    fileSystem[TUI_PATH] = JSON.stringify({ plugin: ["foreign-plugin"] });

    await expect(getIndexFunction("_writeOpencodeTuiConfig")(HOME, false)).rejects.toThrow(
      "Generated OpenCode PR Ledger plugin bundle is missing or invalid",
    );
    expect(fileSystem[TUI_PATH]).toBe(JSON.stringify({ plugin: ["foreign-plugin"] }));
    expect(fileSystem).not.toHaveProperty(`${PLUGIN_FOLDER}/pr-ledger-opencode-plugin.mjs`);
  });
});

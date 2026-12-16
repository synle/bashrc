import { beforeAll, describe, expect, it } from "vitest";
import {
  fetchResponses,
  fileSystem,
  getIndexConstant,
  getIndexFunction,
  loadScriptHelpers,
  mockExecCommands,
  mockFsExistence,
} from "./setup.js";

beforeAll(() => {
  loadScriptHelpers("software/scripts/git-functions.js");
});

describe("generated Git command payloads", () => {
  it("maps the built PR commands to their existing executable names", () => {
    const payloads = getIndexConstant("GIT_FUNCTION_PAYLOADS")
      .filter(({ source }) => source.startsWith(".build/"))
      .map(({ source, command }) => ({ source, command }));

    expect(payloads).toMatchInlineSnapshot(`
      [
        {
          "command": "pr_ledger",
          "source": ".build/pr-ledger.js",
        },
        {
          "command": "list_prs",
          "source": ".build/pr-list.js",
        },
      ]
    `);
  });

  it("prefers local bundles when both local and raw copies exist", async () => {
    const getRawUrl = getIndexFunction("getGitHubRawUrl");
    const ledgerSource = ".build/pr-ledger.js";
    const listSource = ".build/pr-list.js";
    fileSystem[ledgerSource] = "AUTO-GENERATED - DO NOT EDIT local-ledger";
    fileSystem[listSource] = "AUTO-GENERATED - DO NOT EDIT local-list";
    mockFsExistence[ledgerSource] = true;
    mockFsExistence[listSource] = true;
    fetchResponses[getRawUrl(ledgerSource)] = "AUTO-GENERATED - DO NOT EDIT remote-ledger";
    fetchResponses[getRawUrl(listSource)] = "AUTO-GENERATED - DO NOT EDIT remote-list";

    const payloads = await getIndexFunction("_loadGeneratedGitPayloads")();

    expect([...payloads.entries()]).toMatchInlineSnapshot(`
      [
        [
          ".build/pr-ledger.js",
          "AUTO-GENERATED - DO NOT EDIT local-ledger",
        ],
        [
          ".build/pr-list.js",
          "AUTO-GENERATED - DO NOT EDIT local-list",
        ],
      ]
    `);
  });

  it("loads committed raw copies when local build files are absent", async () => {
    const getRawUrl = getIndexFunction("getGitHubRawUrl");
    const ledgerSource = ".build/pr-ledger.js";
    const listSource = ".build/pr-list.js";
    fetchResponses[getRawUrl(ledgerSource)] = "AUTO-GENERATED - DO NOT EDIT remote-ledger";
    fetchResponses[getRawUrl(listSource)] = "AUTO-GENERATED - DO NOT EDIT remote-list";

    const payloads = await getIndexFunction("_loadGeneratedGitPayloads")();

    expect([...payloads.entries()]).toMatchInlineSnapshot(`
      [
        [
          ".build/pr-ledger.js",
          "AUTO-GENERATED - DO NOT EDIT remote-ledger",
        ],
        [
          ".build/pr-list.js",
          "AUTO-GENERATED - DO NOT EDIT remote-list",
        ],
      ]
    `);
  });

  it("stops before installation when local and raw generated commands are absent", async () => {
    await expect(getIndexFunction("doWork")()).rejects.toThrow("Generated command is missing or invalid: .build/pr-ledger.js");

    expect(mockExecCommands).toEqual([]);
    expect(fileSystem).not.toHaveProperty("/mock/home/.local/bin/pr_ledger");
    expect(fileSystem).not.toHaveProperty("/mock/home/.local/bin/list_prs");
  });
});

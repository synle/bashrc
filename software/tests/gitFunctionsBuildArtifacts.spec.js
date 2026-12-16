import { beforeAll, describe, expect, it } from "vitest";
import { fileSystem, getIndexConstant, getIndexFunction, loadScriptHelpers, mockExecCommands } from "./setup.js";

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

  it("stops before installation when a generated PR command is missing", async () => {
    await expect(getIndexFunction("doWork")()).rejects.toThrow("Missing generated command .build/pr-ledger.js");

    expect(mockExecCommands).toEqual([]);
    expect(fileSystem).not.toHaveProperty("/mock/home/.local/bin/pr_ledger");
    expect(fileSystem).not.toHaveProperty("/mock/home/.local/bin/list_prs");
  });
});

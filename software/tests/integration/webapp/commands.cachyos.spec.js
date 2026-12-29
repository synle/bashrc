/** Real browser coverage for the dedicated CachyOS setup command. */
import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { commandBrowser, selectCommand } from "./commands.helpers.js";

/** Shared bootstrap source shown by the CachyOS setup tab. */
const SETUP_SCRIPT_PATH = "software/bootstrap/setup.sh";

/** Pin the displayed bootstrap source to this checkout. */
const browser = commandBrowser([SETUP_SCRIPT_PATH]);

describe("command snapshots", () => {
  it("Setup CachyOS shows only the shared bootstrap script", async () => {
    const source = readFileSync(SETUP_SCRIPT_PATH, "utf8").trim();
    const { blocks, errors } = await selectCommand(browser.page, "command-option-setup-cachyos", [SETUP_SCRIPT_PATH]);

    expect(blocks.map((block) => block.title)).toMatchInlineSnapshot(`
      [
        "software/bootstrap/setup.sh",
      ]
    `);
    expect(errors).toMatchInlineSnapshot(`[]`);
    await expect(browser.page.$eval("#mainBodyContainer .prism-code-block", (node) => node.textContent)).resolves.toBe(source);
  });
});

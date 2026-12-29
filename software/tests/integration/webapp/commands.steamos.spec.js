/** Real browser coverage for the dedicated SteamOS setup command. */
import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { commandBrowser, selectCommand } from "./commands.helpers.js";

/** SteamOS manual setup source shown by its setup tab. */
const STEAMOS_SETUP_PATH = "software/scripts/steamos/setup.bash";

/** Pin the SteamOS setup source to the checked-out revision. */
const browser = commandBrowser([STEAMOS_SETUP_PATH]);

describe("command snapshots", () => {
  it("Setup Steamos shows only the manual setup script", async () => {
    const source = readFileSync(STEAMOS_SETUP_PATH, "utf8").trim();
    const { blocks, errors } = await selectCommand(browser.page, "command-option-setup-steamos", [STEAMOS_SETUP_PATH]);

    expect(browser.requestErrors).toEqual([]);
    expect(blocks.map((block) => block.title)).toMatchInlineSnapshot(`
      [
        "software/scripts/steamos/setup.bash",
      ]
    `);
    expect(errors).toMatchInlineSnapshot(`[]`);
    await browser.page.$eval(".codeBlockShowMore", (toggle) => toggle.click());
    await expect.poll(() => browser.page.$eval(".prism-code-block", (node) => node.textContent), { timeout: 10000 }).toBe(source);
  }, 90000);
});

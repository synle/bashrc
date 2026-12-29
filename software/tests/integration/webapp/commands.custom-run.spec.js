/** Real browser fingerprints for the Test Custom Run command and every direct body child. */
import { describe, expect, it } from "vitest";
import { APP_DATA_SOURCE_PATHS, commandBrowser, selectCommand } from "./commands.helpers.js";

/** A dedicated browser session prevents command state leaking across spec files. */
const browser = commandBrowser(APP_DATA_SOURCE_PATHS);

describe("command snapshots", () => {
  it("Test Custom Run keeps its current block titles, content, links, and count", async () => {
    const { blocks, errors } = await selectCommand(browser.page, "command-option-test-custom-run");
    expect(browser.requestErrors).toEqual([]);
    expect(errors).toMatchInlineSnapshot(`[]`);
    // The options hash tracks script-list.config; inspect inventory changes before refreshing it.
    expect(blocks).toMatchInlineSnapshot(`
      [
        {
          "hash": "75dfc0d1a977ff3f454e58e48164b07e",
          "title": "RUN MODE",
        },
        {
          "hash": "01e8ea407ad941d723cd70cdbb6b9887",
          "title": "SCRIPTS TO RUN",
        },
        {
          "hash": "5316e5d887944f5c2d0d6aafde66e725",
          "title": "scriptToRunOptions",
        },
        {
          "hash": "b635fe9b8bc7f174e4d98742480d412e",
          "title": "OS TYPE",
        },
        {
          "hash": "151fc230a57ac85c9e1e79ec28df3f30",
          "title": "This is meant for Windows. Your system is detected as a different OS.",
        },
        {
          "hash": "1f7597de977db5d14c3c93465faf5b62",
          "title": "Output",
        },
      ]
    `);
  }, 90000);
});

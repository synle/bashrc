/** Real browser coverage for the disabled Mingw64 setup option. */
import { describe, expect, it } from "vitest";
import { commandBrowser } from "./commands.helpers.js";

/** A dedicated browser session prevents navigation state leaking across spec files. */
const browser = commandBrowser();

describe("command snapshots", () => {
  it("keeps Setup Mingw64 disabled when all options are shown", async () => {
    await browser.page.click('[data-testid="navigation-options-toggle"]');
    const isDisabled = await browser.page.$eval('button[data-nav-idx="command-option-setup-mingw64"]', (button) => button.disabled);

    expect(isDisabled).toBe(true);
  });
});

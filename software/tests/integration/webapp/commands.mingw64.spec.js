/** Real browser coverage for the visually unsupported but selectable Mingw64 setup option. */
import { describe, expect, it } from "vitest";
import { commandBrowser } from "./commands.helpers.js";

/** A dedicated browser session prevents navigation state leaking across spec files. */
const browser = commandBrowser();

describe("command snapshots", () => {
  it("marks Setup Mingw64 unsupported without blocking selection", async () => {
    await browser.page.click('[data-testid="navigation-options-toggle"]');
    const route = "command-option-setup-mingw64";
    const selector = `button[data-nav-idx="${route}"]`;
    const state = await browser.page.$eval(selector, (button) => ({
      disabled: button.disabled,
      unsupported: button.dataset.unsupported,
      opacity: getComputedStyle(button).opacity,
      cursor: getComputedStyle(button).cursor,
    }));

    expect(state).toEqual({ disabled: false, unsupported: "true", opacity: "0.72", cursor: "pointer" });
    await browser.page.click(selector);
    await browser.page.waitForFunction(
      (selectedRoute) => document.querySelector("#topNavigationContainer button.selected")?.dataset.navIdx === selectedRoute,
      {},
      route,
    );
  });
});

/** Ordered navigation follows the explicit browser platform rather than the test runner host. */
import { describe, expect, it } from "vitest";
import { COMMAND_SELECTOR, commandBrowser } from "./commands.helpers.js";

/** Existing shared browser fixture pins Linux before application code loads. */
const browser = commandBrowser();

describe("platform-specific navigation", () => {
  it("shows eight options by default and reveals the rest in order", async () => {
    const firstOptions = await browser.page.$$eval(COMMAND_SELECTOR, (buttons) => buttons.map((button) => button.textContent.trim()));
    expect(firstOptions).toMatchInlineSnapshot(`
      [
        "Setup Ubuntu",
        "Setup Windows",
        "Setup Mac",
        "Setup Redhat",
        "Setup Arch Linux",
        "Setup Steamos",
        "Setup Android",
        "Setup Chromeos",
        "Setup Mingw64",
        "Setup WSL",
        "TV - FireTV",
        "Setup Lightweight Profile",
        "Setup Etc Hosts",
        "Test Full Run live",
        "Test Custom Run",
      ]
    `);

    await browser.page.click('[data-testid="navigation-options-toggle"]');
    const allOptions = await browser.page.$$eval(COMMAND_SELECTOR, (buttons) =>
      buttons.map((button) => ({ label: button.textContent.trim(), route: button.dataset.navIdx, disabled: button.disabled })),
    );
    expect(allOptions).toMatchInlineSnapshot(`
      [
        {
          "disabled": false,
          "label": "Setup Ubuntu",
          "route": "command-option-setup-ubuntu",
        },
        {
          "disabled": false,
          "label": "Setup Windows",
          "route": "command-option-setup-windows",
        },
        {
          "disabled": false,
          "label": "Setup Mac",
          "route": "command-option-setup-mac",
        },
        {
          "disabled": false,
          "label": "Setup CachyOS",
          "route": "command-option-setup-cachyos",
        },
        {
          "disabled": false,
          "label": "Setup Steamos",
          "route": "command-option-setup-steamos",
        },
        {
          "disabled": false,
          "label": "Setup Android",
          "route": "command-option-setup-android",
        },
        {
          "disabled": false,
          "label": "Setup Chromeos",
          "route": "command-option-setup-chromeos",
        },
        {
          "disabled": false,
          "label": "Setup Fire TV",
          "route": "command-option-tv---firetv",
        },
        {
          "disabled": false,
          "label": "Setup Redhat",
          "route": "command-option-setup-redhat",
        },
        {
          "disabled": false,
          "label": "Setup Arch Linux",
          "route": "command-option-setup-arch-linux",
        },
        {
          "disabled": false,
          "label": "Setup WSL",
          "route": "command-option-setup-wsl",
        },
        {
          "disabled": false,
          "label": "Setup Etc Hosts",
          "route": "command-option-setup-etc-hosts",
        },
        {
          "disabled": true,
          "label": "Setup Mingw64",
          "route": "command-option-setup-mingw64",
        },
        {
          "disabled": false,
          "label": "Setup Lightweight Profile",
          "route": "command-option-setup-lightweight-profile",
        },
        {
          "disabled": false,
          "label": "Test Full Run live",
          "route": "command-option-test-full-run-live",
        },
        {
          "disabled": false,
          "label": "Test Custom Run",
          "route": "command-option-test-custom-run",
        },
      ]
    `);

    await browser.page.click('[data-testid="navigation-options-toggle"]');
    const collapsedOptions = await browser.page.$$eval(COMMAND_SELECTOR, (buttons) => buttons.map((button) => button.textContent.trim()));
    expect(collapsedOptions).toEqual(firstOptions);
    await expect(browser.page.$eval('[data-testid="navigation-options-toggle"]', (button) => button.textContent.trim())).resolves.toBe(
      "Show All Items",
    );
  });
});

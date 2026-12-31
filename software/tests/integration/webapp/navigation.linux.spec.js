/** Ordered navigation follows the explicit browser platform rather than the test runner host. */
import { describe, expect, it } from "vitest";
import { COMMAND_SELECTOR, commandBrowser } from "./commands.helpers.js";

/** Existing shared browser fixture pins Linux before application code loads. */
const browser = commandBrowser();

describe("platform-specific navigation", () => {
  it("shows eight options by default and reveals the rest in order", async () => {
    await browser.page.evaluate(() => {
      localStorage.removeItem("lastSelectedNavigationOption");
      window.history.replaceState(null, "", window.location.pathname);
    });
    await browser.page.reload({ waitUntil: "networkidle0" });
    const firstOptions = await browser.page.$$eval(COMMAND_SELECTOR, (buttons) => buttons.map((button) => button.textContent.trim()));
    expect(firstOptions).toMatchInlineSnapshot(`
      [
        "Setup Ubuntu",
        "Setup Windows",
        "Setup Mac",
        "Setup CachyOS",
        "Setup Steamos",
        "Setup Android",
        "Setup Chromeos",
        "Setup Fire TV",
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

  it("remembers the selected option and moves it first without duplicating it", async () => {
    const selectedRoute = "command-option-setup-cachyos";
    await browser.page.evaluate(() => localStorage.removeItem("lastSelectedNavigationOption"));
    await browser.page.reload({ waitUntil: "networkidle0" });
    await browser.page.click('[data-testid="navigation-options-toggle"]');
    const originalRoutes = await browser.page.$$eval(COMMAND_SELECTOR, (buttons) => buttons.map((button) => button.dataset.navIdx));

    await browser.page.evaluate(() => localStorage.setItem("lastSelectedNavigationOption", "not-a-navigation-route"));
    await browser.page.reload({ waitUntil: "networkidle0" });
    await browser.page.click('[data-testid="navigation-options-toggle"]');
    const routesWithInvalidPreference = await browser.page.$$eval(COMMAND_SELECTOR, (buttons) =>
      buttons.map((button) => button.dataset.navIdx),
    );
    expect(routesWithInvalidPreference).toEqual(originalRoutes);

    await browser.page.click(`${COMMAND_SELECTOR}[data-nav-idx="${selectedRoute}"]`);
    expect(await browser.page.evaluate(() => localStorage.getItem("lastSelectedNavigationOption"))).toBe(selectedRoute);
    await browser.page.waitForFunction(
      (route) => document.querySelector("#topNavigationContainer button[data-nav-idx]")?.dataset.navIdx === route,
      {},
      selectedRoute,
    );
    const selectedRoutes = await browser.page.$$eval(COMMAND_SELECTOR, (buttons) => buttons.map((button) => button.dataset.navIdx));
    expect(selectedRoutes).toMatchInlineSnapshot(`
      [
        "command-option-setup-cachyos",
        "command-option-setup-ubuntu",
        "command-option-setup-chromeos",
        "command-option-tv---firetv",
        "command-option-setup-redhat",
        "command-option-setup-arch-linux",
        "command-option-setup-etc-hosts",
        "command-option-setup-lightweight-profile",
        "command-option-test-full-run-live",
        "command-option-test-custom-run",
        "command-option-setup-windows",
        "command-option-setup-mac",
        "command-option-setup-android",
        "command-option-setup-mingw64",
      ]
    `);

    await browser.page.reload({ waitUntil: "networkidle0" });
    await browser.page.click('[data-testid="navigation-options-toggle"]');
    const reloadedRoutes = await browser.page.$$eval(COMMAND_SELECTOR, (buttons) => buttons.map((button) => button.dataset.navIdx));
    expect(reloadedRoutes).toEqual(selectedRoutes);
    expect(reloadedRoutes.filter((route) => route === selectedRoute)).toHaveLength(1);
  });

  it("marks Windows as unsupported on Linux but still opens its setup notes", async () => {
    const windowsRoute = "command-option-setup-windows";
    const windowsButton = `${COMMAND_SELECTOR}[data-nav-idx="${windowsRoute}"]`;
    const state = await browser.page.$eval(windowsButton, (button) => ({
      disabled: button.disabled,
      unsupported: button.dataset.unsupported,
    }));
    expect(state).toEqual({ disabled: false, unsupported: "true" });

    await browser.page.click(windowsButton);
    await browser.page.waitForFunction(
      (message) => document.querySelector("#mainBodyContainer h3.text-error")?.textContent === message,
      {},
      "This is meant for Windows. Your system is detected as a different OS.",
    );
  });
});

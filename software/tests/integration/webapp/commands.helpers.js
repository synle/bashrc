/** Real-browser command snapshots with deterministic platform and settled rendered content. */
import { afterAll, beforeAll, expect } from "vitest";
import { readFileSync } from "fs";
import puppeteer from "puppeteer";
import { createHash } from "crypto";
import { WEBAPP_URL } from "./urls.js";

/** Maximum time for navigation, asynchronous source downloads, and browser cleanup. */
const BROWSER_TIMEOUT = 60000;
/** App data used by command snapshots that must come from this checkout instead of mutable GitHub HEAD. */
export const APP_DATA_SOURCE_PATHS = [
  "software/bootstrap/setup.sh",
  "software/metadata/script-list.config",
  "package.json",
  "software/metadata/presets.jsonc",
];
/** Top-level command controls; nested form buttons must not enter the command inventory. */
export const COMMAND_SELECTOR = "#topNavigationContainer > .nav-radio-group > button[data-nav-idx]";

/**
 * Register a private browser lifecycle with checkout-pinned data, a fixed Linux platform, and a fixed viewport.
 * @param {string[]} [sourcePaths=[]] Additional repo-relative source files to serve from this checkout.
 * @returns {{page: import("puppeteer").Page | undefined, requestErrors: string[]}} Page, plus request-interception errors.
 * @throws {Error} When a selected source file cannot be read or Puppeteer setup fails.
 * @sideEffects Launches a browser and intercepts selected raw GitHub requests.
 */
export function commandBrowser(sourcePaths = []) {
  const state = { page: undefined, requestErrors: [] };
  const localSources = new Map(sourcePaths.map((sourcePath) => [sourcePath, ""]));
  let browser;
  beforeAll(async () => {
    for (const sourcePath of localSources.keys()) localSources.set(sourcePath, readFileSync(sourcePath, "utf8"));
    browser = await puppeteer.launch({ headless: "new", args: ["--no-sandbox"] });
    state.page = await browser.newPage();
    await state.page.setViewport({ width: 1280, height: 900 });
    await state.page.evaluateOnNewDocument(() => Object.defineProperty(navigator, "platform", { get: () => "Linux x86_64" }));
    await state.page.setRequestInterception(true);
    state.page.on("request", (request) => {
      const requestUrl = new URL(request.url());
      const sourcePath =
        requestUrl.hostname === "raw.githubusercontent.com"
          ? [...localSources.keys()].find((candidate) => requestUrl.pathname.endsWith(`/${candidate}`))
          : undefined;
      const response = sourcePath
        ? request.respond({
            status: 200,
            contentType: "text/plain",
            headers: { "access-control-allow-origin": "*" },
            body: localSources.get(sourcePath),
          })
        : request.continue();
      response.catch((error) => state.requestErrors.push(error.message));
    });
    await state.page.goto(new URL("#command-option-setup-mac", WEBAPP_URL).href, { waitUntil: "networkidle0", timeout: BROWSER_TIMEOUT });
    await state.page.waitForSelector(COMMAND_SELECTOR, { timeout: BROWSER_TIMEOUT });
  }, BROWSER_TIMEOUT);
  afterAll(async () => {
    if (browser) await browser.close();
  }, BROWSER_TIMEOUT);
  return state;
}

/**
 * Observe direct body children, retaining content while normalizing generated-artifact build dates and hidden-line counts.
 * @param {import("puppeteer").Page} page - The actual application page.
 * @param {string[]} [lineCountTitles=[]] Additional exact source titles whose formatter-sensitive hidden-line counts are metadata.
 * @returns {Promise<{blocks: object[], errors: string[], empty: string[]}>} Visible fingerprints and explicit loading/error observations.
 * @throws {Error} When browser DOM evaluation fails.
 */
export async function readCommand(page, lineCountTitles = []) {
  const observed = await page.$eval("#mainBodyContainer", (container) => {
    const children = [...container.children];
    return {
      blocks: children.map((child) => {
        const text = child.innerText.trim();
        const banner = child.querySelector(".codeBlockBanner > div:first-child");
        const title =
          banner?.textContent.trim() || child.id || (child.classList.contains("link-group") ? "link-group" : text.split("\n")[0]);
        if (child.classList.contains("link-group")) {
          return {
            title,
            links: [...child.querySelectorAll("a")].map((link) => ({ title: link.innerText.trim(), hash: link.getAttribute("href") })),
          };
        }
        return { title, text };
      }),
      errors: [...container.querySelectorAll(".codeBlockWrapper .text-error")].map((node) => node.innerText.trim()),
      empty: [...container.querySelectorAll(".codeBlockWrapper")]
        .filter((node) => !node.querySelector(".text-error") && !node.querySelector(".prism-code-block")?.textContent.trim())
        .map((node) => node.querySelector(".codeBlockBanner > div:first-child")?.textContent.trim()),
    };
  });
  return {
    ...observed,
    blocks: observed.blocks.map((block) => {
      if ("links" in block) return block;
      // Build dates belong only to generated assets; source line counts require explicit caller opt-in.
      const generated = /^(?:profile_bashrc_[a-z_]+\.sh$|\.build\/)/.test(block.title);
      let text = block.text;
      if (generated) {
        text = text.replace(/^((?:#|\/\/) AUTO-GENERATED - DO NOT EDIT) \[\d{4}-\d{2}-\d{2}\]$/m, "$1 [<build-date>]");
      }
      if (generated || lineCountTitles.includes(block.title)) {
        text = text.replace(/Show More \(\d+ more lines?\)/g, "Show More (<line-count> more lines)");
      }
      return { title: block.title, hash: createHash("md5").update(text).digest("hex") };
    }),
  };
}

/**
 * Expand navigation when needed, then select one command and wait until downloads and rendered fingerprints settle.
 * @param {import("puppeteer").Page} page - Private browser page.
 * @param {string} command - Literal data-nav-idx of the command to select.
 * @param {string[]} [lineCountTitles=[]] Exact additional source titles whose hidden-line count metadata is normalized.
 * @returns {Promise<{blocks: object[], errors: string[], empty: string[]}>} Settled observations; assertions reject empty bodies and unfinished code blocks.
 * @throws {Error} When browser operations fail or content does not settle; removes temporary request listeners before rejection.
 */
export async function selectCommand(page, command, lineCountTitles = []) {
  const pending = new Set();
  const started = (request) => pending.add(request);
  const finished = (request) => pending.delete(request);
  page.on("request", started);
  page.on("requestfinished", finished);
  page.on("requestfailed", finished);
  try {
    const commandIsVisible = await page.$$eval(
      COMMAND_SELECTOR,
      (buttons, target) => buttons.some((button) => button.dataset.navIdx === target),
      command,
    );
    if (!commandIsVisible) await page.click('[data-testid="navigation-options-toggle"]');
    await page.click(`${COMMAND_SELECTOR}[data-nav-idx="${command}"]`);
    await page.waitForFunction(
      (id) => document.querySelector("#topNavigationContainer button.selected")?.getAttribute("data-nav-idx") === id,
      { timeout: BROWSER_TIMEOUT },
      command,
    );
    let previous;
    await expect
      .poll(
        async () => {
          const current = await readCommand(page, lineCountTitles);
          const fingerprint = JSON.stringify(current);
          const settled = pending.size === 0 && current.empty.length === 0 && current.blocks.length > 0 && fingerprint === previous;
          previous = fingerprint;
          return settled;
        },
        { timeout: BROWSER_TIMEOUT, interval: 200 },
      )
      .toBe(true);
    const result = await readCommand(page, lineCountTitles);
    expect(result.empty).toEqual([]);
    return result;
  } finally {
    page.off("request", started);
    page.off("requestfinished", finished);
    page.off("requestfailed", finished);
  }
}

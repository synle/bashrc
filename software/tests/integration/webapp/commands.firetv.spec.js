/** Real browser fingerprints for the Setup Fire TV command and every direct body child. */
import { describe, expect, it } from "vitest";
import { commandBrowser, selectCommand } from "./commands.helpers.js";

/** A dedicated browser session prevents command state leaking across spec files. */
const browser = commandBrowser();

describe("command snapshots", () => {
  it("Setup Fire TV keeps its current block titles, content, links, and count", async () => {
    const { blocks, errors } = await selectCommand(browser.page, "command-option-tv---firetv");
    expect(errors).toMatchInlineSnapshot(`[]`);
    // Hashes fingerprint live-fetched rendered source; legitimate source changes can make this snapshot stale.
    // For hash-only failures, inspect the changed source first; do not accept unexpected content, links, or UI changes.
    // Refresh: npm run test:integration:local -- --update=all software/tests/integration/webapp/commands.firetv.spec.js
    // Verify: npm run test:integration:local -- software/tests/integration/webapp/commands.firetv.spec.js
    // Review every snapshot change; a different hash alone does not prove that the new output is correct.
    expect(blocks).toMatchInlineSnapshot(`
      [
        {
          "hash": "65975eb32b71d96f23211bd449953e9a",
          "title": "docs/android/android-tv-fire.sh",
        },
        {
          "hash": "754a91d7dbb85222f518e8c706fa3ec9",
          "title": "docs/android/android-tv-fire.debloat.sh",
        },
        {
          "hash": "8f336c3e45f05e5222eb8a7634cca0ea",
          "title": "docs/android/android-tv-fire.restore.sh",
        },
      ]
    `);
  }, 90000);
});

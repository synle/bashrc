/** Real browser fingerprints for the Setup Android command and every direct body child. */
import { describe, expect, it } from "vitest";
import { APP_DATA_SOURCE_PATHS, commandBrowser, selectCommand } from "./commands.helpers.js";

/** Pin Android command sources to the checked-out revision. */
const browser = commandBrowser([
  ...APP_DATA_SOURCE_PATHS,
  "docs/android/android-mobile.debloat.sh",
  "docs/android/android-mobile.restore.sh",
  "docs/android/android-mobile.sh",
  "docs/android/sponsorblock.json",
  "docs/android/rvx-youtube-video.txt",
  "docs/android/rvx-youtube-music.txt",
]);

describe("command snapshots", () => {
  it("Setup Android keeps its current block titles, content, links, and count", async () => {
    const { blocks, errors } = await selectCommand(browser.page, "command-option-setup-android");
    expect(browser.requestErrors).toEqual([]);
    expect(errors).toMatchInlineSnapshot(`[]`);
    // Hashes fingerprint checked-out rendered source; legitimate source changes can make this snapshot stale.
    // For hash-only failures, inspect the changed source first; do not accept unexpected content, links, or UI changes.
    // Refresh: npm run test:integration:local -- --update=all software/tests/integration/webapp/commands.android.spec.js
    // Verify: npm run test:integration:local -- software/tests/integration/webapp/commands.android.spec.js
    // Review every snapshot change; a different hash alone does not prove that the new output is correct.
    expect(blocks).toMatchInlineSnapshot(`
      [
        {
          "hash": "65636dea1baae0d36b17505f70bf3903",
          "title": "This is meant for Android. Your system is detected as a different OS.",
        },
        {
          "hash": "8a9089acc4c542727e43734581c5ad35",
          "title": "software/bootstrap/setup.sh",
        },
        {
          "hash": "356bdb11d7b753fef263b743c93d318d",
          "title": "docs/android/android-mobile.debloat.sh",
        },
        {
          "hash": "e8518775e6acf2cb7f7563ba462691da",
          "title": "docs/android/android-mobile.restore.sh",
        },
        {
          "hash": "cdb4c5fdb8151ca4bcf53e78f7c15e6e",
          "title": "docs/android/android-mobile.sh",
        },
        {
          "hash": "94d83862edede417a2c58712e6f75a49",
          "title": "docs/android/sponsorblock.json",
        },
        {
          "hash": "0507e2e833b3b15c6d06a70cfc1e62ec",
          "title": "docs/android/rvx-youtube-video.txt",
        },
        {
          "hash": "bee15e6227d7b093a9e77a9a3e562ecb",
          "title": "docs/android/rvx-youtube-music.txt",
        },
        {
          "hash": "aaf23bb2ba77d651f678364eee226da1",
          "title": "ANDROID APPLICATIONS",
        },
        {
          "links": [
            {
              "hash": "https://vanced.to/gmscore-microg",
              "title": "MICROG",
            },
            {
              "hash": "https://vanced.to/revanced-google-photos",
              "title": "GOOGLE PHOTO",
            },
            {
              "hash": "https://vanced.to/revanced-youtube-extended",
              "title": "YOUTUBE",
            },
            {
              "hash": "https://vanced.to/revanced-youtube-music-extended",
              "title": "YOUTUBE MUSIC",
            },
            {
              "hash": "https://vanced.to/revanced-google-news",
              "title": "GOOGLE NEWS",
            },
            {
              "hash": "https://teslacoilapps.com/tesladirect/download.pl?packageName=com.teslacoilsw.launcherclientproxy&betaType=public",
              "title": "NOVA COMPANION",
            },
          ],
          "title": "link-group",
        },
        {
          "hash": "0a62790019b8e711ab5f7ae0235264e4",
          "title": "ANDROID EMULATORS — HIGH-END",
        },
        {
          "hash": "e65b2de19ac5bbcc8fb6a2d7ea7b55cf",
          "title": "Nintendo Switch - Eden Emulator / Sudachi",
        },
        {
          "hash": "fe1db510f8cca6df3a96ddcadd3fde0c",
          "title": "ANDROID EMULATORS — LOW-TO-MID RANGE",
        },
        {
          "hash": "5715434cd7f8c0c10649fd67d29919b0",
          "title": "Nintendo GameCube & Wii - Dolphin",
        },
      ]
    `);
  }, 90000);
});

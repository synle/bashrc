/** uBlock Lite config generation from the canonical host whitelist. */
import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import vm from "vm";
import { getIndexFunction } from "./setup.js";

/** Production host expansion shared with the hosts-file and blocklist generators. */
const consolidateHosts = getIndexFunction("consolidateHosts");
/** Script that writes the rendered uBlock Lite config. */
const scriptSource = fs.readFileSync("software/scripts/advanced/ublock-lite.js", "utf8");

/**
 * Runs the generator with an isolated whitelist and captures its saved artifact.
 * @param {string[]} hosts - Whitelist source values.
 * @returns {Promise<{targetPath: string, content: string, sourcePath: string}>} Observed write and read paths.
 */
async function runUblockLiteGenerator(hosts) {
  let targetPath = "";
  let content = "";
  let sourcePath = "";
  const context = {
    consolidateHosts,
    log: () => {},
    path,
    readSet: async (strings, ...values) => {
      sourcePath = strings.join("") + values.join("");
      return hosts;
    },
    SY_ROOT_FOLDER: "/mock/home/_extra",
    writeText: async (filePath, fileContent) => {
      targetPath = filePath;
      content = fileContent;
    },
  };

  vm.runInNewContext(scriptSource.replace(/^const /gm, "var "), context);
  await context.doWork();
  return { targetPath, content, sourcePath };
}

describe("uBlock Lite config generation", () => {
  it("writes sorted, expanded whitelist hosts under the shared personal root", async () => {
    const result = await runUblockLiteGenerator(["b.example", "a.example"]);

    expect(result.content).toBe(
      "no filtering:\n  - a.example\n  - b.example\n  - www.a.example\n  - www.b.example\nbasic:\noptimal:\n  - all-urls\ncomplete:\n",
    );
    expect(result.sourcePath).toBe("software/metadata/hosts-whitelisted.config");
    expect(result.targetPath).toBe("/mock/home/_extra/ublock-lite.txt");
  });
});

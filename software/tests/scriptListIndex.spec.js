/** Guards the generated script picker index against non-runnable entries. */
import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

/** Repository root used to launch the standalone index generator. */
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** Production generator path. */
const GENERATOR_PATH = path.join(ROOT_DIR, "software/tools/format-script-indexes.js");
/** Temporary work folders created by this spec. */
const TEMP_FOLDERS = [];

afterEach(() => {
  for (const folder of TEMP_FOLDERS.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
});

describe("script picker index", () => {
  it("includes runnable scripts and excludes helpers, standalone scripts, and tests", () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "script-list-index-"));
    TEMP_FOLDERS.push(folder);
    fs.mkdirSync(path.join(folder, "software/metadata"), { recursive: true });
    const sources = [
      "software/scripts/nested/run.sh",
      "software/scripts/run.js",
      "software/scripts/shared.common.js",
      "software/scripts/refresh.standalone.js",
      "software/scripts/ignored.spec.js",
      "software/tests/ignored.js",
    ];
    for (const source of sources) {
      const file = path.join(folder, source);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, "");
    }

    execFileSync(process.execPath, [GENERATOR_PATH], { cwd: folder, timeout: 5000, stdio: "ignore" });
    const index = fs.readFileSync(path.join(folder, "software/metadata/script-list.config"), "utf8").trim().split("\n");

    expect(index).toMatchInlineSnapshot(`
      [
        "software/scripts/nested/run.sh",
        "software/scripts/run.js",
      ]
    `);
  });
});

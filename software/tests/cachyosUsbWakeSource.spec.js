/** Verify the CachyOS USB wake helper is included through SOURCE expansion. */
import { afterEach, expect, it } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import { fileSystem, getIndexFunction, mockFsExistence } from "./setup.js";

/** USB module and helper inputs consumed by the production SOURCE resolver. */
const SOURCE_FILES = [
  "software/scripts/cachyos/usb-wake.sh",
  "software/bootstrap/common-functions.bash",
  "software/scripts/cachyos/__prompts.common.bash",
  "software/scripts/cachyos/setup/__helpers.bash",
];
/** Production resolver used by readText before Bash bundle emission. */
const resolveSourceIncludes = getIndexFunction("_resolveSourceIncludes");

/** Clear only source fixtures owned by this test. */
afterEach(() => {
  for (const filePath of SOURCE_FILES) {
    delete fileSystem[filePath];
    delete mockFsExistence[filePath];
  }
});

it("inlines the USB disable helper before validating generated shell syntax", async () => {
  for (const filePath of SOURCE_FILES) {
    fileSystem[filePath] = fs.readFileSync(filePath, "utf8");
    mockFsExistence[filePath] = true;
  }

  const modulePath = SOURCE_FILES[0];
  const generatedScript = await resolveSourceIncludes(modulePath, fileSystem[modulePath]);

  expect(generatedScript).toContain("# SOURCE_BEGIN software/scripts/cachyos/setup/__helpers.bash");
  expect(generatedScript).toContain("function disable_cachyos_usb_wake_service()");
  const syntax = spawnSync("/bin/bash", ["-n"], {
    encoding: "utf8",
    env: { ...process.env, BASH_ENV: "", ENV: "" },
    input: generatedScript,
  });
  expect(syntax.status, syntax.stderr).toBe(0);
});

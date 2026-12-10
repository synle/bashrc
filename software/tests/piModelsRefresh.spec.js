/** Verifies Pi model-catalog refresh gating in the file-prompt wrapper. */
import fs from "fs";
import os from "os";
import path from "path";
import { spawnSync } from "child_process";
import { describe, expect, it } from "vitest";

/** Managed Pi wrapper source evaluated in an isolated shell. */
const PROFILE = path.resolve("software/scripts/advanced/llm/pi/pi.profile.bash");

/**
 * Runs Pi's real wrapper against a fixture binary and controlled timestamp gate.
 * @param {boolean} refreshDue - Whether the timestamp fixture reports a due refresh.
 * @param {boolean} failRefresh - Whether the fixture refresh command should fail.
 * @returns {{status: number|null, calls: string[], marked: string}} Exit status and observed wrapper effects.
 */
function runWrapper(refreshDue, failRefresh = false) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "pi-model-refresh-"));
  try {
    const callsFile = path.join(folder, "calls");
    const markedFile = path.join(folder, "marked");
    const promptFile = path.join(folder, "prompt with spaces.md");
    fs.writeFileSync(promptFile, "Inspect this project.");
    fs.writeFileSync(
      path.join(folder, "pi"),
      `#!/bin/bash
if [ "\${1:-}" = update ]; then
  printf '%s\\n' "$*" >> "$PI_CALLS_FILE"
else
  printf '@%s\\n' "\${1##*/}" >> "$PI_CALLS_FILE"
fi
if [ "\${1:-}" = update ] && [ "\${PI_FAIL_REFRESH:-0}" = 1 ]; then exit 17; fi
`,
      { mode: 0o755 },
    );
    const script = [
      "function llm_setup_activate() { return 0; }",
      `function cache_lastrun_due() { [ ${refreshDue ? 0 : 1} -eq 0 ]; }`,
      'function cache_lastrun_mark() { printf "%s\\n" "$1" > "$PI_MARKED_FILE"; }',
      `. ${JSON.stringify(PROFILE)}`,
      'pi "$PI_PROMPT_FILE"',
    ].join("\n");
    const result = spawnSync("/bin/bash", ["--noprofile", "--norc", "-c", script], {
      env: {
        ...process.env,
        PATH: `${folder}:${process.env.PATH}`,
        BASH_ENV: "",
        PI_CALLS_FILE: callsFile,
        PI_MARKED_FILE: markedFile,
        PI_PROMPT_FILE: promptFile,
        PI_FAIL_REFRESH: failRefresh ? "1" : "0",
      },
      encoding: "utf8",
      timeout: 5000,
    });
    return {
      status: result.status,
      calls: fs.existsSync(callsFile) ? fs.readFileSync(callsFile, "utf8").trim().split("\n") : [],
      marked: fs.existsSync(markedFile) ? fs.readFileSync(markedFile, "utf8") : "",
    };
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

describe("Pi model-catalog refresh wrapper", () => {
  it("refreshes and marks the catalog before attaching a readable-file prompt", () => {
    expect(runWrapper(true)).toMatchInlineSnapshot(`
      {
        "calls": [
          "update --models",
          "@prompt with spaces.md",
        ],
        "marked": "pi-models-refresh
      ",
        "status": 0,
      }
    `);
  });

  it("skips refresh while the timestamp is fresh", () => {
    expect(runWrapper(false)).toMatchInlineSnapshot(`
      {
        "calls": [
          "@prompt with spaces.md",
        ],
        "marked": "",
        "status": 0,
      }
    `);
  });

  it("stops before the prompt and leaves the timestamp unmarked when refresh fails", () => {
    expect(runWrapper(true, true)).toMatchInlineSnapshot(`
      {
        "calls": [
          "update --models",
        ],
        "marked": "",
        "status": 17,
      }
    `);
  });
});

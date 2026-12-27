/** Bash contract: both delegations preserve SteamOS identity and bypass selector confirmation. */
import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { extractSetupSection } from "./steamosSetup.sections.js";

/** Actual delegation blocks; exclude unrelated system provisioning. */
const setupSource = fs.readFileSync("software/scripts/steamos/setup.bash", "utf8");
/** Actual startup identity exports, without interactive provisioning. @type {string} */
const platformSource = extractSetupSection(setupSource, "export is_os_steamos=1", "# --- BEGIN - Setup diagnostics ---");
/** Decky installer function and explicit invocation for isolated execution. */
const deckySource =
  extractSetupSection(
    setupSource,
    "# --- BEGIN - Decky Loader + plugins + CSS Loader themes ---",
    "# --- END - Decky Loader + plugins + CSS Loader themes ---",
  ) + "\n_bootstrap_decky_loader_plugins_themes\n";
/** Editor/browser installer block, including its original temporary-folder cleanup. */
const editorSource = extractSetupSection(
  setupSource,
  "# --- BEGIN - Browser Extensions + editors (via the synle/bashrc installer) ---",
  "# --- END - Browser Extensions + editors (via the synle/bashrc installer) ---",
);
/** Test-owned temporary roots, removed even after assertion failure. */
const folders = [];

afterEach(() => {
  for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
});

describe("SteamOS unattended installer delegation (Bash subprocess)", () => {
  it.each([
    ["Decky", deckySource, "--files=software/scripts/decky-and-css-loader.standalone.js"],
    [
      "editors and browser extensions",
      editorSource,
      "--files=url-porter,skippy-ff,software/scripts/advanced/lsp/zed.js,software/scripts/advanced/zed.js,software/scripts/advanced/ghostty.js,tmux,vim-config,vim-jetpack,systemd-resolved-dns.su.js",
    ],
  ])("passes SteamOS identity and --skip-prompt to %s on two consecutive runs", (_name, source, selector) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "steamos-selector-prompt-"));
    folders.push(folder);
    const installer = path.join(folder, "installer.bash");
    const log = path.join(folder, "arguments.log");
    fs.writeFileSync(
      installer,
      '#!/bin/bash\nprintf "platform=%s override=%s\\n" "$is_os_steamos" "$_IS_OS_STEAMOS_OVERRIDE" >> "$CALL_LOG"\nprintf "%s\\n" "$@" >> "$CALL_LOG"\n',
    );
    const result = spawnSync(
      "/bin/bash",
      [
        "-c",
        `
# Replace only the download boundary; execute actual setup commands and installer transport.
function curl() {
  while [ "$#" -gt 0 ]; do
    if [ "$1" = "-o" ]; then
      cp "$FIXTURE_INSTALLER" "$2"
      return $?
    fi
    shift
  done
  return 1
}
function wait() { return 0; }
${platformSource}
${source}
${source}
`,
      ],
      {
        cwd: folder,
        encoding: "utf8",
        timeout: 10000,
        env: {
          ...process.env,
          BASH_ENV: "",
          ENV: "",
          HOME: folder,
          is_os_steamos: "0",
          _IS_OS_STEAMOS_OVERRIDE: "",
          TMPDIR: folder,
          FIXTURE_INSTALLER: installer,
          CALL_LOG: log,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    expect(result.status, result.stderr).toMatchInlineSnapshot(`0`);
    expect(fs.readFileSync(log, "utf8").trim().split("\n")).toEqual([
      "platform=1 override=1",
      "--skip-prompt",
      selector,
      "platform=1 override=1",
      "--skip-prompt",
      selector,
    ]);
    expect(fs.readdirSync(folder).sort()).toMatchInlineSnapshot(`
      [
        "arguments.log",
        "installer.bash",
      ]
    `);
  });
});

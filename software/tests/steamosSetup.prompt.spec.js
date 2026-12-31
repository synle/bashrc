/** Bash contract: the shared installer preserves SteamOS identity and bypasses selector confirmation. */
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
/** Decky helpers used by the shared installer invocation. */
const deckyHelperSource = extractSetupSection(
  setupSource,
  "# --- BEGIN - Decky Loader + plugins + CSS Loader themes ---",
  "# --- END - Decky Loader + plugins + CSS Loader themes ---",
);
/** Editor/browser installer block, which invokes the shared installer once. */
const editorSource = extractSetupSection(
  setupSource,
  "# --- BEGIN - Browser Extensions + editors (via the synle/bashrc installer) ---",
  "# --- END - Browser Extensions + editors (via the synle/bashrc installer) ---",
);
/** Combined setup source, exercised across Decky selection states. */
const sharedSource = `${deckyHelperSource}\n${editorSource}`;
/** Test-owned temporary roots, removed even after assertion failure. */
const folders = [];

afterEach(() => {
  for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
});

describe("SteamOS unattended installer delegation (Bash subprocess)", () => {
  it.each([
    [
      "Decky selected",
      "1",
      "--files=url-porter,skippy-ff,software/scripts/advanced/lsp/zed.js,software/scripts/advanced/zed.js,software/scripts/advanced/ghostty.js,tmux,vim-config,vim-jetpack,systemd-resolved-dns.su.js,~refresh-source.standalone.js,software/scripts/decky-and-css-loader.standalone.js",
      true,
    ],
    [
      "Decky skipped",
      "0",
      "--files=url-porter,skippy-ff,software/scripts/advanced/lsp/zed.js,software/scripts/advanced/zed.js,software/scripts/advanced/ghostty.js,tmux,vim-config,vim-jetpack,systemd-resolved-dns.su.js",
      false,
    ],
  ])("uses one installer and preserves SteamOS identity when Decky is %s", (_label, deckySetup, selector, hasDeckyDebug) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "steamos-selector-prompt-"));
    folders.push(folder);
    const installer = path.join(folder, "installer.bash");
    const log = path.join(folder, "arguments.log");
    const downloadLog = path.join(folder, "downloads.log");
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
  printf '%s\\n' 'shared installer download' >> "$DOWNLOAD_LOG"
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
STEAMOS_DECKY_SETUP_ENABLED=${deckySetup}
shared_installer_failed=0
${sharedSource}
${sharedSource}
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
          DOWNLOAD_LOG: downloadLog,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    expect(result.status, result.stderr).toMatchInlineSnapshot(`0`);
    expect(fs.readFileSync(log, "utf8").trim().split("\n")).toEqual([
      "platform=1 override=1",
      "--skip-prompt",
      "--files=software/scripts/cachyos/emudeck.sh",
      "platform=1 override=1",
      "--skip-prompt",
      selector,
      "platform=1 override=1",
      "--skip-prompt",
      "--files=software/scripts/cachyos/emudeck.sh",
      "platform=1 override=1",
      "--skip-prompt",
      selector,
    ]);
    expect(fs.readFileSync(downloadLog, "utf8")).toBe("shared installer download\nshared installer download\n");
    expect(
      fs
        .readdirSync(folder)
        .filter((entry) => entry !== "Desktop")
        .sort(),
    ).toMatchInlineSnapshot(`
      [
        "arguments.log",
        "downloads.log",
        "installer.bash",
      ]
    `);
    expect(fs.existsSync(path.join(folder, "Desktop", "debug-logs"))).toBe(hasDeckyDebug);
  });
});

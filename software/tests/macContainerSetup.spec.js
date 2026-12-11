/** Verify macOS container package selection without changing installed applications. */
import { describe, it, expect } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "fs";
import { spawnSync } from "child_process";
import { tmpdir } from "os";
import { join } from "path";

/** Runs the Ghostty cask selection block with isolated cask and brew state.
 * @param {string} installedCasks - Newline-separated installed cask names.
 * @param {number} brewStatus - Exit status returned by the mocked brew command.
 * @returns {{status: number, stdout: string, stderr: string, brewLog: string}} Shell result and captured brew log.
 */
function runGhosttyInstallBlock(installedCasks, brewStatus = 0) {
  const setup = readFileSync(new URL("../scripts/mac/_full-setup.sh", import.meta.url), "utf8");
  const ghosttySetup = setup.split("# --- Ghostty stable cask ---")[1].split("# --- End Ghostty stable cask ---")[0];
  const tempFolder = mkdtempSync(join(tmpdir(), "ghostty-cask-"));
  const shellSetup = [
    'function _brewPackageInstalled() { printf \'%s\\n\' "$1" | grep -qxF "$2"; }',
    'function brew() { printf \'%s\\n\' "$*"; return "${BREW_STATUS:-0}"; }',
    "function installBrewPackage() { printf 'FOREGROUND|%s\\n' \"$*\"; }",
    "function installBrewPackageInBackground() { printf 'BACKGROUND|%s\\n' \"$*\"; }",
    ghosttySetup,
  ].join("\n");

  try {
    const result = spawnSync("/bin/bash", ["--noprofile", "--norc", "-c", shellSetup], {
      encoding: "utf8",
      env: {
        PATH: "/usr/bin:/bin",
        BASHRC_TEMP_DIR: tempFolder,
        BREW_STATUS: String(brewStatus),
        _BREW_INSTALLED_CASKS: installedCasks,
      },
    });
    const brewLogPath = join(tempFolder, "fullsetup.log");
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      brewLog: existsSync(brewLogPath) ? readFileSync(brewLogPath, "utf8") : "",
    };
  } finally {
    rmSync(tempFolder, { recursive: true, force: true });
  }
}

describe("macOS container setup", () => {
  it("queues OrbStack instead of Docker Desktop in macOS setup", () => {
    const setup = readFileSync(new URL("../scripts/mac/_full-setup.sh", import.meta.url), "utf8");
    const guiPackages = setup
      .split("# --- GUI apps (skip if already present in /Applications or brew cask cache) ---")[1]
      .split("# --- Shell Setup (default shell) ---")[0];
    const result = spawnSync(
      "/bin/bash",
      ["--noprofile", "--norc", "-p", "-c", `function installBrewPackageInBackground() { printf '%s\\n' "$*"; }\n${guiPackages}`],
      { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } },
    );
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toContain("--cask --app=OrbStack.app orbstack\n");
    expect(result.stdout).not.toContain("Docker.app");
    expect(result.stderr).toMatchInlineSnapshot(`""`);
  });

  it("replaces an installed Ghostty tip cask with stable", () => {
    const result = runGhosttyInstallBlock("ghostty@tip");

    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "FOREGROUND|--cask --app=Ghostty.app ghostty
      "
    `);
    expect(result.brewLog).toMatchInlineSnapshot(`
      "uninstall --cask --force ghostty@tip
      "
    `);
  });

  it("queues the stable Ghostty cask when tip is absent", () => {
    const result = runGhosttyInstallBlock("ghostty");

    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "BACKGROUND|--cask --app=Ghostty.app ghostty
      "
    `);
    expect(result.brewLog).toMatchInlineSnapshot(`""`);
  });

  it("stops stable installation when tip removal fails", () => {
    const result = runGhosttyInstallBlock("ghostty@tip", 1);

    expect(result.status).toMatchInlineSnapshot(`1`);
    expect(result.stderr).toContain("Ghostty tip cask uninstall failed; stable cask was not installed.");
    expect(result.stdout).not.toContain("FOREGROUND|");
    expect(result.stdout).not.toContain("BACKGROUND|");
  });
});

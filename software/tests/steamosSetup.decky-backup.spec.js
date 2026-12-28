import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

/** SteamOS setup source used to exercise its actual Bash flag and cleanup blocks. */
const setupSource = fs.readFileSync("software/scripts/steamos/setup.bash", "utf8");
/** Flag defaults and validation, isolated from the interactive installer prompts. */
const backupFlagSource = setupSource.slice(
  setupSource.indexOf('if [ -n "${STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP+x}" ]; then'),
  setupSource.indexOf('\nif prompt_yes_no "Update system packages and Flatpak apps/runtimes?"'),
);
/** Backup preparation helper used before Decky work. */
const backupHelperSource = setupSource.slice(
  setupSource.indexOf("function _prepare_decky_plugins_backup_from_desktop()"),
  setupSource.indexOf("\n# --- END - Decky logging and plugin cleanup ---"),
);
/** Failure gate that prevents Decky clearing and installation after unsafe preparation. */
const backupFailureGateSource = setupSource.slice(
  setupSource.indexOf("if ! _prepare_decky_plugins_backup_from_desktop; then"),
  setupSource.indexOf("\n# Run editor, browser, and optional Decky scripts through one shared installer download."),
);
/** Fixture homes owned by this spec. */
const homes = [];

/** Create an isolated home with a real Desktop folder.
 * @returns {string} Test-owned home path.
 */
function createHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "steamos-decky-backup-"));
  homes.push(home);
  fs.mkdirSync(path.join(home, "Desktop"));
  return home;
}

/** Run a Bash fixture with the provided home and optional flag overrides.
 * @param {string} source - Bash source to execute.
 * @param {string} home - Test-owned home path.
 * @param {object} flags - Optional cleanup and export flag values.
 * @returns {import("child_process").SpawnSyncReturns<string>} Bash process result.
 */
function runBash(source, home, flags = {}) {
  return spawnSync("/bin/bash", ["-c", source], {
    encoding: "utf8",
    timeout: 15000,
    env: { ...process.env, HOME: home, ...flags },
  });
}

afterEach(() => {
  for (const home of homes.splice(0)) fs.rmSync(home, { recursive: true, force: true });
});

describe("SteamOS Decky Desktop backup flags", () => {
  it.each([
    ["default values", {}, "0\n1\n0"],
    ["explicit canonical values", { STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP: "1", STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP: "0" }, "1\n0\n1"],
    ["legacy fallback values", { DO_DECKY_PLUGINS_BACKUP_TO_DESKTOP: "1", CLEAR_DECKY_PLUGINS_BACKUP_FROM_DESKTOP: "0" }, "1\n0\n1"],
    [
      "canonical values over legacy values",
      {
        STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP: "0",
        DO_DECKY_PLUGINS_BACKUP_TO_DESKTOP: "1",
        STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP: "1",
        CLEAR_DECKY_PLUGINS_BACKUP_FROM_DESKTOP: "0",
      },
      "0\n1\n0",
    ],
  ])("uses %s", (_label, overrides, expected) => {
    const env = { ...process.env };
    delete env.STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP;
    delete env.STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP;
    delete env.DO_DECKY_PLUGINS_BACKUP_TO_DESKTOP;
    delete env.CLEAR_DECKY_PLUGINS_BACKUP_FROM_DESKTOP;
    Object.assign(env, overrides);
    const result = spawnSync(
      "/bin/bash",
      [
        "-c",
        `${backupFlagSource}\nprintf '%s\\n' "$STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP" "$STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP" "$DO_DECKY_PLUGINS_BACKUP_TO_DESKTOP"`,
      ],
      { encoding: "utf8", timeout: 15000, env },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim()).toBe(expected);
  });

  it("rejects values outside the boolean contract", () => {
    const env = { ...process.env, STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP: "true" };
    delete env.STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP;
    const result = spawnSync("/bin/bash", ["-c", backupFlagSource], { encoding: "utf8", timeout: 15000, env });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("expected 0 or 1");
  });

  it("clears visible and hidden entries but retains the folder when export is enabled", () => {
    const home = createHome();
    const backup = path.join(home, "Desktop/decky");
    fs.mkdirSync(path.join(backup, "nested"), { recursive: true });
    fs.writeFileSync(path.join(backup, "nested/archive.zip"), "old");
    fs.writeFileSync(path.join(backup, ".hidden"), "old");
    const result = runBash(`${backupHelperSource}\n_prepare_decky_plugins_backup_from_desktop`, home, {
      STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP: "1",
      STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP: "1",
    });
    expect(result.status, result.stderr).toBe(0);
    expect(fs.readdirSync(backup)).toEqual([]);
    expect(fs.statSync(backup).isDirectory()).toBe(true);
  });

  it("removes the cleared backup folder when export is disabled", () => {
    const home = createHome();
    const backup = path.join(home, "Desktop/decky");
    fs.mkdirSync(backup);
    fs.writeFileSync(path.join(backup, "old.zip"), "old");
    const result = runBash(`${backupHelperSource}\n_prepare_decky_plugins_backup_from_desktop`, home, {
      STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP: "1",
      STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP: "0",
    });
    expect(result.status, result.stderr).toBe(0);
    expect(fs.existsSync(backup)).toBe(false);
  });

  it("removes an already empty folder when export is disabled", () => {
    const home = createHome();
    const backup = path.join(home, "Desktop/decky");
    fs.mkdirSync(backup);
    const result = runBash(`${backupHelperSource}\n_prepare_decky_plugins_backup_from_desktop`, home, {
      STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP: "0",
      STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP: "0",
    });
    expect(result.status, result.stderr).toBe(0);
    expect(fs.existsSync(backup)).toBe(false);
  });

  it("preserves nonempty backup contents when cleanup and export are disabled", () => {
    const home = createHome();
    const backup = path.join(home, "Desktop/decky");
    fs.mkdirSync(backup);
    fs.writeFileSync(path.join(backup, "keep.zip"), "keep");
    const result = runBash(`${backupHelperSource}\n_prepare_decky_plugins_backup_from_desktop`, home, {
      STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP: "0",
      STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP: "0",
    });
    expect(result.status, result.stderr).toBe(0);
    expect(fs.readFileSync(path.join(backup, "keep.zip"), "utf8")).toBe("keep");
  });

  it("refuses a symlinked backup folder and skips Decky work", () => {
    const home = createHome();
    const outside = path.join(home, "outside");
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "keep.zip"), "keep");
    fs.symlinkSync(outside, path.join(home, "Desktop/decky"));
    const result = runBash(
      `${backupHelperSource}\nfunction _clear_decky_plugins() { printf '%s\\n' called > "$HOME/clear-called"; }\nSTEAMOS_DECKY_SETUP_ENABLED=1\nSTEAMOS_DECKY_CLEAR_PLUGINS_DEPLOYED=1\nshared_installer_failed=0\n${backupFailureGateSource}\nprintf '%s\\n' "$STEAMOS_DECKY_SETUP_ENABLED" "$STEAMOS_DECKY_CLEAR_PLUGINS_DEPLOYED" "$shared_installer_failed"`,
      home,
      { STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP: "1", STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP: "0" },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim()).toBe("0\n0\n1");
    expect(fs.readFileSync(path.join(outside, "keep.zip"), "utf8")).toBe("keep");
    expect(fs.existsSync(path.join(home, "clear-called"))).toBe(false);
  });
});

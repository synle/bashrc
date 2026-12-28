/** CachyOS package and application setup with isolated package and download commands. */
import { afterEach, expect, it } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

/** Absolute path to the CachyOS full-setup script. */
const SCRIPT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../scripts/cachyos/_full-setup.sh");
/** Temporary fixture roots owned by this suite. */
const roots = [];

/** Remove only the temporary fixture roots created by this suite. */
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

/**
 * Create fake package, Flatpak, and download commands for one setup run.
 * @param {object} options - Optional command results and GUI mode.
 * @returns {{ home: string, log: string, env: NodeJS.ProcessEnv }} Isolated setup fixture.
 */
function createFixture(options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cachyos-setup-"));
  roots.push(root);
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  const temp = path.join(root, "temp");
  const log = path.join(root, "commands.log");
  fs.mkdirSync(home);
  fs.mkdirSync(bin);
  fs.mkdirSync(temp);

  const writeCommand = (name, content) => {
    const commandPath = path.join(bin, name);
    fs.writeFileSync(commandPath, content);
    fs.chmodSync(commandPath, 0o755);
  };

  if (options.pacmanAvailable !== false) {
    writeCommand(
      "pacman",
      '#!/bin/sh\nprintf \'pacman|%s\\n\' "$*" >> "$COMMAND_LOG"\nif [ "$1" = \'-Qq\' ]; then printf \'%s\\n\' "${INSTALLED_PACKAGES:-}"; exit 0; fi\nif [ "$1" = \'-Sy\' ]; then exit "${PACMAN_SYNC_STATUS:-0}"; fi\nexit "${PACMAN_INSTALL_STATUS:-0}"\n',
    );
  }
  writeCommand("sudo", '#!/bin/sh\nexec "$@"\n');
  writeCommand("flatpak", '#!/bin/sh\nprintf \'flatpak|%s\\n\' "$*" >> "$COMMAND_LOG"\nexit "${FLATPAK_STATUS:-0}"\n');
  writeCommand(
    "curl",
    '#!/bin/sh\noutput=\nurl=\nwhile [ "$#" -gt 0 ]; do\n  case "$1" in\n    -o) output="$2"; shift 2 ;;\n    -*) shift ;;\n    *) url="$1"; shift ;;\n  esac\ndone\nprintf \'curl|%s\\n\' "$url" >> "$COMMAND_LOG"\nprintf \'%s\' "${CURL_CONTENT:-appimage}" > "$output"\nexit "${CURL_STATUS:-0}"\n',
  );

  const bashEnv = path.join(root, "bash-env");
  fs.writeFileSync(
    bashEnv,
    'function safe_mkdir() { command mkdir -p "$@"; }\nfunction is_bash_syle_stale() { [ "${BASH_SYLE_STALE:-1}" = 1 ]; }\n',
  );
  const env = {
    ...process.env,
    HOME: home,
    PATH: options.pacmanAvailable === false ? bin : `${bin}:${process.env.PATH}`,
    BASH_ENV: bashEnv,
    BASHRC_TEMP_DIR: temp,
    COMMAND_LOG: log,
    is_gui: options.gui === false ? "0" : "1",
    PACMAN_SYNC_STATUS: options.pacmanSyncStatus ?? "0",
    PACMAN_INSTALL_STATUS: options.pacmanInstallStatus ?? "0",
    BASH_SYLE_STALE: options.profileStale === false ? "0" : "1",
    FLATPAK_STATUS: options.flatpakStatus ?? "0",
    CURL_STATUS: options.curlStatus ?? "0",
    CURL_CONTENT: options.curlContent ?? "appimage",
    INSTALLED_PACKAGES: options.installedPackages ?? "",
  };
  return { home, log, env };
}

/**
 * Run the real full-setup script against a fixture-owned command PATH.
 * @param {{ env: NodeJS.ProcessEnv }} fixture - Isolated setup fixture.
 * @returns {import("child_process").SpawnSyncReturns<string>} Process result.
 */
function runSetup(fixture) {
  return spawnSync("/bin/bash", [SCRIPT_PATH], { encoding: "utf8", timeout: 10000, env: fixture.env });
}

/** Read one fixture's recorded external command invocations. */
function readCalls(log) {
  return fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : [];
}

it("installs required pacman packages, user Brave, and executable AppImages", () => {
  const fixture = createFixture();
  const result = runSetup(fixture);

  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(readCalls(fixture.log).filter((call) => call.startsWith("pacman|"))).toMatchInlineSnapshot(`
    [
      "pacman|-Qq",
      "pacman|-Sy --noconfirm",
      "pacman|-S --noconfirm --needed flatpak",
      "pacman|-S --noconfirm --needed vim",
      "pacman|-S --noconfirm --needed tmux",
      "pacman|-S --noconfirm --needed fuse2",
      "pacman|-S --noconfirm --needed p7zip",
      "pacman|-S --noconfirm --needed syncthing",
    ]
  `);
  expect(readCalls(fixture.log).filter((call) => call.startsWith("flatpak|"))).toEqual([
    "flatpak|install --user -y flathub com.brave.Browser",
  ]);
  expect(readCalls(fixture.log).filter((call) => call.startsWith("curl|"))).toMatchInlineSnapshot(`
    [
      "curl|https://github.com/moonlight-stream/moonlight-qt/releases/download/v6.2.0/Moonlight-6.2.0-x86_64.AppImage",
      "curl|https://github.com/DavidoTek/ProtonUp-Qt/releases/download/v2.16.0/ProtonUp-Qt-2.16.0-x86_64.AppImage",
      "curl|https://github.com/pkgforge-dev/ghostty-appimage/releases/download/v1.4.0/Ghostty-1.4.0-x86_64.AppImage",
    ]
  `);
  const appImages = fs.readdirSync(path.join(fixture.home, "Applications")).sort();
  expect(appImages).toMatchInlineSnapshot(`
    [
      "Ghostty.AppImage",
      "Moonlight.AppImage",
      "ProtonUp-Qt.AppImage",
    ]
  `);
  for (const appImage of appImages) {
    expect(fs.statSync(path.join(fixture.home, "Applications", appImage)).mode & 0o111).toBe(0o111);
  }
});

it("skips GUI applications when no GUI is available", () => {
  const fixture = createFixture({ gui: false });
  const result = runSetup(fixture);
  const calls = readCalls(fixture.log);

  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(calls.some((call) => call.startsWith("flatpak|"))).toBe(false);
  expect(calls.some((call) => call.startsWith("curl|"))).toBe(false);
  expect(fs.existsSync(path.join(fixture.home, "Applications"))).toBe(false);
});

it("stops before querying pacman when pacman is unavailable", () => {
  const fixture = createFixture({ pacmanAvailable: false });
  const result = runSetup(fixture);

  expect(result.status).toBe(1);
  expect(result.stderr).toContain("pacman is required");
  expect(result.stderr).not.toContain("command not found");
  expect(fs.existsSync(fixture.log)).toBe(false);
});

it("preserves existing AppImages and reports failed downloads", () => {
  const fixture = createFixture({ curlStatus: "22", curlContent: "partial" });
  const applications = path.join(fixture.home, "Applications");
  fs.mkdirSync(applications);
  const moonlight = path.join(applications, "Moonlight.AppImage");
  fs.writeFileSync(moonlight, "existing image");
  const result = runSetup(fixture);

  expect(result.status).toBe(1);
  expect(result.stderr).toContain("application installation errors");
  expect(fs.readFileSync(moonlight, "utf8")).toBe("existing image");
  expect(fs.readdirSync(applications)).toEqual(["Moonlight.AppImage"]);
});

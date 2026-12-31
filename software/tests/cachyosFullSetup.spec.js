/** Base CachyOS package setup with isolated pacman commands. */
import { afterEach, expect, it } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

/** Absolute path to the CachyOS base package installer. */
const SCRIPT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../scripts/cachyos/_full-setup.sh");
/** Temporary fixture roots owned by this suite. */
const roots = [];

/** Remove only fixture roots created by this suite. */
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

/**
 * Create a private home, log, and pacman command fixture.
 * @param {object} options - Optional package availability and command results.
 * @returns {{ home: string, log: string, profile: string, env: NodeJS.ProcessEnv }} Isolated fixture.
 */
function createFixture(options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cachyos-full-setup-"));
  roots.push(root);
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  const temp = path.join(root, "temp");
  const log = path.join(root, "commands.log");
  const profile = path.join(root, "bash-profile");
  fs.mkdirSync(home);
  fs.mkdirSync(bin);
  fs.mkdirSync(temp);
  if (options.profileStale === false) fs.writeFileSync(profile, "fresh profile fixture");

  if (options.pacmanAvailable !== false) {
    const pacman = path.join(bin, "pacman");
    fs.writeFileSync(
      pacman,
      '#!/bin/sh\nprintf \'pacman|%s\\n\' "$*" >> "$COMMAND_LOG"\nif [ "$1" = \'-Qq\' ]; then printf \'%s\\n\' "${INSTALLED_PACKAGES:-}"; exit 0; fi\nif [ "$1" = \'-Sy\' ]; then exit "${PACMAN_SYNC_STATUS:-0}"; fi\nexit "${PACMAN_INSTALL_STATUS:-0}"\n',
    );
    fs.chmodSync(pacman, 0o755);
  }
  const sudo = path.join(bin, "sudo");
  fs.writeFileSync(sudo, '#!/bin/sh\nexec "$@"\n');
  fs.chmodSync(sudo, 0o755);

  return {
    home,
    log,
    profile,
    env: {
      ...process.env,
      HOME: home,
      PATH: options.pacmanAvailable === false ? bin : `${bin}:${process.env.PATH}`,
      BASHRC_TEMP_DIR: temp,
      BASH_SYLE_PATH: options.profileStale === false ? profile : path.join(root, "missing-profile"),
      COMMAND_LOG: log,
      PACMAN_SYNC_STATUS: options.pacmanSyncStatus ?? "0",
      PACMAN_INSTALL_STATUS: options.pacmanInstallStatus ?? "0",
      INSTALLED_PACKAGES: options.installedPackages ?? "",
    },
  };
}

/**
 * Run the production base package script against the fixture PATH.
 * @param {{ env: NodeJS.ProcessEnv }} fixture - Isolated setup fixture.
 * @returns {import("child_process").SpawnSyncReturns<string>} Process result.
 */
function runSetup(fixture) {
  return spawnSync("/bin/bash", [SCRIPT_PATH], { encoding: "utf8", timeout: 10000, env: fixture.env });
}

/** Read recorded pacman calls without adding a blank entry for an empty log. */
function readCalls(log) {
  return fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : [];
}

it("installs base dependencies before ordinary CachyOS modules run", () => {
  const fixture = createFixture();
  const result = runSetup(fixture);

  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(readCalls(fixture.log)).toMatchInlineSnapshot(`
    [
      "pacman|-Qq",
      "pacman|-Sy --noconfirm",
      "pacman|-S --noconfirm --needed flatpak",
      "pacman|-S --noconfirm --needed vim",
      "pacman|-S --noconfirm --needed tmux",
      "pacman|-S --noconfirm --needed fuse2",
      "pacman|-S --noconfirm --needed p7zip",
      "pacman|-S --noconfirm --needed shfmt",
      "pacman|-S --noconfirm --needed syncthing",
    ]
  `);
  expect(fs.existsSync(path.join(fixture.home, "Applications"))).toBe(false);
});

it("skips pacman metadata sync when the profile is fresh", () => {
  const fixture = createFixture({ profileStale: false });
  const result = runSetup(fixture);
  const pacmanCalls = readCalls(fixture.log);

  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(pacmanCalls).not.toContain("pacman|-Sy --noconfirm");
  expect(pacmanCalls[0]).toBe("pacman|-Qq");
});

it("stops before pacman queries when pacman is unavailable", () => {
  const fixture = createFixture({ pacmanAvailable: false });
  const result = runSetup(fixture);

  expect(result.status).toBe(1);
  expect(result.stderr).toContain("pacman is required");
  expect(result.stderr).not.toContain("command not found");
  expect(fs.existsSync(fixture.log)).toBe(false);
});

it("stops after the first required package install failure", () => {
  const fixture = createFixture({ pacmanInstallStatus: "22" });
  const result = runSetup(fixture);

  expect(result.status).toBe(1);
  expect(result.stderr).toContain("required package installation failed: flatpak");
  expect(readCalls(fixture.log)).toMatchInlineSnapshot(`
    [
      "pacman|-Qq",
      "pacman|-Sy --noconfirm",
      "pacman|-S --noconfirm --needed flatpak",
    ]
  `);
});

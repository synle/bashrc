/** Execute verbose-package logging and deferred USB work through the actual manual setup shell functions. */
import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { extractSetupSection } from "./steamosSetup.sections.js";

/** Only the real logging helper executes; no system provisioning is sourced. */
const source = fs.readFileSync("software/scripts/steamos/setup.bash", "utf8");
/** Bounded helper source, ending before account preflight invocation. */
const logger = extractSetupSection(source, "function _run_long_install()", "\n_start_steamos_setup_log || exit 1");
/** Test-owned temporary roots, removed after every subprocess. */
const folders = [];

/** Run a verbose command fixture with controlled stdout/stderr and return its private output log and process result. */
function run({ status = 0, twice = false, badRoot = false } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "steamos-package-log-"));
  folders.push(home);
  const logFolder = path.join(home, "Desktop/debug-logs");
  if (badRoot) {
    fs.mkdirSync(path.dirname(logFolder), { recursive: true });
    fs.writeFileSync(logFolder, "not a directory");
  } else fs.mkdirSync(logFolder, { recursive: true });
  const result = spawnSync(
    "/bin/bash",
    [
      "-c",
      `
${logger}
STEAMOS_SETUP_STARTED=20261025-08
function verbose_command() {
  printf '%s\\n' "$@" >> "$HOME/arguments"
  echo 'verbose stdout'
  echo 'verbose stderr' >&2
  read -r input && exit 99
  return ${status}
}
_run_long_install "Package operation" verbose_command "argument with spaces" "quote'; literal"
status=$?
${twice ? '_run_long_install "Second operation" verbose_command second; status=$?' : ""}
echo 'short output stays visible'
printf 'log=%s\\n' "\${STEAMOS_PACKAGE_LOG:-}"
exit "$status"
`,
    ],
    {
      encoding: "utf8",
      timeout: 5000,
      env: {
        ...process.env,
        HOME: home,
        BASH_ENV: "",
        ENV: "",
      },
    },
  );
  const logs = badRoot ? [] : fs.readdirSync(logFolder);
  return { ...result, home, logs };
}

afterEach(() => {
  for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
});

describe("SteamOS long package output (Bash subprocess)", () => {
  it("captures both streams privately while leaving short progress visible and passing literal arguments", () => {
    const result = run();
    expect(result.status, result.stderr).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toContain("Package operation; output log:");
    expect(result.stdout).toContain("short output stays visible");
    expect(result.stdout).not.toContain("verbose stdout");
    expect(result.stderr).not.toContain("verbose stderr");
    expect(result.logs.length).toMatchInlineSnapshot(`1`);
    expect(result.logs[0]).toMatch(/^20261025-08-bashrc-packages\.txt$/);
    expect(fs.statSync(path.join(result.home, "Desktop/debug-logs", result.logs[0])).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(path.join(result.home, "Desktop/debug-logs", result.logs[0]), "utf8")).toBe(
      "\n>>> Package operation\nverbose stdout\nverbose stderr\n>>> Exit status: 0\n",
    );
    expect(fs.readFileSync(path.join(result.home, "arguments"), "utf8")).toMatchInlineSnapshot(`
      "argument with spaces
      quote'; literal
      "
    `);
  });

  it("appends subsequent long operations to the same run log", () => {
    const result = run({ twice: true });
    expect(result.status, result.stderr).toMatchInlineSnapshot(`0`);
    expect(result.logs.length).toMatchInlineSnapshot(`1`);
    expect(fs.readFileSync(path.join(result.home, "Desktop/debug-logs", result.logs[0]), "utf8")).toBe(
      "\n>>> Package operation\nverbose stdout\nverbose stderr\n>>> Exit status: 0\n\n>>> Second operation\nverbose stdout\nverbose stderr\n>>> Exit status: 0\n",
    );
  });

  it("preserves a failing exit status and exposes the log path, not the verbose failure body", () => {
    const result = run({ status: 23 });
    expect(result.status).toMatchInlineSnapshot(`23`);
    expect(result.stderr).toContain("Package operation failed (status 23); review");
    expect(result.stderr).not.toContain("verbose stderr");
    expect(fs.readFileSync(path.join(result.home, "Desktop/debug-logs", result.logs[0]), "utf8")).toContain(
      "verbose stderr\n>>> Exit status: 23\n",
    );
  });

  it("does not execute a package command when its log cannot be created", () => {
    const result = run({ badRoot: true });
    expect(result.status).toMatchInlineSnapshot(`1`);
    expect(result.logs).toMatchInlineSnapshot(`[]`);
    expect(fs.existsSync(path.join(result.home, "arguments"))).toMatchInlineSnapshot(`false`);
  });

  it("runs the real Brave prerequisite noninteractively through the logging seam", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "steamos-flatpak-log-"));
    folders.push(home);
    fs.mkdirSync(path.join(home, "bin"));
    fs.writeFileSync(
      path.join(home, "bin/flatpak"),
      '#!/bin/bash\nprintf "%s\\n" "$@" > "$HOME/arguments"\necho "flatpak verbose"\necho "flatpak error stream" >&2\n',
      { mode: 0o755 },
    );
    const prerequisite = extractSetupSection(source, "function _install_flatpak_brave_prerequisite()", "\nBRAVE_FLATPAK_READY=0");
    const result = spawnSync("/bin/bash", ["-c", `${logger}\n${prerequisite}\n_install_flatpak_brave_prerequisite`], {
      encoding: "utf8",
      timeout: 5000,
      env: { ...process.env, HOME: home, BASHRC_TEMP_ROOT_DIR: home, PATH: `${home}/bin:${process.env.PATH}`, BASH_ENV: "" },
    });
    expect(result.status, result.stderr).toMatchInlineSnapshot(`0`);
    expect(fs.readFileSync(path.join(home, "arguments"), "utf8")).toMatchInlineSnapshot(`
      "install
      --user
      -y
      flathub
      com.brave.Browser
      "
    `);
    expect(result.stdout).toContain("ready for browser shortcut registration");
    expect(result.stdout).not.toContain("flatpak verbose");
    expect(result.stderr).not.toContain("flatpak error stream");
  });

  it("runs AUR-only paru upgrades on CachyOS when system upgrades are selected", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "steamos-aur-upgrade-"));
    folders.push(home);
    const binFolder = path.join(home, "bin");
    fs.mkdirSync(binFolder);
    fs.mkdirSync(path.join(home, "Desktop/debug-logs"), { recursive: true });
    fs.writeFileSync(path.join(home, "os-release"), "ID=cachyos\n");
    fs.writeFileSync(path.join(binFolder, "paru"), '#!/bin/bash\nprintf "%s\\n" "$@" > "$HOME/arguments"\n', { mode: 0o755 });
    const aurUpgrade = extractSetupSection(
      source,
      "# --- BEGIN - Optional AUR upgrades ---",
      "# --- END - Optional AUR upgrades ---",
    ).replace("/etc/os-release", '"$HOME/os-release"');
    const result = spawnSync(
      "/bin/bash",
      ["--noprofile", "--norc", "-c", `${logger}\nSTEAMOS_SETUP_STARTED=20261025-08\nDO_SYSTEM_UPGRADE=1\n${aurUpgrade}`],
      {
        encoding: "utf8",
        timeout: 5000,
        env: { ...process.env, HOME: home, PATH: `${binFolder}:${process.env.PATH}`, BASHRC_TEMP_ROOT_DIR: home, BASH_ENV: "", ENV: "" },
      },
    );

    expect(result.status, result.stderr).toBe(0);
    expect(fs.readFileSync(path.join(home, "arguments"), "utf8")).toBe("-Sua\n--noconfirm\n");
  });

  it.each([
    {
      status: 0,
      expectedStatus: 0,
      argumentsText:
        "-S\n--needed\n--noconfirm\nvim\ntmux\nfuse2\npython-yaml\npython-pip\np7zip\nsyncthing\n-S\n--needed\n--noconfirm\nvim\ntmux\nfuse2\npython-yaml\npython-pip\np7zip\nsyncthing\n",
    },
    {
      status: 17,
      expectedStatus: 1,
      argumentsText: "-S\n--needed\n--noconfirm\nvim\ntmux\nfuse2\npython-yaml\npython-pip\np7zip\nsyncthing\n",
    },
  ])("installs required tools without confirmation on reruns with pacman status $status", ({ status, expectedStatus, argumentsText }) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "steamos-required-tools-"));
    folders.push(home);
    fs.mkdirSync(path.join(home, "bin"));
    fs.writeFileSync(path.join(home, "bin/pacman"), `#!/bin/bash\nprintf '%s\\n' "$@" >> "$HOME/arguments"\nexit ${status}\n`, {
      mode: 0o755,
    });
    const dependencies = extractSetupSection(
      source,
      "# --- BEGIN - Required system dependencies ---",
      "# --- END - Required system dependencies ---",
    );
    const result = spawnSync(
      "/bin/bash",
      [
        "--noprofile",
        "--norc",
        "-c",
        `${logger}\nfunction sudo() { [ "$1" = -v ] && return 0; "$@"; }\nfunction _prompt() { exit 99; }\n${dependencies}\n${dependencies}`,
      ],
      {
        encoding: "utf8",
        timeout: 5000,
        env: { ...process.env, HOME: home, BASHRC_TEMP_ROOT_DIR: home, PATH: `${home}/bin:${process.env.PATH}`, BASH_ENV: "" },
      },
    );

    expect(result.status, result.stderr).toBe(expectedStatus);
    expect(fs.readFileSync(path.join(home, "arguments"), "utf8")).toBe(argumentsText);
    expect(result.stdout).not.toContain("Skipped system upgrade");
  });

  it.each([
    { system: 0, flatpak: 0, pacmanStatus: 0, calls: "" },
    { system: 0, flatpak: 1, pacmanStatus: 0, calls: "flatpak:update -y\n" },
    { system: 1, flatpak: 0, pacmanStatus: 0, calls: "pacman:-Syu --noconfirm\n" },
    { system: 1, flatpak: 1, pacmanStatus: 0, calls: "pacman:-Syu --noconfirm\nflatpak:update -y\n" },
    { system: 1, flatpak: 1, pacmanStatus: 17, calls: "pacman:-Syu --noconfirm\nflatpak:update -y\n" },
  ])(
    "separates system=$system and Flatpak=$flatpak choices with pacman status $pacmanStatus",
    ({ system, flatpak, pacmanStatus, calls }) => {
      const home = fs.mkdtempSync(path.join(os.tmpdir(), "steamos-upgrade-choices-"));
      folders.push(home);
      fs.writeFileSync(path.join(home, "calls"), "");
      const upgrades =
        extractSetupSection(source, "# --- BEGIN - Optional system upgrades ---", "# --- END - Optional system upgrades ---") +
        "\n" +
        extractSetupSection(source, "# --- BEGIN - Optional Flatpak updates ---", "# --- END - Optional Flatpak updates ---");
      const result = spawnSync(
        "/bin/bash",
        [
          "--noprofile",
          "--norc",
          "-c",
          `${logger}
function sudo() { "$@"; }
function pacman() { printf 'pacman:%s\\n' "$*" >> "$HOME/calls"; return ${pacmanStatus}; }
function flatpak() { printf 'flatpak:%s\\n' "$*" >> "$HOME/calls"; }
DO_SYSTEM_UPGRADE=${system}
DO_FLATPAK_UPGRADE=${flatpak}
${upgrades}`,
        ],
        {
          encoding: "utf8",
          timeout: 5000,
          env: { ...process.env, HOME: home, BASHRC_TEMP_ROOT_DIR: home, BASH_ENV: "" },
        },
      );

      expect(result.status, result.stderr).toMatchInlineSnapshot(`0`);
      expect(fs.readFileSync(path.join(home, "calls"), "utf8")).toBe(calls);
    },
  );
});

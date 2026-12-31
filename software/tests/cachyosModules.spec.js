/** Exercise CachyOS prompt transport and ordered setup modules with fixture-owned effects. */
import { afterEach, expect, it } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { getIndexFunction } from "./setup.js";

/** Repository root for the real setup modules and shared bootstrap helpers. */
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** Temporary test roots owned by this suite. */
const roots = [];

/** Remove only temporary test roots created by this suite. */
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

/**
 * Create a private home, binary folder, temporary log folder, and helper environment.
 * @param {object} options - Optional fake command exit status or GUI mode.
 * @returns {{ root: string, home: string, bin: string, temp: string, log: string, env: NodeJS.ProcessEnv }} Fixture paths and environment.
 */
function createFixture(options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cachyos-modules-"));
  roots.push(root);
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  const temp = path.join(root, "temp");
  const log = path.join(root, "commands.log");
  fs.mkdirSync(home);
  fs.mkdirSync(bin);
  fs.mkdirSync(temp);

  const writeCommand = (name, body) => {
    const commandPath = path.join(bin, name);
    fs.writeFileSync(commandPath, body);
    fs.chmodSync(commandPath, 0o755);
  };
  writeCommand("flatpak", '#!/bin/sh\nprintf \'flatpak|%s\\n\' "$*" >> "$COMMAND_LOG"\nexit "${FLATPAK_STATUS:-0}"\n');
  writeCommand("pacman", '#!/bin/sh\nprintf \'pacman|%s\\n\' "$*" >> "$COMMAND_LOG"\nexit "${PACMAN_STATUS:-0}"\n');
  writeCommand("sudo", '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$SUDO_LOG"\nexec "$@"\n');
  writeCommand(
    "curl",
    '#!/bin/sh\noutput=\nurl=\nwhile [ "$#" -gt 0 ]; do\n  case "$1" in\n    -o) output="$2"; shift 2 ;;\n    -*) shift ;;\n    *) url="$1"; shift ;;\n  esac\ndone\nprintf \'curl|%s\\n\' "$url" >> "$COMMAND_LOG"\nprintf \'%s\' "${CURL_CONTENT:-appimage}" > "$output"\nexit "${CURL_STATUS:-0}"\n',
  );

  const bashEnv = path.join(root, "bash-env");
  fs.writeFileSync(
    bashEnv,
    [
      `. ${JSON.stringify(path.join(ROOT_DIR, "software/bootstrap/common-functions.bash"))}`,
      `. ${JSON.stringify(path.join(ROOT_DIR, "software/scripts/cachyos/__prompts.common.bash"))}`,
      `. ${JSON.stringify(path.join(ROOT_DIR, "software/scripts/cachyos/setup/__helpers.bash"))}`,
      "",
    ].join("\n"),
  );
  const env = {
    ...process.env,
    HOME: home,
    PATH: `${bin}:${process.env.PATH}`,
    BASH_ENV: bashEnv,
    BASHRC_TEMP_DIR: temp,
    BASH_SYLE_PATH: path.join(root, "missing-profile"),
    COMMAND_LOG: log,
    SUDO_LOG: path.join(root, "sudo.log"),
    IS_CI: "1",
    IS_SETUP: "1",
    CURL_STATUS: options.curlStatus ?? "0",
    CURL_CONTENT: options.curlContent ?? "fixture-appimage",
    FLATPAK_STATUS: options.flatpakStatus ?? "0",
    PACMAN_STATUS: options.pacmanStatus ?? "0",
  };
  return { root, home, bin, temp, log, env };
}

/**
 * Run one production CachyOS shell module with fixture-owned environment and commands.
 * @param {{ env: NodeJS.ProcessEnv }} fixture - Shell fixture.
 * @param {string} modulePath - Repository-relative module path.
 * @param {string} [script] - Optional shell body run before or instead of the module.
 * @returns {import("child_process").SpawnSyncReturns<string>} Process result.
 */
function runModule(fixture, modulePath, script) {
  return spawnSync("/bin/bash", ["-c", script || `. ${JSON.stringify(path.join(ROOT_DIR, modulePath))}`], {
    cwd: ROOT_DIR,
    encoding: "utf8",
    timeout: 10000,
    env: fixture.env,
  });
}

/** Read recorded fixture commands without adding an empty entry. */
function readCalls(log) {
  return fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : [];
}

/** Write the complete known prompt state for a module-level fixture. */
function writeFlags(temp, overrides = {}) {
  const flags = {
    CACHYOS_UPDATE_PACMAN: "0",
    CACHYOS_UPDATE_FLATPAK: "0",
    CACHYOS_SETUP_USB_KEEP_AWAKE: "0",
    CACHYOS_SETUP_USB_WAKE_CONFIGURE: "0",
    CACHYOS_SETUP_APPS: "1",
    CACHYOS_DECKY_SETUP_ENABLED: "1",
    CACHYOS_DECKY_CLEAR_PLUGINS: "0",
    CACHYOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP: "0",
    CACHYOS_DECKY_CLEAR_DESKTOP_BACKUP: "1",
    ...overrides,
  };
  fs.writeFileSync(
    path.join(temp, "cachyos_setup_flags"),
    Object.entries(flags)
      .map(([name, value]) => `${name}=${value}`)
      .join("\n") + "\n",
    { mode: 0o600 },
  );
}

it("persists default prompt choices for later Bash modules", () => {
  const fixture = createFixture();
  const runPrompts = runModule(fixture, "software/scripts/cachyos/__prompts.sh");

  expect(runPrompts.status, runPrompts.stderr).toBe(0);
  expect(fs.readFileSync(path.join(fixture.temp, "cachyos_setup_flags"), "utf8")).toMatchInlineSnapshot(`
    "CACHYOS_UPDATE_PACMAN=0
    CACHYOS_UPDATE_FLATPAK=0
    CACHYOS_SETUP_USB_KEEP_AWAKE=0
    CACHYOS_SETUP_USB_WAKE_CONFIGURE=0
    CACHYOS_SETUP_APPS=1
    CACHYOS_DECKY_SETUP_ENABLED=1
    CACHYOS_DECKY_CLEAR_PLUGINS=0
    CACHYOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP=0
    CACHYOS_DECKY_CLEAR_DESKTOP_BACKUP=1
    "
  `);

  const readFlags = spawnSync(
    "/bin/bash",
    [
      "-c",
      'setup_cachyos_load_flags; printf "%s,%s,%s,%s\\n" "$CACHYOS_SETUP_APPS" "$CACHYOS_SETUP_USB_WAKE_CONFIGURE" "$CACHYOS_DECKY_SETUP_ENABLED" "$CACHYOS_UPDATE_PACMAN"',
    ],
    {
      cwd: ROOT_DIR,
      encoding: "utf8",
      timeout: 10000,
      env: fixture.env,
    },
  );
  expect(readFlags.status, readFlags.stderr).toBe(0);
  expect(readFlags.stdout).toMatchInlineSnapshot(`
    "1,0,1,0
    "
  `);
});

it("renders each CachyOS setup question blue and its default choice red", () => {
  const fixture = createFixture();
  const questions = [
    "Update CachyOS packages and Flatpak apps/runtimes?",
    "Enable wake-up for supported USB devices (may cause accidental wake-ups)?",
    "Clear existing Decky plugins before installation?",
  ];
  fixture.env.IS_CI = "0";
  fixture.env.is_system_desktop = "1";
  fixture.env.NO_COLOR = "0";
  const promptFunction = path.join(ROOT_DIR, "software/bootstrap/common-env-helpers.bash");
  const script = `. ${JSON.stringify(promptFunction)}; setup_cachyos_prompts`;
  const driver = String.raw`import errno, json, os, pty, select, signal, sys, time
pid, terminal = pty.fork()
if pid == 0:
    os.execv("/bin/bash", ["bash", "-c", sys.argv[1]])
questions = [question.encode() for question in json.loads(sys.argv[2])]
output = b""
sent = 0
deadline = time.monotonic() + 5
try:
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0 or not select.select([terminal], [], [], remaining)[0]:
            os.kill(pid, signal.SIGKILL)
            raise RuntimeError("CachyOS prompts timed out")
        try:
            chunk = os.read(terminal, 4096)
        except OSError as error:
            if error.errno != errno.EIO:
                raise
            break
        if not chunk:
            break
        output += chunk
        if sent < len(questions) and questions[sent] in output:
            os.write(terminal, b"y\n")
            sent += 1
finally:
    os.close(terminal)
    _, status = os.waitpid(pid, 0)
print(json.dumps({"status": os.waitstatus_to_exitcode(status), "sent": sent, "output": output.decode().replace("\r\n", "\n")}))
`;
  const result = spawnSync("python3", ["-c", driver, script, JSON.stringify(questions)], {
    cwd: ROOT_DIR,
    encoding: "utf8",
    timeout: 10000,
    env: fixture.env,
  });
  expect(result.status, result.stderr).toBe(0);
  const promptResult = JSON.parse(result.stdout);

  expect(promptResult.status).toMatchInlineSnapshot(`0`);
  expect(promptResult.sent).toMatchInlineSnapshot(`3`);
  expect(promptResult.output).toContain(
    "\u001b[0;34mUpdate CachyOS packages and Flatpak apps/runtimes?\u001b[0m \u001b[0;90m[\u001b[0;31mY\u001b[0;90m/n]\u001b[0m ",
  );
  expect(promptResult.output).toContain(
    "\u001b[0;34mEnable wake-up for supported USB devices (may cause accidental wake-ups)?\u001b[0m \u001b[0;90m[\u001b[0;31mY\u001b[0;90m/n]\u001b[0m ",
  );
  expect(promptResult.output).toContain(
    "\u001b[0;34mClear existing Decky plugins before installation?\u001b[0m \u001b[0;90m[\u001b[0;31mY\u001b[0;90m/n]\u001b[0m ",
  );
});

it("does not persist prompt choices outside setup mode", () => {
  const fixture = createFixture();
  fixture.env.IS_SETUP = "0";
  const result = runModule(fixture, "software/scripts/cachyos/__prompts.sh");

  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(fs.existsSync(path.join(fixture.temp, "cachyos_setup_flags"))).toMatchInlineSnapshot(`false`);
});

it("rejects malformed or incomplete prompt state", () => {
  const fixture = createFixture();
  fs.writeFileSync(path.join(fixture.temp, "cachyos_setup_flags"), "CACHYOS_UPDATE_PACMAN=2\n");
  const result = runModule(fixture, "software/scripts/cachyos/__prompts.common.bash", "setup_cachyos_load_flags");

  expect(result.status).toMatchInlineSnapshot(`1`);
  expect(result.stderr).toContain("invalid boolean value for CACHYOS_UPDATE_PACMAN");
});

it("does not request sudo or remove plugins without the clear choice", () => {
  const fixture = createFixture();
  writeFlags(fixture.temp, { CACHYOS_DECKY_SETUP_ENABLED: "1" });
  const pluginFile = path.join(fixture.home, "homebrew/plugins/FixturePlugin/plugin.txt");
  fs.mkdirSync(path.dirname(pluginFile), { recursive: true });
  fs.writeFileSync(pluginFile, "fixture plugin");
  const result = runModule(fixture, "software/scripts/cachyos/decky-cleanup.sh");

  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(fs.readFileSync(pluginFile, "utf8")).toMatchInlineSnapshot(`"fixture plugin"`);
  expect(fs.existsSync(fixture.env.SUDO_LOG)).toMatchInlineSnapshot(`false`);
});

it("validates Decky setup choices without starting a nested installer run", () => {
  const fixture = createFixture();
  writeFlags(fixture.temp, { CACHYOS_DECKY_SETUP_ENABLED: "1" });
  const result = runModule(fixture, "software/scripts/cachyos/decky-loader-plugins-check-setup.sh");

  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(readCalls(fixture.log)).toMatchInlineSnapshot(`[]`);
});

it("removes only opted-in Decky plugins and preserves themes", () => {
  const fixture = createFixture();
  writeFlags(fixture.temp, { CACHYOS_DECKY_SETUP_ENABLED: "1", CACHYOS_DECKY_CLEAR_PLUGINS: "1" });
  const pluginFolder = path.join(fixture.home, "homebrew/plugins/FixturePlugin");
  const themeFolder = path.join(fixture.home, "homebrew/themes/KeepTheme");
  fs.mkdirSync(pluginFolder, { recursive: true });
  fs.mkdirSync(themeFolder, { recursive: true });
  fs.writeFileSync(path.join(pluginFolder, "plugin.txt"), "fixture plugin");
  fs.writeFileSync(path.join(themeFolder, "theme.txt"), "fixture theme");
  const result = runModule(fixture, "software/scripts/cachyos/decky-cleanup.sh");

  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(fs.readdirSync(path.join(fixture.home, "homebrew/plugins"))).toMatchInlineSnapshot(`[]`);
  expect(fs.readFileSync(path.join(themeFolder, "theme.txt"), "utf8")).toMatchInlineSnapshot(`"fixture theme"`);
  expect(fs.readFileSync(fixture.env.SUDO_LOG, "utf8")).toMatchInlineSnapshot(`
    "rm -rf -- FixturePlugin
    "
  `);
});

it("runs the optional system and Flatpak updates in order", () => {
  const fixture = createFixture();
  writeFlags(fixture.temp, { CACHYOS_UPDATE_PACMAN: "1", CACHYOS_UPDATE_FLATPAK: "1" });
  const pacman = runModule(fixture, "software/scripts/cachyos/cachyos-system-update.sh");
  const flatpak = runModule(fixture, "software/scripts/cachyos/flatpak-updates.sh");

  expect(pacman.status, pacman.stdout + pacman.stderr).toBe(0);
  expect(flatpak.status, flatpak.stdout + flatpak.stderr).toBe(0);
  expect(readCalls(fixture.log)).toMatchInlineSnapshot(`
    [
      "pacman|-Syu --noconfirm",
      "flatpak|update -y",
    ]
  `);
});

it("skips USB system changes when no interactive wake choice was made", () => {
  const fixture = createFixture();
  writeFlags(fixture.temp);
  const result = runModule(fixture, "software/scripts/cachyos/usb-wake.sh");

  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(result.stdout).toContain("Skipped USB wake configuration");
  expect(readCalls(fixture.log)).toMatchInlineSnapshot(`[]`);
});

it("creates application launchers and preserves existing desktop entries", () => {
  const fixture = createFixture();
  fixture.env.is_gui = "1";
  writeFlags(fixture.temp);
  const applications = path.join(fixture.home, "Applications");
  fs.mkdirSync(applications);
  for (const appName of ["Ghostty", "Moonlight", "ProtonUp-Qt"]) {
    fs.writeFileSync(path.join(applications, `${appName}.AppImage`), "fixture image");
  }
  const modulePath = "software/scripts/cachyos/user-desktop-shortcuts.sh";
  const first = runModule(fixture, modulePath);
  const desktopFolder = path.join(fixture.home, ".local/share/applications");
  const brave = path.join(desktopFolder, "cachyos-brave.desktop");
  const names = fs.readdirSync(desktopFolder).sort();
  fs.writeFileSync(brave, "user-owned launcher");
  const second = runModule(fixture, modulePath);

  expect(first.status, first.stdout + first.stderr).toBe(0);
  expect(second.status, second.stdout + second.stderr).toBe(0);
  expect(names).toMatchInlineSnapshot(`
    [
      "cachyos-Ghostty.desktop",
      "cachyos-Moonlight.desktop",
      "cachyos-ProtonUp-Qt.desktop",
      "cachyos-brave.desktop",
    ]
  `);
  expect(fs.readFileSync(brave, "utf8")).toMatchInlineSnapshot(`"user-owned launcher"`);
});

it("keeps CachyOS setup modules in the order selected by script discovery", () => {
  const filterRepoScripts = getIndexFunction("filterRepoScripts");
  const inventory = fs
    .readFileSync("software/metadata/script-list.config", "utf8")
    .trim()
    .split("\n")
    .filter((file) => file.startsWith("software/scripts/cachyos/"));

  expect(filterRepoScripts(inventory)).toMatchInlineSnapshot(`
    [
      "software/scripts/cachyos/__prompts.sh",
      "software/scripts/cachyos/_full-setup.sh",
      "software/scripts/cachyos/cachyos-system-update.sh",
      "software/scripts/cachyos/decky-cleanup.sh",
      "software/scripts/cachyos/decky-loader-plugins-check-setup.sh",
      "software/scripts/cachyos/decky-loader-plugins-install.js",
      "software/scripts/cachyos/decky-plugin-dependencies.sh",
      "software/scripts/cachyos/desktop-applications.js",
      "software/scripts/cachyos/emudeck.sh",
      "software/scripts/cachyos/flatpak-updates.sh",
      "software/scripts/cachyos/usb-wake.sh",
      "software/scripts/cachyos/user-desktop-shortcuts.sh",
    ]
  `);
});

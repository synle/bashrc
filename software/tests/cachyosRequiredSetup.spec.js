/** Exercise required CachyOS gaming setup with isolated homes and command shims. */
import { afterEach, expect, it } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

/** Repository root for production setup modules and shared helpers. */
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** Temporary fixture roots owned by this suite. */
const roots = [];

/** Remove only temporary roots created by this suite. */
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

/** Create an isolated home, command folder, temporary log folder, and helper environment. */
function createFixture(options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cachyos-required-"));
  roots.push(root);
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  const temp = path.join(root, "temp");
  const commandLog = path.join(root, "commands.log");
  fs.mkdirSync(home);
  fs.mkdirSync(bin);
  fs.mkdirSync(temp);

  const writeCommand = (name, body) => {
    const commandPath = path.join(bin, name);
    fs.writeFileSync(commandPath, body);
    fs.chmodSync(commandPath, 0o755);
  };
  writeCommand(
    "curl",
    '#!/bin/sh\noutput=\nurl=\nwhile [ "$#" -gt 0 ]; do\n  case "$1" in\n    -o) output="$2"; shift 2 ;;\n    --connect-timeout | --max-time) shift 2 ;;\n    -*) shift ;;\n    *) url="$1"; shift ;;\n  esac\ndone\nprintf \'curl|%s\\n\' "$url" >> "$COMMAND_LOG"\nprintf \'%s\' "${CURL_CONTENT:-fixture EmuDeck installer}" > "$output"\nexit "${CURL_STATUS:-0}"\n',
  );
  writeCommand("sudo", '#!/bin/sh\nprintf \'sudo|%s\\n\' "$*" >> "$COMMAND_LOG"\nexec "$@"\n');
  writeCommand("systemctl", '#!/bin/sh\nprintf \'systemctl|%s\\n\' "$*" >> "$COMMAND_LOG"\nexit "${SYSTEMCTL_STATUS:-0}"\n');

  const bashEnv = path.join(root, "bash-env");
  fs.writeFileSync(
    bashEnv,
    [
      `. ${JSON.stringify(path.join(ROOT_DIR, "software/bootstrap/common-functions.bash"))}`,
      `. ${JSON.stringify(path.join(ROOT_DIR, "software/scripts/cachyos/__prompts.common.bash"))}`,
      `. ${JSON.stringify(path.join(ROOT_DIR, "software/scripts/cachyos/setup/__helpers.bash"))}`,
      `. ${JSON.stringify(path.join(ROOT_DIR, "software/scripts/emudeck.common.bash"))}`,
      "",
    ].join("\n"),
  );
  const env = {
    ...process.env,
    HOME: home,
    PATH: `${bin}:${process.env.PATH}`,
    BASH_ENV: bashEnv,
    BASHRC_TEMP_DIR: temp,
    COMMAND_LOG: commandLog,
    IS_CI: "1",
    IS_SETUP: "1",
    is_gui: options.gui === false ? "0" : "1",
    is_system_gaming: options.gaming === false ? "0" : "1",
    is_os_steamos: options.steamos ? "1" : "0",
    CURL_STATUS: options.curlStatus ?? "0",
    CURL_CONTENT: options.curlContent ?? "fixture EmuDeck installer",
    SYSTEMCTL_STATUS: options.systemctlStatus ?? "0",
  };
  return { root, home, bin, temp, commandLog, env };
}

/** Write the complete validated setup state expected by individual shell modules. */
function writeFlags(fixture, overrides = {}) {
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
    path.join(fixture.temp, "cachyos_setup_flags"),
    Object.entries(flags)
      .map(([name, value]) => `${name}=${value}`)
      .join("\n") + "\n",
    { mode: 0o600 },
  );
}

/** Run one production shell module with the fixture environment. */
function runModule(fixture, modulePath, envOverrides = {}) {
  return spawnSync("/bin/bash", ["-c", `. ${JSON.stringify(path.join(ROOT_DIR, modulePath))}`], {
    cwd: ROOT_DIR,
    encoding: "utf8",
    timeout: 10000,
    env: { ...fixture.env, ...envOverrides },
  });
}

/** Run one helper command in a fixture-owned shell. */
function runCommand(fixture, command) {
  return spawnSync("/bin/bash", ["-c", command], {
    cwd: ROOT_DIR,
    encoding: "utf8",
    timeout: 10000,
    env: fixture.env,
  });
}

/** Read recorded commands without adding an empty entry. */
function readCalls(commandLog) {
  return fs.existsSync(commandLog) ? fs.readFileSync(commandLog, "utf8").trim().split("\n") : [];
}

it("fails clearly instead of silently skipping required GUI apps without a GUI session", () => {
  const fixture = createFixture({ gui: false });
  writeFlags(fixture);
  const result = runModule(fixture, "software/scripts/cachyos/desktop-applications.sh");

  expect(result.status).toBe(1);
  expect(result.stderr).toContain("required GUI applications need a GUI session");
  expect(readCalls(fixture.commandLog)).toMatchInlineSnapshot(`[]`);
});

it("stages an executable EmuDeck installer for a CachyOS gaming system", () => {
  const fixture = createFixture();
  const result = runModule(fixture, "software/scripts/cachyos/emudeck.sh");
  const installer = path.join(fixture.home, "Desktop/EmuDeck.desktop");

  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(fs.readFileSync(installer, "utf8")).toBe("fixture EmuDeck installer");
  expect(fs.statSync(installer).mode & 0o111).toBe(0o111);
  expect(readCalls(fixture.commandLog)).toMatchInlineSnapshot(`
    [
      "curl|https://www.emudeck.com/EmuDeck.desktop",
    ]
  `);
});

it("refuses EmuDeck staging when HOME is empty", () => {
  const fixture = createFixture();
  const result = runModule(fixture, "software/scripts/cachyos/emudeck.sh", { HOME: "" });

  expect(result.status).toBe(1);
  expect(result.stderr).toContain("HOME must be a non-root absolute path");
  expect(readCalls(fixture.commandLog)).toMatchInlineSnapshot(`[]`);
});

it("refuses to replace a symlinked EmuDeck installer destination", () => {
  const fixture = createFixture();
  const desktop = path.join(fixture.home, "Desktop");
  const target = path.join(fixture.home, "other.desktop");
  fs.mkdirSync(desktop);
  fs.writeFileSync(target, "unrelated desktop entry");
  fs.symlinkSync(target, path.join(desktop, "EmuDeck.desktop"));
  const result = runModule(fixture, "software/scripts/cachyos/emudeck.sh");

  expect(result.status).toBe(1);
  expect(result.stderr).toContain("installer destination is not a regular file");
  expect(fs.readFileSync(target, "utf8")).toBe("unrelated desktop entry");
  expect(readCalls(fixture.commandLog)).toMatchInlineSnapshot(`[]`);
});

it("also stages EmuDeck when the shared module runs for SteamOS", () => {
  const fixture = createFixture({ gaming: false, steamos: true });
  const result = runModule(fixture, "software/scripts/cachyos/emudeck.sh");

  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(fs.readFileSync(path.join(fixture.home, "Desktop/EmuDeck.desktop"), "utf8")).toBe("fixture EmuDeck installer");
  expect(readCalls(fixture.commandLog)).toMatchInlineSnapshot(`
    [
      "curl|https://www.emudeck.com/EmuDeck.desktop",
    ]
  `);
});

it("skips EmuDeck staging when ES-DE is already installed", () => {
  const fixture = createFixture();
  fs.mkdirSync(path.join(fixture.home, "Applications"), { recursive: true });
  fs.writeFileSync(path.join(fixture.home, "Applications/ES-DE.AppImage"), "installed ES-DE");
  const result = runModule(fixture, "software/scripts/cachyos/emudeck.sh");

  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(fs.existsSync(path.join(fixture.home, "Desktop"))).toBe(false);
  expect(readCalls(fixture.commandLog)).toMatchInlineSnapshot(`[]`);
});

it("preserves the existing EmuDeck installer when a replacement download fails", () => {
  const fixture = createFixture({ curlStatus: "22", curlContent: "partial download" });
  const desktop = path.join(fixture.home, "Desktop");
  fs.mkdirSync(desktop);
  const installer = path.join(desktop, "EmuDeck.desktop");
  fs.writeFileSync(installer, "existing installer");
  const result = runModule(fixture, "software/scripts/cachyos/emudeck.sh");

  expect(result.status).toBe(1);
  expect(fs.readFileSync(installer, "utf8")).toBe("existing installer");
  expect(fs.readdirSync(desktop)).toMatchInlineSnapshot(`
    [
      "EmuDeck.desktop",
    ]
  `);
});

it("routes a No USB choice through the existing-unit disable path", () => {
  const fixture = createFixture();
  writeFlags(fixture, { CACHYOS_SETUP_USB_WAKE_CONFIGURE: "1", CACHYOS_SETUP_USB_KEEP_AWAKE: "0" });
  const modulePath = path.join(ROOT_DIR, "software/scripts/cachyos/usb-wake.sh");
  const script = `function disable_cachyos_usb_wake_service() { printf 'disable|%s\\n' "$1" >> "$COMMAND_LOG"; }\n. ${JSON.stringify(modulePath)}`;
  const result = spawnSync("/bin/bash", ["-c", script], {
    cwd: ROOT_DIR,
    encoding: "utf8",
    timeout: 10000,
    env: fixture.env,
  });

  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(readCalls(fixture.commandLog)).toMatchInlineSnapshot(`
    [
      "disable|/etc/systemd/system/usb-wake-all.service",
    ]
  `);
});

it("does not create or disable an absent USB wake unit", () => {
  const fixture = createFixture();
  const unitFile = path.join(fixture.root, "systemd/usb-wake-all.service");
  const result = runCommand(fixture, `disable_cachyos_usb_wake_service ${JSON.stringify(unitFile)}`);

  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(fs.existsSync(unitFile)).toBe(false);
  expect(readCalls(fixture.commandLog)).toMatchInlineSnapshot(`[]`);
});

it("disables an existing regular USB wake unit without changing its contents", () => {
  const fixture = createFixture();
  const unitFile = path.join(fixture.root, "systemd/usb-wake-all.service");
  fs.mkdirSync(path.dirname(unitFile), { recursive: true });
  fs.writeFileSync(unitFile, "managed USB wake unit");
  const result = runCommand(fixture, `disable_cachyos_usb_wake_service ${JSON.stringify(unitFile)}`);

  expect(result.status, result.stdout + result.stderr).toBe(0);
  expect(fs.readFileSync(unitFile, "utf8")).toBe("managed USB wake unit");
  expect(readCalls(fixture.commandLog)).toMatchInlineSnapshot(`
    [
      "sudo|systemctl disable --now usb-wake-all.service",
      "systemctl|disable --now usb-wake-all.service",
    ]
  `);
});

it("refuses to disable USB wake through a symlinked unit path", () => {
  const fixture = createFixture();
  const unitFile = path.join(fixture.root, "systemd/usb-wake-all.service");
  const targetFile = path.join(fixture.root, "other.service");
  fs.writeFileSync(targetFile, "unrelated unit");
  fs.mkdirSync(path.dirname(unitFile), { recursive: true });
  fs.symlinkSync(targetFile, unitFile);
  const result = runCommand(fixture, `disable_cachyos_usb_wake_service ${JSON.stringify(unitFile)}`);

  expect(result.status).toBe(1);
  expect(result.stderr).toContain("refusing a symlinked service path");
  expect(fs.readFileSync(targetFile, "utf8")).toBe("unrelated unit");
  expect(readCalls(fixture.commandLog)).toMatchInlineSnapshot(`[]`);
});

/** Exercise SteamOS startup prompts without allowing installation side effects. */
import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { extractSetupSection } from "./steamosSetup.sections.js";

/** Manual setup source; only pre-installation sections execute in this spec. */
const setupSource = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../scripts/steamos/setup.bash"), "utf8");
/** Test-owned homes and executable folders removed after each subprocess test. */
const workspaces = [];

/** Local truthy helper used by the startup-choice fixture. */
const truthySource = extractSetupSection(setupSource, "function is_truthy()", "function prompt_yes_no()");
/** Prompt helpers exercised with a controlling terminal. */
const promptSource = extractSetupSection(setupSource, "function is_truthy()", "# Validate the invoking account");
/** Account preflight and required installation, excluding startup-file edits and optional choices. */
const requiredSource = extractSetupSection(setupSource, "_start_steamos_setup_log || exit 1", "# --- BEGIN - Shell update alias ---");
/** Initial choices and folder setup, excluding unrelated provisioning and downloads. */
const startupBackupSource = extractSetupSection(setupSource, "function _backup_startup_file()", "function _register_setup_update_alias()");
const choicesSource =
  extractSetupSection(setupSource, "# --- BEGIN - Initial setup choices ---", "# --- END - Initial setup choices ---") +
  "\n" +
  extractSetupSection(setupSource, "# --- BEGIN - Application folders ---", "# --- END - Application folders ---");

// Cleanup owns only folders created by this spec, including on assertion failure.
afterEach(() => {
  for (const folder of workspaces.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
});

/**
 * Exercise the real prompt through a controlling terminal without accessing credentials.
 * @param {string} defaultChoice Default passed to the shell prompt.
 * @param {string} reply Terminal input, without its trailing newline.
 * @param {boolean} [noColor=false] Whether the child shell disables ANSI styling.
 * @returns {{status: number, output: string}} Shell status and captured terminal output.
 * @throws {Error} If the bounded Python terminal driver fails.
 */
function runPrompt(defaultChoice, reply, noColor = false) {
  const result = spawnSync(
    "python3",
    [
      "-c",
      `import errno, json, os, pty, select, signal, sys, time
pid, terminal = pty.fork()
if pid == 0:
    os.execv("/bin/bash", ["bash", "-c", sys.argv[1], "bash", sys.argv[2]])
output = b""
sent = False
deadline = time.monotonic() + 3
try:
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0 or not select.select([terminal], [], [], remaining)[0]:
            os.kill(pid, signal.SIGKILL)
            raise RuntimeError("prompt timed out")
        try:
            chunk = os.read(terminal, 4096)
        except OSError as error:
            if error.errno != errno.EIO:
                raise
            break
        if not chunk:
            break
        output += chunk
        if not sent and b"Continue?" in output:
            os.write(terminal, (sys.argv[3] + "\\n").encode())
            sent = True
finally:
    os.close(terminal)
    _, status = os.waitpid(pid, 0)
print(json.dumps({"status": os.waitstatus_to_exitcode(status), "output": output.decode().replace("\\r\\n", "\\n")}))
`,
      `${noColor ? "export NO_COLOR=1; " : "unset NO_COLOR; "}${promptSource}\nprompt_yes_no "Continue?" "$1"; status=$?; printf '\\nanswer=%s\\n' "$status"; exit "$status"`,
      defaultChoice,
      reply,
    ],
    { encoding: "utf8", timeout: 5000 },
  );
  expect(result.status, result.stderr).toMatchInlineSnapshot(`0`);
  return JSON.parse(result.stdout);
}

/**
 * Execute early dependencies and startup choices in a private home with inert command boundaries.
 * @param {number} sudoStatus Exit status returned by the sudo boundary.
 * @param {number} [dependencyStatus=0] Exit status returned by required installation.
 * @param {string} [packageCommand="pacman"] Fixture command name; another name simulates missing pacman.
 * @param {string} [systemDesktop="0"] Shared desktop classification passed to the fixture.
 * @param {boolean} [updateSoftware=true] Whether the combined software-update choice is Yes.
 * @param {object} [options] Saved or explicit USB default and fixture-home callback.
 * @returns {import("child_process").SpawnSyncReturns<string>} Captured shell result.
 * @throws {Error} If creating the test-owned workspace fails.
 * @description Creates temporary fixture files; afterEach removes them.
 */
function runChoices(sudoStatus, dependencyStatus = 0, packageCommand = "pacman", systemDesktop = "0", updateSoftware = true, options = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "steamos-prompts-"));
  workspaces.push(folder);
  const binFolder = path.join(folder, "bin");
  fs.mkdirSync(binFolder);
  fs.writeFileSync(path.join(binFolder, "pgrep"), "#!/bin/bash\nexit 1\n", { mode: 0o755 });
  fs.writeFileSync(path.join(binFolder, packageCommand), "#!/bin/bash\nexit 99\n", { mode: 0o755 });
  if (options.savedUsbDefault !== undefined) fs.writeFileSync(path.join(folder, ".bashrc"), options.savedUsbDefault);
  if (options.onHome) options.onHome(folder);
  return spawnSync(
    "/bin/bash",
    [
      "--noprofile",
      "--norc",
      "-c",
      `function pgrep() { return 1; }
function prompt_yes_no() {
  printf 'choice:%s\\n' "$1"
  case "$1" in
    'Do you want to clear Decky Loader plugins and CSS Loader plugins?')
      printf 'Decky clear default:%s\\n' "\${2:-N}"
      return 1
      ;;
    'Update system packages and Flatpak apps/runtimes?')
      printf 'software update default:%s\\n' "\${2:-N}"
      [ "\${2:-N}" = Y ] || return 1
      return ${updateSoftware ? 0 : 1}
      ;;
    'Enable wake-up for all supported USB devices (may cause accidental wake-ups)?')
      printf 'usb default:%s\\n' "\${2:-N}"
      return 1
      ;;
    *) return 1 ;;
  esac
}
function sudo() { printf 'sudo:%s\\n' "$*"; return ${sudoStatus}; }
function mkdir() { echo 'folders created'; }
function _start_steamos_setup_log() { printf '%s\\n' 'account verified'; }
function _run_long_install() { shift; printf 'install:%s\\n' "$*"; return ${dependencyStatus}; }
${requiredSource}
${truthySource}
${startupBackupSource}
${choicesSource}
printf 'upgrade flags:%s:%s\\n' "$STEAMOS_PACKAGE_UPDATE_PACMAN" "$STEAMOS_PACKAGE_UPDATE_FLATPAK"
echo 'ready for installation'`,
    ],
    {
      encoding: "utf8",
      timeout: 5000,
      cwd: folder,
      env: {
        HOME: folder,
        PATH: `${binFolder}:${process.env.PATH}`,
        BASH_ENV: "/dev/null",
        ENV: "",
        is_system_desktop: systemDesktop,
        ...(options.explicitUsbDefault === undefined ? {} : { STEAMOS_USB_WAKE_PROMPT_DEFAULT: options.explicitUsbDefault }),
      },
    },
  );
}

describe("SteamOS setup fixture boundaries", () => {
  it("pairs every named setup section with its own end marker", () => {
    const beginSections = [...setupSource.matchAll(/^# --- BEGIN - (.+) ---$/gm)].map((section) => section[1]);
    const endSections = [...setupSource.matchAll(/^# --- END - (.+) ---$/gm)].map((section) => section[1]);

    expect(beginSections).toMatchInlineSnapshot(`
      [
        "Setup diagnostics",
        "Required system dependencies",
        "Shell update alias",
        "Initial setup choices",
        "Application folders",
        "Legacy AppImage migration",
        "Desktop launchers",
        "Zed background installation",
        "Brave prerequisite",
        "SponsorBlock config (vendor-verified export for the YouTube blocker)",
        "Decky Loader + plugins + CSS Loader themes",
        "Decky logging and plugin cleanup",
        "Steam shortcuts",
        "Ghostty (AppImage)",
        "Moonlight (AppImage)",
        "ProtonUp-Qt (AppImage)",
        "Optional system upgrades",
        "Optional Flatpak updates",
        "Brave and URL shortcuts (Flatpak prerequisite installed at startup)",
        "Browser Extensions + editors (via the synle/bashrc installer)",
        "Required EmuDeck staging",
        "Syncthing",
        "Remove Kate",
        "USB wake-up",
        "Limine bootloader: set menu timeout + quiet boot",
        "Setting up the icons for SteamOS",
        "Backing up the icons for SteamOS",
        "Applications AppImages",
        "KDE favorites and taskbar pins",
        "Switch update files",
        "Done - Final clean up and confirmation",
      ]
    `);
    expect(endSections.slice().sort()).toEqual(beginSections.slice().sort());
  });

  it("links every yes/no prompt to its named execution section", () => {
    const prompts = setupSource.split("\n").filter((line) => /^\s*(?:if|until)\b.*prompt_yes_no\s/.test(line));

    expect(prompts.map((line) => line.match(/# --- prompt - (.+) ---$/)?.[1])).toMatchInlineSnapshot(`
      [
        "Steam shortcuts",
        "Steam shortcuts",
        "Decky plugins",
        "Optional system upgrades",
        "USB wake-up",
        "Done - Final clean up and confirmation",
      ]
    `);
  });
});

describe("SteamOS startup prompts (subprocess)", () => {
  it.each([
    ["Y", "", 0, "\u001b[0;90m[\u001b[0;31mY\u001b[0;90m/n]\u001b[0m"],
    ["N", "", 1, "\u001b[0;90m[y/\u001b[0;31mN\u001b[0;90m]\u001b[0m"],
    ["1", "", 0, "\u001b[0;90m[\u001b[0;31mY\u001b[0;90m/n]\u001b[0m"],
    ["0", "", 1, "\u001b[0;90m[y/\u001b[0;31mN\u001b[0;90m]\u001b[0m"],
    ["y", "no", 1, "\u001b[0;90m[\u001b[0;31mY\u001b[0;90m/n]\u001b[0m"],
    ["n", "YES", 0, "\u001b[0;90m[y/\u001b[0;31mN\u001b[0;90m]\u001b[0m"],
    ["Y", "invalid", 1, "\u001b[0;90m[\u001b[0;31mY\u001b[0;90m/n]\u001b[0m"],
  ])("colors the question and options and handles reply %j", (defaultChoice, reply, status, hint) => {
    const result = runPrompt(defaultChoice, reply);

    expect(result.status).toBe(status);
    expect(result.output).toContain(`>>> \u001b[0;34mContinue?\u001b[0m ${hint} `);
    expect(result.output).toContain(`answer=${status}\n`);
  });

  it("leaves the question and options plain when NO_COLOR is set", () => {
    const result = runPrompt("Y", "yes", true);

    expect(result.status).toBe(0);
    expect(result.output).toContain(">>> Continue? [Y/n] ");
    expect(result.output).not.toContain("\u001b[");
  });

  it("installs required tools before optional prompts or application setup", () => {
    expect(setupSource.indexOf("# --- END - Required system dependencies ---")).toBeLessThan(
      setupSource.indexOf("# --- BEGIN - Shell update alias ---"),
    );
    const result = runChoices(0);

    expect(setupSource).toContain("STEAMOS_DECKY_SETUP_ENABLED=1");
    expect(setupSource).toContain('prompt_yes_no "Do you want to clear Decky Loader plugins and CSS Loader plugins?" N');
    expect(result.status, result.stderr).toMatchInlineSnapshot(`0`);
    expect(result.stderr).toMatchInlineSnapshot(`""`);
    expect(result.stdout.split("\n")).toEqual([
      "account verified",
      "sudo:-v",
      ">>> Installing required tools: vim, tmux, fuse2, p7zip and syncthing",
      "install:sudo pacman -S --needed --noconfirm vim tmux fuse2 p7zip syncthing",
      "choice:Clear all user-defined non-Steam shortcuts from the active Steam account?",
      "choice:Do you want to clear Decky Loader plugins and CSS Loader plugins?",
      "Decky clear default:N",
      "choice:Update system packages and Flatpak apps/runtimes?",
      "software update default:Y",
      "choice:Enable wake-up for all supported USB devices (may cause accidental wake-ups)?",
      "usb default:0",
      "folders created",
      "upgrade flags:1:1",
      "ready for installation",
      "",
    ]);
  });

  it("clears both update flags when the combined software-update choice is declined", () => {
    const result = runChoices(0, 0, "pacman", "0", false);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("upgrade flags:0:0\n");
  });

  it.each([
    ["detected desktop", "1", "1"],
    ["battery-powered system", "0", "0"],
    ["missing detection", "", "0"],
    ["invalid detection", "yes", "0"],
  ])("defaults USB wake to %s hardware state", (_label, systemDesktop, expectedDefault) => {
    const result = runChoices(0, 0, "pacman", systemDesktop);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain(`usb default:${expectedDefault}\n`);
  });

  it("uses a saved literal USB default without sourcing .bashrc", () => {
    let home;
    const savedBashrc = 'touch "$HOME/bashrc-was-sourced"\nSTEAMOS_USB_WAKE_PROMPT_DEFAULT=1\n';
    const result = runChoices(0, 0, "pacman", "0", true, { savedUsbDefault: savedBashrc, onHome: (value) => (home = value) });

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("usb default:1\n");
    expect(fs.readFileSync(path.join(home, ".bashrc"), "utf8")).toBe(savedBashrc);
    expect(fs.existsSync(path.join(home, "bashrc-was-sourced"))).toBe(false);
  });

  it("uses a saved No default before desktop detection", () => {
    let home;
    const savedBashrc = "STEAMOS_USB_WAKE_PROMPT_DEFAULT=0\n";
    const result = runChoices(0, 0, "pacman", "1", true, { savedUsbDefault: savedBashrc, onHome: (value) => (home = value) });

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("usb default:0\n");
    expect(fs.readFileSync(path.join(home, ".bashrc"), "utf8")).toBe(savedBashrc);
  });

  it("persists a numeric hardware default with startup backups", () => {
    let home;
    const originalBashrc = "# fixture startup\n";
    const result = runChoices(0, 0, "pacman", "1", true, { savedUsbDefault: originalBashrc, onHome: (value) => (home = value) });

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("usb default:1\n");
    expect(fs.readFileSync(path.join(home, ".bashrc"), "utf8")).toBe(`${originalBashrc}\nSTEAMOS_USB_WAKE_PROMPT_DEFAULT=1\n`);
    expect(fs.readFileSync(path.join(home, ".bashrc.bak_original"), "utf8")).toBe(originalBashrc);
    expect(fs.readFileSync(path.join(home, ".bashrc.bak_latest"), "utf8")).toBe(originalBashrc);
  });

  it("uses and normalizes an explicit USB default before saved settings", () => {
    const result = runChoices(0, 0, "pacman", "0", true, {
      savedUsbDefault: "STEAMOS_USB_WAKE_PROMPT_DEFAULT=0\n",
      explicitUsbDefault: "yes",
    });

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("usb default:1\n");
  });

  it("does not create a missing .bashrc", () => {
    let home;
    const result = runChoices(0, 0, "pacman", "1", true, { onHome: (value) => (home = value) });

    expect(result.status, result.stderr).toBe(0);
    expect(fs.existsSync(path.join(home, ".bashrc"))).toBe(false);
  });

  it("aborts before application setup when sudo authentication fails", () => {
    const result = runChoices(1);

    expect(result.status).toMatchInlineSnapshot(`1`);
    expect(result.stderr).toContain("SteamOS setup stopped: sudo authentication failed.");
    expect(result.stdout).toContain("sudo:-v\n");
    expect(result.stdout).not.toContain("folders created");
    expect(result.stdout).not.toContain("ready for installation");
    expect(result.stdout).not.toContain("choice:");
    expect(result.stdout).not.toContain("install:");
  });

  it("stops before prompts when pacman is unavailable", () => {
    const result = runChoices(0, 0, "missing-pacman");

    expect(result.status).toMatchInlineSnapshot(`1`);
    expect(result.stderr).toContain("pacman is required to install system tools");
    expect(result.stdout).not.toContain("install:");
    expect(result.stdout).not.toContain("choice:");
    expect(result.stdout).not.toContain("folders created");
  });

  it("stops before prompts or application setup when required installation fails", () => {
    const result = runChoices(0, 17);

    expect(result.status).toMatchInlineSnapshot(`1`);
    expect(result.stderr).toContain("required tool installation failed");
    expect(result.stdout).toContain("install:sudo pacman -S --needed --noconfirm vim tmux fuse2 p7zip syncthing");
    expect(result.stdout).not.toContain("choice:");
    expect(result.stdout).not.toContain("folders created");
    expect(result.stdout).not.toContain("ready for installation");
  });
});

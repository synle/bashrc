/** Verify SteamOS USB wake service installation and selection in isolated shell fixtures. */
import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { extractSetupSection } from "./steamosSetup.sections.js";

/** Complete SteamOS setup source used to extract the real USB wake section. */
const setupSource = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../scripts/steamos/setup.bash"), "utf8");
/** Source for the production USB wake setup section. */
const usbWakeSource = extractSetupSection(setupSource, "# --- BEGIN - USB wake-up ---", "# --- END - USB wake-up ---");
/** Test-owned temporary folders removed after each fixture. */
const workspaces = [];

afterEach(() => {
  for (const folder of workspaces.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
});

/**
 * Run the production USB wake section with isolated service, sysfs, sudo, and systemctl boundaries.
 * @param {0 | 1} choice Whether the user selected Yes or No.
 * @returns {{status: number, output: string, serviceFile: string, calls: string[]}} Fixture result.
 * @throws {Error} If temporary fixture files cannot be created.
 */
function runUsbWakeSetup(choice) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "steamos-usb-wake-"));
  workspaces.push(folder);
  const binFolder = path.join(folder, "bin");
  const usbFolder = path.join(folder, "sys", "bus", "usb", "devices");
  const serviceFile = path.join(folder, "usb-wake-all.service");
  const callLog = path.join(folder, "systemctl.log");
  fs.mkdirSync(binFolder, { recursive: true });
  fs.mkdirSync(usbFolder, { recursive: true });
  fs.writeFileSync(path.join(binFolder, "systemctl"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });

  const escapedServiceFile = serviceFile.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("$", "\\$").replaceAll("`", "\\`");
  const fixtureSource = usbWakeSource
    .replaceAll("/etc/systemd/system/usb-wake-all.service", escapedServiceFile)
    .replaceAll("/sys/bus/usb/devices", usbFolder);
  const shellSource = `function sudo() {
  case "$1" in
    tee) shift; command tee "$@" > /dev/null ;;
    cp) shift; command cp "$@" ;;
    systemctl) shift; printf '%s\\n' "$*" >> "${callLog}" ;;
    *) return 99 ;;
  esac
}
STEAMOS_SETUP_USB_KEEP_AWAKE=${choice}
${fixtureSource}`;
  const result = spawnSync("/bin/bash", ["-c", shellSource], {
    encoding: "utf8",
    timeout: 5000,
    env: { PATH: `${binFolder}:/usr/bin:/bin` },
  });

  return {
    status: result.status,
    output: `${result.stdout}${result.stderr}`,
    serviceFile,
    calls: fs.existsSync(callLog) ? fs.readFileSync(callLog, "utf8").trim().split("\n") : [],
  };
}

describe("SteamOS USB wake service setup", () => {
  it.each([
    [1, ["daemon-reload", "enable --now usb-wake-all.service"]],
    [0, ["daemon-reload", "disable --now usb-wake-all.service"]],
  ])("always writes the service and applies the selected systemd state: %s", (choice, expectedCalls) => {
    const result = runUsbWakeSetup(choice);

    expect(result.status, result.output).toBe(0);
    expect(fs.readFileSync(result.serviceFile, "utf8")).toContain("Description=Enable wake-up for supported USB devices");
    expect(result.calls).toEqual(expectedCalls);
  });
});

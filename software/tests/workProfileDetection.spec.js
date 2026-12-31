/** Work-profile detection tests for software/bootstrap/common-env.sh and run.sh. */
import { afterAll, describe, expect, it } from "vitest";
import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const COMMON_ENV = path.join(ROOT_DIR, "software/bootstrap/common-env.sh");
const RUN_SH = path.join(ROOT_DIR, "run.sh");
const WINDOWS_INIT = path.join(ROOT_DIR, "software/scripts/windows/_init.js");
const WINDOWS_SETUP = path.join(ROOT_DIR, "software/scripts/windows/_full-setup.ps1.bash");
const POWERSHELL_PROFILE = path.join(ROOT_DIR, "software/scripts/windows/powershell-profile.ps1.bash");
const TEST_BIN = fs.mkdtempSync("/tmp/work_profile_detection_");
fs.writeFileSync(path.join(TEST_BIN, "hostname"), "#!/bin/bash\ncommand printf '%s\\n' \"$TEST_HOSTNAME\"\n", { mode: 0o755 });

afterAll(() => fs.rmSync(TEST_BIN, { recursive: true, force: true }));

/**
 * Extracts one top-level Bash function from a shell source file.
 * @param {string} file - Absolute source file path.
 * @param {string} name - Function name.
 * @returns {string} Function definition.
 */
function extractFunction(file, name) {
  const lines = fs.readFileSync(file, "utf-8").split("\n");
  const start = lines.findIndex((line) => line === `function ${name}() {`);
  if (start === -1) throw new Error(`could not locate function ${name}`);
  let depth = 0;
  for (let index = start; index < lines.length; index++) {
    depth += (lines[index].match(/{/g) || []).length;
    depth -= (lines[index].match(/}/g) || []).length;
    if (depth === 0) return lines.slice(start, index + 1).join("\n");
  }
  throw new Error(`could not locate closing brace for ${name}`);
}

const DETECTOR = extractFunction(COMMON_ENV, "_detect_work_profile");
const RUN_SH_DETECTOR = extractFunction(RUN_SH, "_detect_work_profile");
const GAME_SYSTEM_DETECTOR = extractFunction(COMMON_ENV, "_detect_game_system");
const RUN_SH_GAME_SYSTEM_DETECTOR = extractFunction(RUN_SH, "_detect_game_system");

/**
 * Runs the real detector with a controlled OS, hostname, and optional override.
 * @param {{ isMac?: boolean, hostname?: string, override?: string }} options - Detector inputs.
 * @returns {number} Resolved is_work_profile value.
 */
function detectWorkProfile({ isMac = false, hostname = "personal.local", override } = {}) {
  const script = [
    DETECTOR,
    `export TEST_HOSTNAME=${JSON.stringify(hostname)}`,
    `export PATH=${JSON.stringify(`${TEST_BIN}:/usr/bin:/bin`)}`,
    `export is_os_mac=${isMac ? 1 : 0}`,
    "unset _IS_WORK_PROFILE_OVERRIDE",
    ...(override === undefined ? [] : [`export _IS_WORK_PROFILE_OVERRIDE=${JSON.stringify(override)}`]),
    "_detect_work_profile",
    "command printf '%s\\n' \"$is_work_profile\"",
  ].join("\n");
  return Number(execFileSync("/bin/bash", ["-c", script], { encoding: "utf-8" }).trim());
}

/**
 * Runs the real game-system detector with a controlled CachyOS OS flag.
 * @param {boolean} isCachyOs - Whether CachyOS detection matched.
 * @returns {number} Exported gaming-system flag.
 */
function detectGameSystem(isCachyOs) {
  const script = [
    GAME_SYSTEM_DETECTOR,
    `export is_os_cachyos=${isCachyOs ? 1 : 0}`,
    "_detect_game_system",
    'bash -c \'printf "%s\\n" "$is_system_gaming"\'',
  ].join("\n");
  return Number(execFileSync("/bin/bash", ["-c", script], { encoding: "utf-8" }).trim());
}

describe("_detect_game_system", () => {
  it("sets the flag on CachyOS", () => {
    expect(detectGameSystem(true)).toBe(1);
  });

  it("leaves the flag off on other operating systems", () => {
    expect(detectGameSystem(false)).toBe(0);
  });

  it("keeps the generated run.sh detector identical", () => {
    expect(RUN_SH_GAME_SYSTEM_DETECTOR).toBe(GAME_SYSTEM_DETECTOR);
  });
});

describe("_detect_work_profile", () => {
  it("defaults to personal off macOS", () => {
    expect(detectWorkProfile({ hostname: "managed.example.com" })).toMatchInlineSnapshot(`0`);
  });

  it("treats a macOS .local hostname as personal case-insensitively", () => {
    expect(detectWorkProfile({ isMac: true, hostname: "Personal-Mac.LOCAL" })).toMatchInlineSnapshot(`0`);
  });

  it("treats a macOS .lan hostname as personal case-insensitively", () => {
    expect(detectWorkProfile({ isMac: true, hostname: "office-mini.LAN" })).toMatchInlineSnapshot(`0`);
  });

  it("treats a macOS MacBookPro. hostname as personal", () => {
    expect(detectWorkProfile({ isMac: true, hostname: "MacBookPro.dhcp" })).toMatchInlineSnapshot(`0`);
  });

  it("treats the reported MacBookPro.lan hostname as personal", () => {
    expect(detectWorkProfile({ isMac: true, hostname: "MacBookPro.lan" })).toMatchInlineSnapshot(`0`);
  });

  it("treats an unrecognized macOS hostname as work", () => {
    expect(detectWorkProfile({ isMac: true, hostname: "managed.example.com" })).toMatchInlineSnapshot(`1`);
  });

  it("lets an explicit false override beat macOS detection", () => {
    expect(detectWorkProfile({ isMac: true, hostname: "managed.example.com", override: "0" })).toMatchInlineSnapshot(`0`);
  });

  it("lets a truthy override enable work profile off macOS", () => {
    expect(detectWorkProfile({ hostname: "personal.local", override: "yes" })).toMatchInlineSnapshot(`1`);
  });

  it("keeps the run.sh detector identical to common-env.sh", () => {
    expect(RUN_SH_DETECTOR).toBe(DETECTOR);
  });
});

describe("Windows work-profile templates", () => {
  it("renders every work-profile placeholder through windows/_init.js", () => {
    const initSource = fs.readFileSync(WINDOWS_INIT, "utf-8");
    for (const template of [WINDOWS_SETUP, POWERSHELL_PROFILE]) {
      expect(fs.readFileSync(template, "utf-8")).toContain("<<IS_WORK_PROFILE>>");
    }
    expect(initSource.match(/IS_WORK_PROFILE: Number\(is_work_profile\)/g)).toHaveLength(2);
  });

  it("builds the firewall port list without a null-producing inline conditional", () => {
    const setupSource = fs.readFileSync(WINDOWS_SETUP, "utf-8");
    expect(setupSource).toContain("$devStackPorts += 11434 # Ollama REST API");
    expect(setupSource).toContain("Ports = $devStackPorts");
    expect(setupSource).not.toMatch(/\$\(if \(<<IS_WORK_PROFILE>>/);
  });
});

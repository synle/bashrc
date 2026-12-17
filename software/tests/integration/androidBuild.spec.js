/** Standalone Android builds preserve source behavior without contacting devices. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

/** Canonical builder input folder, independent of temporary fixture checkouts. */
const SOURCE_FOLDER = path.resolve("docs/android");

/** Makefile copied into fixtures to exercise recursive Make with normal discovery. */
const MAKEFILE = path.resolve("Makefile");

/** Source/build payload parity took 38.1 seconds in isolation; keep each process bounded. */
const ANDROID_PAYLOAD_TIMEOUT_MS = 60000;
/** Vitest budget allows two payloads to reach their individual process limits. */
const ANDROID_PARITY_TEST_TIMEOUT_MS = 125000;

/** Subprocesses must not load the developer's startup files. */
const SHELL_ENV = { ...process.env, BASH_ENV: "/dev/null", ENV: "/dev/null" };

/** Private checkout root owned and removed by each test. */
let folder;

/** Android sources and generated artifacts within the private checkout. */
let androidFolder;

/**
 * Run the copied builder from outside its checkout without executing a payload.
 * @returns {import("child_process").SpawnSyncReturns<string>} Build status and diagnostics.
 */
function build() {
  return spawnSync("/bin/bash", [path.join(androidFolder, "build_android.sh")], {
    cwd: os.tmpdir(),
    env: SHELL_ENV,
    encoding: "utf8",
    timeout: 5000,
  });
}

/**
 * Execute a temporary payload file with device and download boundaries stubbed inside its shell and PATH.
 * @param {string} source Standalone script or original source pair to characterize.
 * @param {string[]} installedPackages Packages the fake ADB reports as installed.
 * @returns {import("child_process").SpawnSyncReturns<string>} Script status, output, and ADB trace.
 */
function runPayload(source, installedPackages = [], pushCaptureFolder) {
  const payloadPath = path.join(androidFolder, "build", "android-payload-test.sh");
  fs.mkdirSync(path.dirname(payloadPath), { recursive: true });
  const payload = `function adb() {
  case "$*" in
    "shell printf"*) printf '%s\\n' '/storage/emulated/0'; return 0 ;;
    "shell mkdir -p"*) return 0 ;;
  esac
  if [ "$1" = push ]; then
    shift
    while [ "$#" -gt 1 ]; do
      if [ -n "\${ANDROID_TEST_PUSH_FOLDER:-}" ]; then
        command cp -R "$1" "$ANDROID_TEST_PUSH_FOLDER/"
      fi
      shift
    done
    if [ -n "\${ANDROID_TEST_PUSH_FOLDER:-}" ]; then
      printf '%s\\n' push >> "$ANDROID_TEST_PUSH_FOLDER/events.txt"
      printf '%s\\n' "$1" > "$ANDROID_TEST_PUSH_FOLDER/destination.txt"
    fi
    return 0
  fi
  if [ "$1" = install ]; then
    if [ -n "\${ANDROID_TEST_PUSH_FOLDER:-}" ]; then
      printf '%s\\n' install >> "$ANDROID_TEST_PUSH_FOLDER/events.txt"
      printf '%s\\n' "$3" >> "$ANDROID_TEST_PUSH_FOLDER/installed.txt"
    fi
    return 0
  fi
  printf 'ADB %s\\n' "$*" >&3
  case "$*" in
    "shell pm list users") printf 'UserInfo{0:Owner:4c13} running\\n' ;;
    "shell pm list packages"*|"shell cmd package list packages"*)
      _adb_list_pkg=""
      for _adb_arg in "$@"; do
        case "$_adb_arg" in
          shell|pm|cmd|package|list|packages|list-packages|-u|-e|-d|-s|-3|-f|-i|-l|--user|[0-9]*) ;;
          *) _adb_list_pkg=$_adb_arg ;;
        esac
      done
      case "$_adb_list_pkg" in
        ${installedPackages.join("|") || "no-installed-packages"}) printf 'package:%s\\n' "$_adb_list_pkg" ;;
      esac
      ;;
  esac
}
function curl() {
  case "$*" in
    *api.github.com/repos/MorpheApp/MicroG-RE/releases/latest*)
      printf '%s\\n' '{"repository":"MorpheApp/MicroG-RE"}'
      return 0
      ;;
    *api.github.com/repos/Akshayykadam/PixelBoard/releases/latest*)
      printf '%s\\n' '{"repository":"Akshayykadam/PixelBoard"}'
      return 0
      ;;
    *api.github.com/repos/MorpheApp/morphe-manager/releases/latest*)
      printf '%s\\n' '{"repository":"MorpheApp/morphe-manager"}'
      return 0
      ;;
  esac
  _curl_output=""
  _curl_download_url=""
  while [ "$#" -gt 0 ]; do
    case "$1" in
      -o) _curl_output=$2; shift ;;
      https://*) _curl_download_url=$1 ;;
    esac
    shift
  done
  [ -n "$_curl_output" ] || return 1
  if [ -n "\${ANDROID_TEST_PUSH_FOLDER:-}" ]; then
    printf '%s\\n' "$_curl_download_url" >> "$ANDROID_TEST_PUSH_FOLDER/downloads.txt"
  fi
  printf '%s\\n' "downloaded $_curl_download_url" > "$_curl_output"
}
exec 3>&1
${source}`;
  fs.writeFileSync(payloadPath, payload);
  return spawnSync("/bin/bash", [payloadPath], {
    env: {
      ...SHELL_ENV,
      ...(pushCaptureFolder ? { ANDROID_TEST_PUSH_FOLDER: pushCaptureFolder } : {}),
      PATH: `${path.join(folder, "bin")}${path.delimiter}${SHELL_ENV.PATH ?? ""}`,
    },
    encoding: "utf8",
    timeout: ANDROID_PAYLOAD_TIMEOUT_MS,
    maxBuffer: 1024 * 1024,
  });
}

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "android build 'quoted' "));
  fs.writeFileSync(
    path.join(folder, "package.json"),
    JSON.stringify({
      private: true,
      scripts: {
        format: 'node -e "process.exit(0)"',
        "build:tool-bundles": 'node -e "process.exit(0)"',
      },
    }),
  );
  androidFolder = path.join(folder, "docs/android");
  fs.mkdirSync(androidFolder, { recursive: true });
  const stubFolder = path.join(folder, "bin");
  fs.mkdirSync(stubFolder, { recursive: true });
  fs.writeFileSync(path.join(stubFolder, "curl"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  fs.writeFileSync(path.join(androidFolder, "build_android.sh"), fs.readFileSync(path.join(SOURCE_FOLDER, "build_android.sh")));
  fs.writeFileSync(path.join(androidFolder, "common-android.sh"), fs.readFileSync(path.join(SOURCE_FOLDER, "common-android.sh")));
  for (const config of ["rvx-youtube-music.txt", "rvx-youtube-video.txt"]) {
    fs.writeFileSync(path.join(androidFolder, config), fs.readFileSync(path.join(SOURCE_FOLDER, config)));
  }
  fs.mkdirSync(path.join(androidFolder, "apk"));
  fs.writeFileSync(path.join(androidFolder, "apk/NovaGoogleCompanion_1.1.apk"), "synthetic Nova APK\\n");
  fs.mkdirSync(path.join(androidFolder, "preference", "nested"), { recursive: true });
  fs.writeFileSync(path.join(androidFolder, "preference/launcher.novabackup"), "synthetic Nova backup\\n");
  fs.writeFileSync(path.join(androidFolder, "preference/nested/layout.txt"), "synthetic nested preference\\n");
  fs.writeFileSync(
    path.join(stubFolder, "jq"),
    `#!/bin/sh
response=$(command cat)
case "$response" in
  *MorpheApp/MicroG-RE*) printf '%s\\n' 'https://github.com/MorpheApp/MicroG-RE/releases/download/7.6.2/microg-7.6.2.apk' ;;
  *Akshayykadam/PixelBoard*) printf '%s\\n' 'https://github.com/Akshayykadam/PixelBoard/releases/download/1.4.1/PixelBoard-1.4.1.apk' ;;
  *MorpheApp/morphe-manager*) printf '%s\\n' 'https://github.com/MorpheApp/morphe-manager/releases/download/v2.11.0/morphe-manager-2.11.0.apk' ;;
  *) exit 4 ;;
esac
`,
    { mode: 0o755 },
  );
  for (const platform of ["android-mobile", "android-tv-fire"]) {
    fs.writeFileSync(path.join(androidFolder, `${platform}.sh`), `#!/bin/sh\nlabel=${platform}`);
    for (const action of ["debloat", "restore"]) {
      fs.writeFileSync(
        path.join(androidFolder, `${platform}.${action}.sh`),
        `#!/usr/bin/env bash\nprintf '%s %s\\n' "$label" '${action}'\n`,
      );
    }
  }
});

afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

describe("Android standalone builder", () => {
  it("creates exactly four deterministic scripts without executing their sources", () => {
    fs.appendFileSync(path.join(androidFolder, "android-mobile.sh"), '\nprintf sentinel > "$(dirname "$0")/executed"\n');
    const first = build();
    expect(first.status, first.stderr).toBe(0);
    expect(first.stdout).toContain("android-mobile_debloat.sh");
    const outputFolder = path.join(androidFolder, "build");
    expect(fs.readdirSync(outputFolder).sort()).toMatchInlineSnapshot(`
      [
        "android-mobile_debloat.sh",
        "android-mobile_restore.sh",
        "android-tv-fire_debloat.sh",
        "android-tv-fire_restore.sh",
      ]
    `);
    expect(fs.existsSync(path.join(androidFolder, "executed"))).toBe(false);
    const before = fs
      .readdirSync(outputFolder)
      .sort()
      .map((name) => fs.readFileSync(path.join(outputFolder, name), "utf8"));
    const second = build();
    expect(second.status, second.stderr).toBe(0);
    expect(second.stdout).toBe(first.stdout);
    expect(
      fs
        .readdirSync(outputFolder)
        .sort()
        .map((name) => fs.readFileSync(path.join(outputFolder, name), "utf8")),
    ).toEqual(before);
  });

  it.each([
    ["android-mobile", "debloat"],
    ["android-mobile", "restore"],
    ["android-tv-fire", "debloat"],
    ["android-tv-fire", "restore"],
  ])("builds an executable %s %s script with one Bash shebang and source provenance", (platform, action) => {
    const result = build();
    expect(result.status, result.stderr).toBe(0);
    const output = path.join(androidFolder, "build", `${platform}_${action}.sh`);
    const source = fs.readFileSync(output, "utf8");
    expect(source.startsWith("#!/usr/bin/env bash\n")).toBe(true);
    expect(source.match(/^#!/gm)).toEqual(["#!"]);
    expect(source).toContain("Generated by docs/android/build_android.sh. DO NOT EDIT.");
    expect(source).toContain(`docs/android/${platform}.sh`);
    expect(source).toContain(`docs/android/${platform}.${action}.sh`);
    expect(fs.statSync(output).mode & 0o111).toBe(0o111);
    const execution = runPayload(source);
    expect(execution.status, execution.stderr).toBe(0);
    expect(execution.stdout).toContain(`${platform} ${action}\n`);
  });

  it("installs Nova, MicroG, PixelBoard, and Morphe before pushing both RVX configs", () => {
    const result = build();
    expect(result.status, result.stderr).toBe(0);
    const artifact = fs.readFileSync(path.join(androidFolder, "build/android-mobile_debloat.sh"), "utf8");
    const installSection = artifact.indexOf("# --- Download and install latest MicroG, PixelBoard, and Morphe Manager APKs ---");
    const actionSection = artifact.indexOf("# --- source_file: docs/android/android-mobile.debloat.sh ---");
    expect(installSection).toBeGreaterThan(-1);
    expect(actionSection).toBeGreaterThan(-1);
    expect(installSection).toBeLessThan(actionSection);
    const captureFolder = path.join(folder, "adb-push");
    fs.mkdirSync(captureFolder);
    const execution = runPayload(artifact, [], captureFolder);
    expect(execution.status, `${execution.stderr}\n${execution.stdout.slice(-2000)}`).toBe(0);
    expect(fs.readdirSync(captureFolder).sort()).toMatchInlineSnapshot(`
      [
        "destination.txt",
        "downloads.txt",
        "events.txt",
        "installed.txt",
        "preference",
        "rvx-youtube-music.txt",
        "rvx-youtube-video.txt",
      ]
    `);
    expect(fs.readFileSync(path.join(captureFolder, "destination.txt"), "utf8")).toBe(
      "/storage/emulated/0/Download/_synle-bashrc-android/\n",
    );
    for (const config of ["rvx-youtube-music.txt", "rvx-youtube-video.txt"]) {
      expect(fs.readFileSync(path.join(captureFolder, config), "utf8")).toBe(fs.readFileSync(path.join(SOURCE_FOLDER, config), "utf8"));
    }
    expect(fs.readFileSync(path.join(captureFolder, "preference/launcher.novabackup"), "utf8")).toBe("synthetic Nova backup\\n");
    expect(fs.readFileSync(path.join(captureFolder, "preference/nested/layout.txt"), "utf8")).toBe("synthetic nested preference\\n");
    expect(fs.readFileSync(path.join(captureFolder, "downloads.txt"), "utf8")).toBe(
      "https://github.com/MorpheApp/MicroG-RE/releases/download/7.6.2/microg-7.6.2.apk\nhttps://github.com/Akshayykadam/PixelBoard/releases/download/1.4.1/PixelBoard-1.4.1.apk\nhttps://github.com/MorpheApp/morphe-manager/releases/download/v2.11.0/morphe-manager-2.11.0.apk\n",
    );
    expect(fs.readFileSync(path.join(captureFolder, "events.txt"), "utf8")).toBe("install\ninstall\ninstall\ninstall\npush\n");
    const installedFiles = fs.readFileSync(path.join(captureFolder, "installed.txt"), "utf8");
    expect(installedFiles).toContain("/tmp/synle-bashrc-android.");
    expect(installedFiles).toContain("microg.apk");
    expect(installedFiles).toContain("PixelBoard.apk");
    expect(installedFiles).toContain("NovaGoogleCompanion_1.1.apk");
    expect(installedFiles).toContain("morphe-manager.apk");
  });

  it("fails on a missing fragment without replacing an existing artifact or leaving temporary files", () => {
    fs.mkdirSync(path.join(androidFolder, "build"));
    const output = path.join(androidFolder, "build/android-mobile_debloat.sh");
    fs.writeFileSync(output, "previous artifact\n");
    fs.unlinkSync(path.join(androidFolder, "android-mobile.debloat.sh"));
    const result = build();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("android-mobile.debloat.sh");
    expect(fs.readFileSync(output, "utf8")).toBe("previous artifact\n");
    expect(fs.readdirSync(path.dirname(output))).toMatchInlineSnapshot(`
      [
        "android-mobile_debloat.sh",
      ]
    `);
  });

  it("rejects malformed shell before replacing that artifact", () => {
    fs.mkdirSync(path.join(androidFolder, "build"));
    const output = path.join(androidFolder, "build/android-mobile_debloat.sh");
    fs.writeFileSync(output, "previous artifact\n");
    fs.writeFileSync(path.join(androidFolder, "android-mobile.debloat.sh"), "if\n");
    const result = build();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("syntax error");
    expect(fs.readFileSync(output, "utf8")).toBe("previous artifact\n");
    expect(fs.readdirSync(path.dirname(output))).toMatchInlineSnapshot(`
      [
        "android-mobile_debloat.sh",
      ]
    `);
  });

  it.each([
    ["android-mobile", "debloat", "ADB shell pm uninstall -k --user 0 com.samsung.android.calendar\n", "com.samsung.android.calendar"],
    ["android-mobile", "restore", "ADB shell cmd package install-existing com.samsung.android.calendar\n", "com.samsung.android.calendar"],
    ["android-tv-fire", "debloat", "ADB shell pm uninstall -k --user 0 com.amazon.windowshop\n", "com.amazon.windowshop"],
    ["android-tv-fire", "restore", "ADB shell cmd package install-existing com.amazon.windowshop\n", "com.amazon.windowshop"],
  ])(
    "preserves real %s %s behavior with no device or network access",
    (platform, action, expectedCommand, installedPackage) => {
      const common = fs.readFileSync(path.join(SOURCE_FOLDER, "common-android.sh"), "utf8");
      const platformSource = fs.readFileSync(path.join(SOURCE_FOLDER, `${platform}.sh`), "utf8");
      const entrypoint = fs.readFileSync(path.join(SOURCE_FOLDER, `${platform}.${action}.sh`), "utf8");
      fs.writeFileSync(path.join(androidFolder, `${platform}.sh`), platformSource);
      fs.writeFileSync(path.join(androidFolder, `${platform}.${action}.sh`), entrypoint);
      const result = build();
      expect(result.status, result.stderr).toBe(0);
      const source = `${common}\n${platformSource}\n${entrypoint}`;
      const artifact = fs.readFileSync(path.join(androidFolder, "build", `${platform}_${action}.sh`), "utf8");
      const baseline = runPayload(source, [installedPackage]);
      const generated = runPayload(artifact, [installedPackage]);
      expect(baseline.status, `${baseline.stderr}\n${baseline.stdout.slice(-2000)}`).toBe(0);
      expect(generated.status, `${generated.stderr}\n${generated.stdout.slice(-2000)}`).toBe(0);
      expect(generated.stdout, generated.stderr).toContain(expectedCommand);
      const existingOutput = generated.stdout
        .split("\n")
        .filter((line) => !line.startsWith(">>> downloading latest ") && !line.startsWith(">>> installing APK:"))
        .join("\n");
      expect(existingOutput).toBe(baseline.stdout);
      expect(generated.stderr).toBe(baseline.stderr);
    },
    ANDROID_PARITY_TEST_TIMEOUT_MS,
  );

  it("runs generation after formatter prerequisites during parallel make format", () => {
    fs.writeFileSync(path.join(folder, "Makefile"), fs.readFileSync(MAKEFILE));
    fs.writeFileSync(
      path.join(folder, "fixture.mk"),
      `
.PHONY: format_build_include format_ci_binaries format_script_indexes format_jsdocs format_spec_cleanup format_shell format_prettier build_autocomplete_specs
format_build_include format_ci_binaries format_script_indexes format_jsdocs format_spec_cleanup format_prettier build_autocomplete_specs:
\t@:
format_shell:
\t@printf '%s\\n' '#!/bin/sh' 'label=formatted-android' > docs/android/android-mobile.sh
`,
    );
    const result = spawnSync("make", ["-f", "Makefile", "-f", "fixture.mk", "-j2", "format"], {
      cwd: folder,
      env: SHELL_ENV,
      encoding: "utf8",
      timeout: 5000,
    });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("android-mobile_debloat.sh");
    const generated = runPayload(fs.readFileSync(path.join(androidFolder, "build/android-mobile_debloat.sh"), "utf8"));
    expect(generated.status, generated.stderr).toBe(0);
    expect(generated.stdout).toContain("formatted-android debloat\n");
  });
});

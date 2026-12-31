/** Verify CachyOS application setup and version-aware AppImage installation. */
import { beforeEach, expect, it, vi } from "vitest";
import { fileSystem, getIndexFunction, runScript, setSandboxGlobal } from "./setup.js";

/** Stable fixture values for the shared AppImage updater. */
const REPO = "acme/example-app";
const VERSION = "v2.3.4";
const DESTINATION = "/mock/home/Applications/Example.AppImage";
const ASSET_NAME = "Example-2.3.4-x86_64.AppImage";
const ASSET_URL = `https://github.com/${REPO}/releases/download/${VERSION}/${ASSET_NAME}`;
const STAMP_PATH = `${DESTINATION}.installed.json`;
const STAGE_PATH = `/mock/temp/appimages/Example/${ASSET_NAME}`;

/** Seed shared installer mocks with a current release and harmless file operations. */
beforeEach(() => {
  setSandboxGlobal("IS_SETUP", false);
  setSandboxGlobal("is_gui", true);
  setSandboxGlobal("BASHRC_TEMP_DIR", "/mock/temp");
  setSandboxGlobal("IS_DRY_RUN", false);
  setSandboxGlobal("IS_REFRESH_MODE", false);
  setSandboxGlobal(
    "fetchGitHubReleaseVersion",
    vi.fn(async () => VERSION),
  );
  setSandboxGlobal(
    "getNativeArch",
    vi.fn(() => "x64"),
  );
  setSandboxGlobal(
    "pathExists",
    vi.fn(async () => true),
  );
  setSandboxGlobal(
    "readJson",
    vi.fn(async () => ({ version: VERSION, url: ASSET_URL })),
  );
  setSandboxGlobal(
    "mkdir",
    vi.fn(async () => {}),
  );
  setSandboxGlobal(
    "deleteFile",
    vi.fn(async () => {}),
  );
  setSandboxGlobal(
    "downloadAssetWithFallback",
    vi.fn(async () => true),
  );
  setSandboxGlobal(
    "copyFile",
    vi.fn(async () => {}),
  );
  setSandboxGlobal(
    "writeJson",
    vi.fn(async () => {}),
  );
  setSandboxGlobal("log", vi.fn());
  setSandboxGlobal("fs", { ...getIndexFunction("fs"), chmodSync: vi.fn() });
});

it("skips downloading when installed version and URL match the current release", async () => {
  const installed = await getIndexFunction("downloadAndInstallAppImage")(
    REPO,
    (version) => `Example-${version}-x86_64.AppImage`,
    DESTINATION,
  );

  expect(installed).toBe(true);
  expect(getIndexFunction("downloadAssetWithFallback")).not.toHaveBeenCalled();
  expect(getIndexFunction("copyFile")).not.toHaveBeenCalled();
});

it("forces a reinstall when refresh mode is enabled", async () => {
  setSandboxGlobal("IS_REFRESH_MODE", true);

  const installed = await getIndexFunction("downloadAndInstallAppImage")(
    REPO,
    (version) => `Example-${version}-x86_64.AppImage`,
    DESTINATION,
  );

  expect(installed).toBe(true);
  expect(getIndexFunction("downloadAssetWithFallback")).toHaveBeenCalledWith(REPO, ASSET_URL, STAGE_PATH);
});

it("downloads when the target is missing even if its stamp matches", async () => {
  setSandboxGlobal(
    "pathExists",
    vi.fn(async () => false),
  );

  const installed = await getIndexFunction("downloadAndInstallAppImage")(
    REPO,
    (version) => `Example-${version}-x86_64.AppImage`,
    DESTINATION,
  );

  expect(installed).toBe(true);
  expect(getIndexFunction("downloadAssetWithFallback")).toHaveBeenCalledWith(REPO, ASSET_URL, STAGE_PATH);
});

it("skips downloading in dry-run mode without writing the image stamp", async () => {
  setSandboxGlobal("IS_REFRESH_MODE", true);
  setSandboxGlobal("IS_DRY_RUN", true);

  const installed = await getIndexFunction("downloadAndInstallAppImage")(
    REPO,
    (version) => `Example-${version}-x86_64.AppImage`,
    DESTINATION,
  );

  expect(installed).toBe(true);
  expect(getIndexFunction("downloadAssetWithFallback")).not.toHaveBeenCalled();
  expect(getIndexFunction("copyFile")).not.toHaveBeenCalled();
  expect(getIndexFunction("writeJson")).not.toHaveBeenCalled();
});

it("replaces an outdated AppImage and records its current version and URL", async () => {
  setSandboxGlobal(
    "readJson",
    vi.fn(async () => ({ version: "v2.3.3", url: "https://example.invalid/old.AppImage" })),
  );

  const installed = await getIndexFunction("downloadAndInstallAppImage")(
    REPO,
    (version) => `Example-${version}-x86_64.AppImage`,
    DESTINATION,
  );

  expect(installed).toBe(true);
  expect(getIndexFunction("downloadAssetWithFallback")).toHaveBeenCalledWith(REPO, ASSET_URL, STAGE_PATH);
  expect(getIndexFunction("copyFile")).toHaveBeenCalledWith(STAGE_PATH, DESTINATION);
  expect(getIndexFunction("writeJson")).toHaveBeenCalledWith(
    STAMP_PATH,
    expect.objectContaining({ repo: REPO, version: VERSION, url: ASSET_URL }),
  );
});

it("preserves the prior AppImage and stamp when its replacement download fails", async () => {
  const writeJson = getIndexFunction("writeJson");
  setSandboxGlobal(
    "readJson",
    vi.fn(async () => ({ version: "v2.3.3", url: "https://example.invalid/old.AppImage" })),
  );
  setSandboxGlobal(
    "downloadAssetWithFallback",
    vi.fn(async () => false),
  );

  const installed = await getIndexFunction("downloadAndInstallAppImage")(
    REPO,
    (version) => `Example-${version}-x86_64.AppImage`,
    DESTINATION,
  );

  expect(installed).toBe(false);
  expect(getIndexFunction("copyFile")).not.toHaveBeenCalled();
  expect(writeJson).not.toHaveBeenCalled();
});

it("installs Brave and refreshes all three AppImages from CachyOS setup state", async () => {
  const appImageInstaller = vi.fn(async () => true);
  const flatpakInstaller = vi.fn();
  setSandboxGlobal("IS_SETUP", true);
  setSandboxGlobal("is_gui", true);
  setSandboxGlobal("BASE_HOMEDIR_LINUX", "/mock/home");
  setSandboxGlobal("BASHRC_TEMP_DIR", "/mock/temp");
  setSandboxGlobal(
    "mkdir",
    vi.fn(async () => {}),
  );
  setSandboxGlobal("execBashSync", flatpakInstaller);
  setSandboxGlobal("downloadAndInstallAppImage", appImageInstaller);
  fileSystem["/mock/temp/cachyos_setup_flags"] = "CACHYOS_SETUP_APPS=1\n";

  await runScript("software/scripts/cachyos/desktop-applications.js");

  expect(flatpakInstaller).toHaveBeenCalledWith(
    "flatpak install --user -y flathub com.brave.Browser < /dev/null >> '/mock/temp/fullsetup.log' 2>&1",
    { timeout: 300_000 },
  );
  expect(appImageInstaller.mock.calls.map(([repo, , destination]) => [repo, destination])).toMatchInlineSnapshot(`
    [
      [
        "moonlight-stream/moonlight-qt",
        "/mock/home/Applications/Moonlight.AppImage",
      ],
      [
        "DavidoTek/ProtonUp-Qt",
        "/mock/home/Applications/ProtonUp-Qt.AppImage",
      ],
      [
        "pkgforge-dev/ghostty-appimage",
        "/mock/home/Applications/Ghostty.AppImage",
      ],
    ]
  `);
});

it("skips application setup outside setup mode", async () => {
  const flatpakInstaller = vi.fn();
  setSandboxGlobal("IS_SETUP", false);
  setSandboxGlobal("execBashSync", flatpakInstaller);
  setSandboxGlobal("downloadAndInstallAppImage", vi.fn());

  await runScript("software/scripts/cachyos/desktop-applications.js");

  expect(flatpakInstaller).not.toHaveBeenCalled();
  expect(getIndexFunction("downloadAndInstallAppImage")).not.toHaveBeenCalled();
});

it("fails when CachyOS cannot create the Applications folder", async () => {
  setSandboxGlobal("IS_SETUP", true);
  setSandboxGlobal("is_gui", true);
  setSandboxGlobal("BASE_HOMEDIR_LINUX", "/mock/home");
  setSandboxGlobal("BASHRC_TEMP_DIR", "/mock/temp");
  setSandboxGlobal(
    "pathExists",
    vi.fn(async () => false),
  );
  setSandboxGlobal(
    "mkdir",
    vi.fn(async () => {}),
  );
  fileSystem["/mock/temp/cachyos_setup_flags"] = "CACHYOS_SETUP_APPS=1\n";

  await expect(runScript("software/scripts/cachyos/desktop-applications.js")).rejects.toThrow(
    "CachyOS setup stopped: could not create /mock/home/Applications.",
  );
});

it("fails when the prompt state disables required applications", async () => {
  setSandboxGlobal("IS_SETUP", true);
  setSandboxGlobal("is_gui", true);
  setSandboxGlobal("BASHRC_TEMP_DIR", "/mock/temp");
  fileSystem["/mock/temp/cachyos_setup_flags"] = "CACHYOS_SETUP_APPS=0\n";

  await expect(runScript("software/scripts/cachyos/desktop-applications.js")).rejects.toThrow(
    "CachyOS setup stopped: required GUI applications are disabled in prompt state.",
  );
});

it("fails closed when required application setup lacks a GUI session", async () => {
  setSandboxGlobal("IS_SETUP", true);
  setSandboxGlobal("is_gui", false);
  setSandboxGlobal("BASHRC_TEMP_DIR", "/mock/temp");
  fileSystem["/mock/temp/cachyos_setup_flags"] = "CACHYOS_SETUP_APPS=1\n";

  await expect(runScript("software/scripts/cachyos/desktop-applications.js")).rejects.toThrow(
    "CachyOS setup stopped: required GUI applications need a GUI session.",
  );
});

it("reports required AppImage failures after trying every application", async () => {
  const appImageInstaller = vi.fn(async () => false);
  setSandboxGlobal("IS_SETUP", true);
  setSandboxGlobal("is_gui", true);
  setSandboxGlobal("BASE_HOMEDIR_LINUX", "/mock/home");
  setSandboxGlobal("BASHRC_TEMP_DIR", "/mock/temp");
  setSandboxGlobal(
    "mkdir",
    vi.fn(async () => {}),
  );
  setSandboxGlobal("execBashSync", vi.fn());
  setSandboxGlobal("downloadAndInstallAppImage", appImageInstaller);
  fileSystem["/mock/temp/cachyos_setup_flags"] = "CACHYOS_SETUP_APPS=1\n";

  await expect(runScript("software/scripts/cachyos/desktop-applications.js")).rejects.toThrow(
    "CachyOS setup finished with required application installation errors; review fullsetup.log.",
  );
  expect(appImageInstaller).toHaveBeenCalledTimes(3);
});

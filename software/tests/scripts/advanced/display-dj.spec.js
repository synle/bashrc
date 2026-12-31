import { beforeEach, expect, it, vi } from "vitest";
import { getIndexFunction, runScript, setSandboxGlobal } from "../../setup.js";

/** Prepare a visible non-gaming desktop for Display.DJ installer tests. */
beforeEach(() => {
  setSandboxGlobal("is_gui", true);
  setSandboxGlobal("is_os_cachyos", 0);
  setSandboxGlobal("is_system_gaming", 0);
  setSandboxGlobal("is_os_mac", 0);
  setSandboxGlobal("is_os_windows", 0);
  setSandboxGlobal(
    "downloadAndInstallBinary",
    vi.fn(async () => false),
  );
});

it("skips Display.DJ installation on CachyOS", async () => {
  setSandboxGlobal("is_os_cachyos", 1);

  await expect(runScript("software/scripts/advanced/display-dj.js")).rejects.toMatchObject({
    name: "ScriptSkipError",
    message: "Not installed on CachyOS",
  });
  expect(getIndexFunction("downloadAndInstallBinary")).not.toHaveBeenCalled();
});

it("skips Display.DJ installation on gaming systems", async () => {
  setSandboxGlobal("is_system_gaming", 1);

  await expect(runScript("software/scripts/advanced/display-dj.js")).rejects.toMatchObject({
    name: "ScriptSkipError",
    message: "Not installed on gaming systems",
  });
  expect(getIndexFunction("downloadAndInstallBinary")).not.toHaveBeenCalled();
});

it("installs Display.DJ on a non-gaming desktop", async () => {
  await runScript("software/scripts/advanced/display-dj.js");

  expect(getIndexFunction("downloadAndInstallBinary")).toHaveBeenCalledOnce();
});

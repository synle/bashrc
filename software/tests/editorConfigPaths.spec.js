/** Verifies editor setup chooses existing Linux config folders without dropping legacy candidates. */
import { afterEach, describe, expect, it } from "vitest";
import {
  fetchResponses,
  getIndexFunction,
  getSandboxProcess,
  loadScriptHelpers,
  mockFsDirEntries,
  mockFsExistence,
  setSandboxGlobal,
} from "./setup.js";

/** Restore shared sandbox flags and XDG configuration after each candidate check. */
afterEach(() => {
  delete getSandboxProcess().env.XDG_CONFIG_HOME;
  setSandboxGlobal("is_os_arch_linux", 0);
});

describe.each(["software/scripts/advanced/zed.js", "software/scripts/advanced/lsp/zed.js"])("%s destination", (script) => {
  it("chooses the existing XDG folder before the default", async () => {
    setSandboxGlobal("is_os_arch_linux", 1);
    getSandboxProcess().env.XDG_CONFIG_HOME = "/mock/xdg";
    mockFsExistence["/mock/xdg/zed"] = true;
    mockFsExistence["/mock/home/.config/zed"] = true;
    loadScriptHelpers(script);
    expect(await getIndexFunction("_getPathZed")()).toBe("/mock/xdg/zed");
  });

  it("keeps the default candidate when XDG is empty", async () => {
    setSandboxGlobal("is_os_arch_linux", 1);
    mockFsExistence["/mock/home/.config/zed"] = true;
    loadScriptHelpers(script);
    expect(await getIndexFunction("_getPathZed")()).toBe("/mock/home/.config/zed");
  });

  it("checks the default candidate when the custom XDG folder is absent", async () => {
    setSandboxGlobal("is_os_arch_linux", 1);
    getSandboxProcess().env.XDG_CONFIG_HOME = "/mock/xdg";
    mockFsExistence["/mock/home/.config/zed"] = true;
    loadScriptHelpers(script);
    expect(await getIndexFunction("_getPathZed")()).toBe("/mock/home/.config/zed");
  });

  it("does not create a config folder when neither candidate exists", async () => {
    setSandboxGlobal("is_os_arch_linux", 1);
    loadScriptHelpers(script);
    expect(await getIndexFunction("_getPathZed")()).toBeNull();
  });
});

describe("Sublime Text manual setup", () => {
  it("renders the same XDG, default, and Flatpak folder order as local deployment", async () => {
    loadScriptHelpers("software/scripts/advanced/sublime-text.js");
    const artifacts = [];
    await getIndexFunction("_doSetupScriptWork")(artifacts);
    const setup = artifacts.find((artifact) => artifact.file.endsWith("/sublime-text-setup"));
    expect(setup.data).toContain('for root in "${XDG_CONFIG_HOME:-}" "$HOME/.config" "$HOME/.var/app/com.sublimetext.three/config"; do');
  });
});

describe("Sublime Merge destination", () => {
  it("uses the native Linux folder when no XDG override exists", () => {
    setSandboxGlobal("is_os_arch_linux", 1);
    mockFsDirEntries["/mock/home/.config"] = [{ name: "Sublime Merge", isDirectory: () => true, isFile: () => false }];
    loadScriptHelpers("software/scripts/advanced/sublime-merge.js");
    expect(getIndexFunction("_getPathSublimeMerge")()).toBe("/mock/home/.config/Sublime Merge");
  });

  it("skips when the config path is absent without checking a null path", async () => {
    setSandboxGlobal("is_os_arch_linux", 1);
    mockFsDirEntries["/mock/home/.config"] = [];
    fetchResponses["software/scripts/advanced/sublime-merge-keys.common.jsonc"] = "[]";
    fetchResponses["software/scripts/advanced/sublime-merge-keys.windows.jsonc"] = "[]";
    loadScriptHelpers("software/scripts/advanced/sublime-merge.js");

    const pathChecks = [];
    const originalPathExists = getIndexFunction("pathExists");
    const originalWriteBuildArtifact = getIndexFunction("writeBuildArtifact");
    setSandboxGlobal("pathExists", (targetPath) => {
      pathChecks.push(targetPath);
      return false;
    });
    setSandboxGlobal("writeBuildArtifact", async () => {});

    let error;
    try {
      await getIndexFunction("doWork")();
    } catch (caught) {
      error = caught;
    } finally {
      setSandboxGlobal("pathExists", originalPathExists);
      setSandboxGlobal("writeBuildArtifact", originalWriteBuildArtifact);
    }

    expect(error?.name).toBe("ScriptSkipError");
    expect(pathChecks).toMatchInlineSnapshot(`[]`);
  });
});

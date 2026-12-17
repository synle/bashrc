import { describe, it, expect } from "vitest";

import fs from "fs";

import vm from "vm";

import { getIndexFunction, getIndexConstant } from "./setup.js";

const clone = getIndexFunction("clone");

const code = getIndexFunction("code");

const trimLeftSpaces = getIndexFunction("trimLeftSpaces");

const EDITOR_CONFIGS = getIndexConstant("EDITOR_CONFIGS");

function loadScript(filePath, globals = {}) {
  const source = fs.readFileSync(filePath, "utf-8");
  const sandbox = { ...globals };
  vm.runInNewContext(source.replace(/^(const|let) /gm, "var "), sandbox);
  return sandbox;
}

describe("_deepMerge (browser-config.js)", () => {
  /** Loads just the _deepMerge function. */
  function getDeepMerge() {
    // _deepMerge is a standalone pure function; extract it directly
    const source = fs.readFileSync("software/scripts/advanced/browser-config.js", "utf-8");
    const match = source.match(/function _deepMerge[\s\S]*?^}/m);
    const sandbox = {};
    vm.runInNewContext(match[0], sandbox);
    return sandbox._deepMerge;
  }

  const _deepMerge = getDeepMerge();

  it("should merge flat properties", () => {
    const target = { a: 1 };
    const result = _deepMerge(target, { b: 2 });
    expect(result).toMatchInlineSnapshot(`
      {
        "a": 1,
        "b": 2,
      }
    `);
  });

  it("should overwrite primitive values", () => {
    const result = _deepMerge({ a: 1 }, { a: 2 });
    expect(result.a).toMatchInlineSnapshot(`2`);
  });

  it("should deep merge nested objects", () => {
    const target = { nested: { a: 1, b: 2 } };
    const result = _deepMerge(target, { nested: { b: 3, c: 4 } });
    expect(result.nested).toMatchInlineSnapshot(`
      {
        "a": 1,
        "b": 3,
        "c": 4,
      }
    `);
  });

  it("should overwrite arrays instead of merging them", () => {
    const result = _deepMerge({ arr: [1, 2] }, { arr: [3] });
    expect(result.arr).toMatchInlineSnapshot(`
      [
        3,
      ]
    `);
  });

  it("should overwrite object with array", () => {
    const result = _deepMerge({ a: { x: 1 } }, { a: [1, 2] });
    expect(result.a).toMatchInlineSnapshot(`
      [
        1,
        2,
      ]
    `);
  });

  it("should overwrite array with object", () => {
    const result = _deepMerge({ a: [1] }, { a: { x: 1 } });
    expect(result.a).toMatchInlineSnapshot(`
      {
        "x": 1,
      }
    `);
  });

  it("should return the target object (mutates in place)", () => {
    const target = { a: 1 };
    const result = _deepMerge(target, { b: 2 });
    expect(result).toBe(target);
  });
});

describe("_inferBrowserName (browser-config.js)", () => {
  /** Loads just the _inferBrowserName function. */
  function getInferBrowserName() {
    const source = fs.readFileSync("software/scripts/advanced/browser-config.js", "utf-8");
    const match = source.match(/function _inferBrowserName[\s\S]*?^}/m);
    const sandbox = { path: require("path") };
    vm.runInNewContext(match[0], sandbox);
    return sandbox._inferBrowserName;
  }

  const _inferBrowserName = getInferBrowserName();

  it("should extract Brave-Browser from macOS path", () => {
    expect(_inferBrowserName("/Users/syle/Library/Application Support/BraveSoftware/Brave-Browser/Default")).toMatchInlineSnapshot(
      `"Brave-Browser"`,
    );
  });

  it("should extract Chrome from Linux path", () => {
    expect(_inferBrowserName("/home/syle/.config/google-chrome/Default")).toMatchInlineSnapshot(`"google-chrome"`);
  });

  it("should extract Microsoft Edge from Windows path with User Data", () => {
    expect(_inferBrowserName("/mnt/c/Users/syle/AppData/Local/Microsoft/Edge/User Data/Default")).toMatchInlineSnapshot(`"Edge"`);
  });

  it("should extract Chrome from macOS path", () => {
    expect(_inferBrowserName("/Users/syle/Library/Application Support/Google/Chrome/Default")).toMatchInlineSnapshot(`"Chrome"`);
  });

  it("should handle trailing slash", () => {
    expect(_inferBrowserName("/Users/syle/Library/Application Support/BraveSoftware/Brave-Browser/Default/")).toMatchInlineSnapshot(
      `"Brave-Browser"`,
    );
  });
});

describe("_resolveBrowserOsKey (browser-config.js)", () => {
  /** Loads the _resolveBrowserOsKey function with a given is_os_mac flag. */
  function getResolver(isMac) {
    const source = fs.readFileSync("software/scripts/advanced/browser-config.js", "utf-8");
    const match = source.match(/function _resolveBrowserOsKey[\s\S]*?^}/m);
    const sandbox = { is_os_mac: isMac };
    vm.runInNewContext(match[0], sandbox);
    return sandbox._resolveBrowserOsKey;
  }

  it("should resolve OS_KEY to Command on macOS", () => {
    const resolve = getResolver(true);
    const result = resolve({ 34014: ["OS_KEY+KeyT"] });
    expect(result[34014]).toMatchInlineSnapshot(`
      [
        "Command+KeyT",
      ]
    `);
  });

  it("should resolve OS_KEY to BOTH Control and Alt on Windows/Linux (Ctrl preserved as Brave default + Alt addition)", () => {
    const resolve = getResolver(false);
    const result = resolve({ 34014: ["OS_KEY+KeyT"] });
    expect(result[34014]).toMatchInlineSnapshot(`
      [
        "Control+KeyT",
        "Alt+KeyT",
      ]
    `);
  });

  it("should expand each OS_KEY occurrence to Control and Alt while preserving non-OS_KEY entries", () => {
    const resolve = getResolver(false);
    const result = resolve({ 33007: ["F5", "OS_KEY+Shift+KeyR"] });
    expect(result[33007]).toMatchInlineSnapshot(`
      [
        "F5",
        "Control+Shift+KeyR",
        "Alt+Shift+KeyR",
      ]
    `);
  });

  it("should leave entries without OS_KEY unchanged", () => {
    const resolve = getResolver(true);
    const result = resolve({ 34030: ["F11"] });
    expect(result[34030]).toMatchInlineSnapshot(`
      [
        "F11",
      ]
    `);
  });

  it("should preserve empty arrays so explicitly-cleared bindings stay cleared", () => {
    const resolve = getResolver(false);
    const result = resolve({ 33002: [], 34100: [] });
    expect(result[33002]).toMatchInlineSnapshot(`[]`);
    expect(result[34100]).toMatchInlineSnapshot(`[]`);
  });
});

describe("_getFontDisplayName (fonts.js)", () => {
  const sb = loadScript("software/scripts/fonts.js", {
    log: () => {},
    trimLeftSpaces,
    code,
    fs: { existsSync: () => false },
    path: require("path"),
    BASE_HOMEDIR_LINUX: "/mock",
    is_os_mac: false,
    is_os_windows: false,
    FONTS_DOWNLOAD_URLS: [],
    isForceRefreshStale: () => false,
    deleteFolder: async () => {},
    downloadFile: async () => {},
    writeBuildArtifact: () => {},
  });
  const _getFontDisplayName = sb._getFontDisplayName;

  it("should convert hyphenated filenames to display names", () => {
    expect(_getFontDisplayName("FiraCode-Regular.ttf")).toMatchInlineSnapshot(`"Fira Code Regular"`);
  });

  it("should convert underscores to spaces", () => {
    expect(_getFontDisplayName("Hack_Bold.otf")).toMatchInlineSnapshot(`"Hack Bold"`);
  });

  it("should split camelCase", () => {
    expect(_getFontDisplayName("JetBrainsMono.ttf")).toMatchInlineSnapshot(`"Jet Brains Mono"`);
  });

  it("should handle consecutive uppercase letters", () => {
    expect(_getFontDisplayName("IBMPlexMono.ttf")).toMatchInlineSnapshot(`"IBM Plex Mono"`);
  });

  it("should strip .ttf and .otf extensions", () => {
    expect(_getFontDisplayName("Font.ttf")).toMatchInlineSnapshot(`"Font"`);
    expect(_getFontDisplayName("Font.otf")).toMatchInlineSnapshot(`"Font"`);
  });
});

describe("_extractEmail (git.js)", () => {
  const sb = loadScript("software/scripts/git.js", {
    log: () => {},
    code,
    set: (strings, ...vals) => strings.reduce((r, s, i) => r + s + (vals[i] || ""), ""),
    json: (strings, ...vals) => JSON.stringify(strings.reduce((r, s, i) => r + s + (vals[i] || ""), "")),
    list: (strings, ...vals) => strings.reduce((r, s, i) => r + s + (vals[i] || ""), ""),
    readText: async () => "",
    fs: { existsSync: () => false, readFileSync: () => "" },
    path: require("path"),
    BASE_HOMEDIR_LINUX: "/mock",
    EDITOR_CONFIGS: EDITOR_CONFIGS,
    is_os_mac: false,
    is_os_windows: false,
    is_os_mingw64: false,
    execBash: async () => "",
    writeFile: () => {},
    writeBuildArtifact: () => {},
    registerWithBashSyleProfile: () => {},
  });
  const _extractEmail = sb._extractEmail;

  it("should extract email line from git config", () => {
    const config = "[user]\n\tname = Test\n\temail = test@example.com\n";
    expect(_extractEmail(config)).toMatchInlineSnapshot(`"email = test@example.com"`);
  });

  it("should return empty string for config without email", () => {
    expect(_extractEmail("[user]\n\tname = Test\n")).toMatchInlineSnapshot(`""`);
  });

  it("should return empty string for empty config", () => {
    expect(_extractEmail("")).toMatchInlineSnapshot(`""`);
  });

  it("should handle email with spaces around equals", () => {
    const config = "email  =  user@domain.org";
    expect(_extractEmail(config)).toMatchInlineSnapshot(`"email  =  user@domain.org"`);
  });
});

describe("_convertIgnoredFilesAndFoldersForSublimeText (sublime-text.js)", () => {
  // This is a pure function; extract it directly
  function getConverter() {
    const source = fs.readFileSync("software/scripts/advanced/sublime-text.js", "utf-8");
    const match = source.match(/function _convertIgnoredFilesAndFoldersForSublimeText[\s\S]*?^}/m);
    const sandbox = {};
    vm.runInNewContext(match[0], sandbox);
    return sandbox._convertIgnoredFilesAndFoldersForSublimeText;
  }

  const convert = getConverter();

  it("should strip **/ prefix from VS Code globs", () => {
    expect(convert(["**/node_modules", "**/.git"])).toMatchInlineSnapshot(`
      [
        "node_modules",
        ".git",
      ]
    `);
  });

  it("should leave patterns without **/ prefix unchanged", () => {
    expect(convert(["*.pyc", ".DS_Store"])).toMatchInlineSnapshot(`
      [
        "*.pyc",
        ".DS_Store",
      ]
    `);
  });

  it("should handle empty array", () => {
    expect(convert([])).toMatchInlineSnapshot(`[]`);
  });

  it("should handle undefined input", () => {
    expect(convert()).toMatchInlineSnapshot(`[]`);
  });

  it("should handle mixed patterns", () => {
    expect(convert(["**/dist", "coverage", "**/__pycache__"])).toMatchInlineSnapshot(`
      [
        "dist",
        "coverage",
        "__pycache__",
      ]
    `);
  });
});

describe("_formatMouseKey (sublime-text.js)", () => {
  // Needs clone from index.js
  function getFormatMouseKey() {
    const source = fs.readFileSync("software/scripts/advanced/sublime-text.js", "utf-8");
    const match = source.match(/function _formatMouseKey[\s\S]*?^}/m);
    const sandbox = { clone };
    vm.runInNewContext(match[0], sandbox);
    return sandbox._formatMouseKey;
  }

  const _formatMouseKey = getFormatMouseKey();

  it("should replace OS_KEY in modifiers array", () => {
    const input = [{ modifiers: ["OS_KEY", "shift"] }];
    const result = _formatMouseKey(input, "alt");
    expect(result[0].modifiers).toMatchInlineSnapshot(`
      [
        "alt",
        "shift",
      ]
    `);
  });

  it("should not mutate the original input", () => {
    const input = [{ modifiers: ["OS_KEY"] }];
    _formatMouseKey(input, "super");
    expect(input[0].modifiers).toMatchInlineSnapshot(`
      [
        "OS_KEY",
      ]
    `);
  });

  it("should handle entries without modifiers", () => {
    const input = [{ button: "button1" }];
    const result = _formatMouseKey(input, "alt");
    expect(result[0].modifiers).toBeUndefined();
  });
});

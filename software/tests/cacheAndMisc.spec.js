/** Tests for cacheInMemory, getCachedValue, and miscellaneous under-tested functions. */
import { describe, it, expect, beforeEach } from "vitest";
import { getIndexFunction, getIndexConstant, fileSystem, fetchResponses, mockFsExistence } from "./setup.js";

const cacheInMemory = getIndexFunction("cacheInMemory");
const getCachedValue = getIndexFunction("getCachedValue");
const consolidateHosts = getIndexFunction("consolidateHosts");
const _isDangerousPath = getIndexFunction("_isDangerousPath");
const _isRefreshTarget = getIndexFunction("_isRefreshTarget");
const readList = getIndexFunction("readList");
const readSet = getIndexFunction("readSet");
const isBashSyleStale = getIndexFunction("isBashSyleStale");
const writeConfigToFile = getIndexFunction("writeConfigToFile");
const parseRawArgs = getIndexFunction("parseRawArgs");
const emitBash = getIndexFunction("emitBash");
const echo = getIndexFunction("echo");
const execBashSync = getIndexFunction("execBashSync");

describe("cacheInMemory", () => {
  it("should cache and return the result of the async callback", async () => {
    const key = `test-cache-${Date.now()}`;
    const result = await cacheInMemory(key, async () => "cached-value");
    expect(result).toMatchInlineSnapshot(`"cached-value"`);
  });

  it("should return the cached value on subsequent calls", async () => {
    const key = `test-cache-repeat-${Date.now()}`;
    let callCount = 0;
    const fn = async () => {
      callCount++;
      return "result";
    };
    await cacheInMemory(key, fn);
    await cacheInMemory(key, fn);
    expect(callCount).toMatchInlineSnapshot(`1`);
  });

  it("should return fallback on error and clear cache for retry", async () => {
    const key = `test-cache-error-${Date.now()}`;
    const result = await cacheInMemory(
      key,
      async () => {
        throw new Error("fail");
      },
      "fallback-value",
    );
    expect(result).toMatchInlineSnapshot(`"fallback-value"`);
  });

  it("should retry after a failed call", async () => {
    const key = `test-cache-retry-${Date.now()}`;
    let attempt = 0;
    const fn = async () => {
      attempt++;
      if (attempt === 1) throw new Error("first call fails");
      return "success-on-retry";
    };
    await cacheInMemory(key, fn, "fallback");
    const result = await cacheInMemory(key, fn, "fallback");
    expect(result).toMatchInlineSnapshot(`"success-on-retry"`);
  });
});

describe("getCachedValue", () => {
  it("should return undefined for uncached key", () => {
    expect(getCachedValue(`nonexistent-key-${Date.now()}`)).toBeUndefined();
  });

  it("should return the resolved value after cacheInMemory completes", async () => {
    const key = `test-sync-cache-${Date.now()}`;
    await cacheInMemory(key, async () => "sync-value");
    expect(getCachedValue(key)).toMatchInlineSnapshot(`"sync-value"`);
  });
});

describe("consolidateHosts", () => {
  it("adds www only to one-dot hostnames", () => {
    const result = consolidateHosts(["example.com", "map.google.com", "shop.example.co.uk"]);

    expect(result).toMatchInlineSnapshot(`
      [
        "example.com",
        "www.example.com",
        "map.google.com",
        "shop.example.co.uk",
      ]
    `);
  });

  it("does not synthesize www variants when disabled and keeps upstream entries", () => {
    const result = consolidateHosts(["example.com", "www.map.google.com", "www.example.com"], { addWww: false });

    expect(result).toMatchInlineSnapshot(`
      [
        "example.com",
        "www.map.google.com",
        "www.example.com",
      ]
    `);
  });

  it("should lowercase all hosts", () => {
    const result = consolidateHosts(["Example.COM"]);
    expect(result).toContain("example.com");
    expect(result).toContain("www.example.com");
  });

  it("should deduplicate hosts", () => {
    const result = consolidateHosts(["example.com", "example.com"]);
    const count = result.filter((h) => h === "example.com").length;
    expect(count).toMatchInlineSnapshot(`1`);
  });

  it("should handle empty array", () => {
    expect(consolidateHosts([])).toMatchInlineSnapshot(`[]`);
  });

  it("should handle multiple hosts", () => {
    const result = consolidateHosts(["a.com", "b.org"]);
    expect(result).toContain("a.com");
    expect(result).toContain("www.a.com");
    expect(result).toContain("b.org");
    expect(result).toContain("www.b.org");
  });
});

describe("_isDangerousPath", () => {
  it("should return true for root path", () => {
    expect(_isDangerousPath("/")).toMatchInlineSnapshot(`true`);
  });

  it("should return true for system directories", () => {
    expect(_isDangerousPath("/bin")).toMatchInlineSnapshot(`true`);
    expect(_isDangerousPath("/etc")).toMatchInlineSnapshot(`true`);
    expect(_isDangerousPath("/usr")).toMatchInlineSnapshot(`true`);
    expect(_isDangerousPath("/var")).toMatchInlineSnapshot(`true`);
    expect(_isDangerousPath("/tmp")).toMatchInlineSnapshot(`true`);
    expect(_isDangerousPath("/home")).toMatchInlineSnapshot(`true`);
  });

  it("should return true for home directory itself", () => {
    expect(_isDangerousPath("/mock/home")).toMatchInlineSnapshot(`true`);
  });

  it("should return false for subdirectories of home", () => {
    expect(_isDangerousPath("/mock/home/.config")).toMatchInlineSnapshot(`false`);
  });

  it("should return true for null or empty", () => {
    expect(_isDangerousPath(null)).toMatchInlineSnapshot(`true`);
    expect(_isDangerousPath("")).toMatchInlineSnapshot(`true`);
    expect(_isDangerousPath(undefined)).toMatchInlineSnapshot(`true`);
  });

  it("should return true for dot paths", () => {
    expect(_isDangerousPath(".")).toMatchInlineSnapshot(`true`);
    expect(_isDangerousPath("..")).toMatchInlineSnapshot(`true`);
  });

  it("should return true for shallow paths with fewer than 3 segments", () => {
    expect(_isDangerousPath("/mnt/c")).toMatchInlineSnapshot(`true`);
  });

  it("should return false for deep enough paths", () => {
    expect(_isDangerousPath("/mnt/c/Users")).toMatchInlineSnapshot(`false`);
  });

  it("should strip trailing slashes", () => {
    expect(_isDangerousPath("/bin/")).toMatchInlineSnapshot(`true`);
    expect(_isDangerousPath("/mnt/c/Users/")).toMatchInlineSnapshot(`false`);
  });
});

describe("readList", () => {
  it("should read a file and return a list of lines", async () => {
    fetchResponses["software/scripts/list-test.txt"] = "alpha\nbeta\ncharlie";
    const result = await readList`software/scripts/list-test.txt`;
    expect(result).toMatchInlineSnapshot(`
      [
        "alpha",
        "beta",
        "charlie",
      ]
    `);
  });

  it("should filter out comment lines", async () => {
    fetchResponses["software/scripts/list-comments.txt"] = "alpha\n# comment\nbeta\n// another";
    const result = await readList`software/scripts/list-comments.txt`;
    expect(result).toMatchInlineSnapshot(`
      [
        "alpha",
        "beta",
      ]
    `);
  });

  it("should return empty array for missing file", async () => {
    const result = await readList`software/scripts/nonexistent-list.txt`;
    expect(result).toMatchInlineSnapshot(`[]`);
  });
});

describe("readSet", () => {
  it("should read a file and return a deduplicated list", async () => {
    fetchResponses["software/scripts/set-test.txt"] = "alpha\nbeta\nalpha\ncharlie";
    const result = await readSet`software/scripts/set-test.txt`;
    expect(result).toMatchInlineSnapshot(`
      [
        "alpha",
        "beta",
        "charlie",
      ]
    `);
  });

  it("should filter out comment lines", async () => {
    fetchResponses["software/scripts/set-comments.txt"] = "alpha\n# comment\nbeta";
    const result = await readSet`software/scripts/set-comments.txt`;
    expect(result).toMatchInlineSnapshot(`
      [
        "alpha",
        "beta",
      ]
    `);
  });

  it("should return empty array for missing file", async () => {
    const result = await readSet`software/scripts/nonexistent-set.txt`;
    expect(result).toMatchInlineSnapshot(`[]`);
  });
});

describe("_isRefreshTarget", () => {
  // Note: REFRESH_FILES is empty in the test sandbox (no --refresh= flag),
  // so _isRefreshTarget should always return false by default
  it("should return false when REFRESH_FILES is empty", () => {
    expect(_isRefreshTarget("fzf.js")).toMatchInlineSnapshot(`false`);
    expect(_isRefreshTarget("software/scripts/fzf.js")).toMatchInlineSnapshot(`false`);
  });
});

describe("writeConfigToFile", () => {
  it("should write JSON config to basePath/fileName", async () => {
    const basePath = "/mock/home/.config";
    const fileName = "settings.json";
    const data = { editor: "vim", tabSize: 2 };
    await writeConfigToFile(basePath, fileName, data);
    const result = JSON.parse(fileSystem[`${basePath}/${fileName}`]);
    expect(result.editor).toMatchInlineSnapshot(`"vim"`);
    expect(result.tabSize).toMatchInlineSnapshot(`2`);
  });

  it("should write plain text when isJson is false", async () => {
    const basePath = "/mock/home/.config";
    const fileName = "rc.conf";
    await writeConfigToFile(basePath, fileName, "some text content", false);
    expect(fileSystem[`${basePath}/${fileName}`]).toMatchInlineSnapshot(`"some text content"`);
  });
});

describe("echo", () => {
  it("should not throw", () => {
    expect(() => echo("test message")).not.toThrow();
  });

  it("should not throw with multiple args", () => {
    expect(() => echo("hello", "world")).not.toThrow();
  });
});

describe("emitBash", () => {
  it("should not throw", () => {
    expect(() => emitBash("echo hello")).not.toThrow();
  });
});

describe("execBashSync", () => {
  it("should not throw when executing a command", () => {
    expect(() => execBashSync("echo hello")).not.toThrow();
  });
});

describe("isBashSyleStale", () => {
  it("should return true when BASH_SYLE_PATH does not exist", () => {
    // BASH_SYLE_PATH = /mock/home/.bash_syle — not in mockFsExistence by default
    expect(isBashSyleStale()).toMatchInlineSnapshot(`true`);
  });

  it("should return false when BASH_SYLE_PATH exists and is recent", () => {
    mockFsExistence["/mock/home/.bash_syle"] = { type: "file", mtimeMs: Date.now() - 1000 };
    expect(isBashSyleStale()).toMatchInlineSnapshot(`false`);
  });

  it("should return true when BASH_SYLE_PATH is older than 2 weeks", () => {
    const threeWeeksAgo = Date.now() - 1209600 * 1000 - 1000;
    mockFsExistence["/mock/home/.bash_syle"] = { type: "file", mtimeMs: threeWeeksAgo };
    expect(isBashSyleStale()).toMatchInlineSnapshot(`true`);
  });
});

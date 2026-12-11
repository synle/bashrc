import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mockFsExistence, getIndexFunction, getIndexConstant, setSandboxGlobal } from "./setup.js";

const isPathStale = getIndexFunction("isPathStale");
const isForceRefreshStale = getIndexFunction("isForceRefreshStale");
const DEFAULT_STALE_SECONDS = getIndexConstant("DEFAULT_STALE_SECONDS");

// ---- tests ----

describe("DEFAULT_STALE_SECONDS", () => {
  it("should be 2 weeks in seconds", () => {
    expect(DEFAULT_STALE_SECONDS).toMatchInlineSnapshot(`1209600`);
  });
});

describe("isPathStale", () => {
  beforeEach(() => {
    Object.keys(mockFsExistence).forEach((k) => delete mockFsExistence[k]);
  });

  it("should return true for non-existent path", () => {
    expect(isPathStale("/mock/missing")).toMatchInlineSnapshot(`true`);
  });

  it("should return false for a recently modified path", () => {
    mockFsExistence["/mock/fresh"] = { type: "dir", mtimeMs: Date.now() - 1000 };
    expect(isPathStale("/mock/fresh")).toMatchInlineSnapshot(`false`);
  });

  it("should return true for a path older than 2 weeks", () => {
    const threeWeeksAgo = Date.now() - 1209600 * 1000 - 1000;
    mockFsExistence["/mock/old"] = { type: "dir", mtimeMs: threeWeeksAgo };
    expect(isPathStale("/mock/old")).toMatchInlineSnapshot(`true`);
  });

  it("should return false for a path within the 2-week boundary", () => {
    const justUnder = Date.now() - 1209600 * 1000 + 60000;
    mockFsExistence["/mock/boundary"] = { type: "file", mtimeMs: justUnder };
    expect(isPathStale("/mock/boundary")).toMatchInlineSnapshot(`false`);
  });

  it("should support a custom max age", () => {
    const oneHourAgo = Date.now() - 3600 * 1000 - 1000;
    mockFsExistence["/mock/custom"] = { type: "file", mtimeMs: oneHourAgo };
    expect(isPathStale("/mock/custom", 3600)).toMatchInlineSnapshot(`true`);
    expect(isPathStale("/mock/custom", 7200)).toMatchInlineSnapshot(`false`);
  });

  it("should return true immediately when IS_REFRESH_MODE is enabled", () => {
    setSandboxGlobal("IS_REFRESH_MODE", true);
    try {
      expect(isPathStale("/mock/fresh")).toMatchInlineSnapshot(`true`);
    } finally {
      setSandboxGlobal("IS_REFRESH_MODE", false);
    }
  });
});

describe("isForceRefreshStale", () => {
  beforeEach(() => {
    Object.keys(mockFsExistence).forEach((k) => delete mockFsExistence[k]);
  });

  it("should return false when IS_FORCE_REFRESH is false", () => {
    expect(isForceRefreshStale("/mock/anything")).toMatchInlineSnapshot(`false`);
  });

  it("should return false for non-existent path when IS_FORCE_REFRESH is false", () => {
    expect(isForceRefreshStale("/mock/missing")).toMatchInlineSnapshot(`false`);
  });

  it("should return false for a recently modified path when IS_FORCE_REFRESH is false", () => {
    mockFsExistence["/mock/fresh"] = { type: "dir", mtimeMs: Date.now() - 1000 };
    expect(isForceRefreshStale("/mock/fresh")).toMatchInlineSnapshot(`false`);
  });

  it("should return false for a stale path when IS_FORCE_REFRESH is false", () => {
    const threeWeeksAgo = Date.now() - 1209600 * 1000 - 1000;
    mockFsExistence["/mock/old"] = { type: "dir", mtimeMs: threeWeeksAgo };
    expect(isForceRefreshStale("/mock/old")).toMatchInlineSnapshot(`false`);
  });
});

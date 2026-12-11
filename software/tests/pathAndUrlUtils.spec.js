import { describe, it, expect } from "vitest";
import { getIndexFunction, getIndexConstant } from "./setup.js";

const _looksLikePathOrUrl = getIndexFunction("_looksLikePathOrUrl");
const getFullUrl = getIndexFunction("getFullUrl");

describe("_looksLikePathOrUrl", () => {
  it("should match absolute Unix paths", () => {
    expect(_looksLikePathOrUrl("/usr/local/bin/node")).toMatchInlineSnapshot();
    expect(_looksLikePathOrUrl("/etc/hosts")).toMatchInlineSnapshot();
    expect(_looksLikePathOrUrl("/home/user/.bashrc")).toMatchInlineSnapshot();
  });

  it("should match home-relative paths", () => {
    expect(_looksLikePathOrUrl("~/Documents/file.txt")).toMatchInlineSnapshot();
    expect(_looksLikePathOrUrl("~/.config/settings")).toMatchInlineSnapshot();
  });

  it("should match URLs", () => {
    expect(_looksLikePathOrUrl("https://example.com/path")).toMatchInlineSnapshot();
    expect(_looksLikePathOrUrl("http://localhost:3000")).toMatchInlineSnapshot();
  });

  it("should match Windows paths", () => {
    expect(_looksLikePathOrUrl("C:\\Users\\test\\file.txt")).toMatchInlineSnapshot();
  });

  it("should not match plain words", () => {
    expect(_looksLikePathOrUrl("hello")).toMatchInlineSnapshot();
    expect(_looksLikePathOrUrl("some text here")).toMatchInlineSnapshot();
  });

  it("should not match empty string", () => {
    expect(_looksLikePathOrUrl("")).toMatchInlineSnapshot();
  });

  it("should not match keywords", () => {
    expect(_looksLikePathOrUrl("error")).toMatchInlineSnapshot();
    expect(_looksLikePathOrUrl("success")).toMatchInlineSnapshot();
  });
});

describe("getFullUrl", () => {
  it("should return absolute URLs unchanged", () => {
    expect(getFullUrl("https://example.com/file.js")).toMatchInlineSnapshot();
    expect(getFullUrl("http://localhost/test")).toMatchInlineSnapshot();
  });

  it("should prepend REPO_PREFIX_URL for relative paths", () => {
    const result = getFullUrl("software/scripts/git.js");
    expect(result).toContain("https://");
    expect(result).toContain("software/scripts/git.js");
  });
});

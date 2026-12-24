import { describe, it, expect } from "vitest";

import { getIndexFunction, fetchResponses } from "./setup.js";

const cleanupExtraWhitespaces = getIndexFunction("cleanupExtraWhitespaces");

const convertTextToList = getIndexFunction("convertTextToList");

const convertRawTextToList = getIndexFunction("convertRawTextToList");

const convertTextToHosts = getIndexFunction("convertTextToHosts");

const trimLeftSpaces = getIndexFunction("trimLeftSpaces");

const text = getIndexFunction("text");

const code = getIndexFunction("code");

const list = getIndexFunction("list");

const set = getIndexFunction("set");

const json = getIndexFunction("json");

const readText = getIndexFunction("readText");

const readJson = getIndexFunction("readJson");

const convertTextToSet = getIndexFunction("convertTextToSet");

const trimSpacesOnBothEnd = getIndexFunction("trimSpacesOnBothEnd");

const calculatePercentage = getIndexFunction("calculatePercentage");

const getRootDomainFrom = getIndexFunction("getRootDomainFrom");

const clone = getIndexFunction("clone");

const getFullUrl = getIndexFunction("getFullUrl");

describe("cleanupExtraWhitespaces", () => {
  it("should collapse 3+ consecutive newlines into double newlines", () => {
    expect(cleanupExtraWhitespaces("a\n\n\n\nb")).toMatchInlineSnapshot(`
      "a

      b"
    `);
  });

  it("should preserve double newlines", () => {
    expect(cleanupExtraWhitespaces("a\n\nb")).toMatchInlineSnapshot(`
      "a

      b"
    `);
  });

  it("should preserve single newlines", () => {
    expect(cleanupExtraWhitespaces("a\nb")).toMatchInlineSnapshot(`
      "a
      b"
    `);
  });

  it("should trim leading/trailing whitespace", () => {
    expect(cleanupExtraWhitespaces("  hello  ")).toMatchInlineSnapshot(`"hello"`);
  });

  it("should handle multiple runs of excess newlines", () => {
    expect(cleanupExtraWhitespaces("a\n\n\n\nb\n\n\n\nc")).toMatchInlineSnapshot(`
      "a

      b

      c"
    `);
  });
});

describe("convertTextToList", () => {
  it("should split text into trimmed unique lines", () => {
    expect(convertTextToList("  a\n  b\n  c")).toMatchInlineSnapshot(`
      [
        "a",
        "b",
        "c",
      ]
    `);
  });

  it("should filter out empty lines", () => {
    expect(convertTextToList("a\n\n\nb")).toMatchInlineSnapshot(`
      [
        "a",
        "b",
      ]
    `);
  });

  it("should filter out comment lines starting with //", () => {
    expect(convertTextToList("a\n// comment\nb")).toMatchInlineSnapshot(`
      [
        "a",
        "b",
      ]
    `);
  });

  it("should filter out comment lines starting with #", () => {
    expect(convertTextToList("a\n# comment\nb")).toMatchInlineSnapshot(`
      [
        "a",
        "b",
      ]
    `);
  });

  it("should filter out comment lines starting with *", () => {
    expect(convertTextToList("a\n* comment\nb")).toMatchInlineSnapshot(`
      [
        "a",
        "b",
      ]
    `);
  });

  it("should not deduplicate lines", () => {
    expect(convertTextToList("a\nb\na")).toMatchInlineSnapshot(`
      [
        "a",
        "b",
        "a",
      ]
    `);
  });

  it("should accept multiple text arguments", () => {
    expect(convertTextToList("a\nb", "c\nd")).toMatchInlineSnapshot(`
      [
        "a",
        "b",
        "c",
        "d",
      ]
    `);
  });
});

describe("convertRawTextToList", () => {
  it("should split text into trimmed unique lines", () => {
    expect(convertRawTextToList("  a \n  b \n  c ")).toMatchInlineSnapshot(`
      [
        "a",
        "b",
        "c",
      ]
    `);
  });

  it("should keep comment lines (unlike convertTextToList)", () => {
    const result = convertRawTextToList("a\n// comment\n# hash\nb");
    expect(result).toContain("// comment");
    expect(result).toContain("# hash");
  });

  it("should not deduplicate lines", () => {
    expect(convertRawTextToList("a\nb\na")).toMatchInlineSnapshot(`
      [
        "a",
        "b",
        "a",
      ]
    `);
  });

  it("should include empty string for empty lines", () => {
    const result = convertRawTextToList("a\n\nb");
    expect(result).toContain("");
  });
});

describe("convertTextToHosts", () => {
  it("should extract hostnames from hosts-file format", () => {
    expect(convertTextToHosts("127.0.0.1 localhost")).toMatchInlineSnapshot(`
      [
        "localhost",
      ]
    `);
  });

  it("should strip leading IP addresses", () => {
    expect(convertTextToHosts("0.0.0.0 ads.example.com")).toMatchInlineSnapshot(`
      [
        "ads.example.com",
      ]
    `);
  });

  it("should reject bare IPv4 addresses as hostnames", () => {
    expect(convertTextToHosts("0.0.0.0 0.0.0.0")).toEqual([]);
  });

  it("should handle bare hostnames without IP", () => {
    expect(convertTextToHosts("example.com")).toMatchInlineSnapshot(`
      [
        "example.com",
      ]
    `);
  });

  it("should deduplicate hostnames", () => {
    expect(convertTextToHosts("0.0.0.0 example.com\n0.0.0.0 example.com")).toMatchInlineSnapshot(`
      [
        "example.com",
      ]
    `);
  });

  it("should filter out invalid hostnames", () => {
    const result = convertTextToHosts("0.0.0.0 valid.com\n# comment\n");
    expect(result).toMatchInlineSnapshot(`
      [
        "valid.com",
      ]
    `);
  });

  it("should handle multiple entries", () => {
    const result = convertTextToHosts("127.0.0.1 localhost\n0.0.0.0 ads.tracker.com\nexample.org");
    expect(result).toMatchInlineSnapshot(`
      [
        "localhost",
        "ads.tracker.com",
        "example.org",
      ]
    `);
  });
});

describe("trimLeftSpaces", () => {
  it("should auto-detect indentation from first non-empty line", () => {
    const input = "    line1\n    line2\n    line3";
    expect(trimLeftSpaces(input)).toMatchInlineSnapshot(`
      "line1
      line2
      line3"
    `);
  });

  it("should preserve relative indentation", () => {
    const input = "    line1\n      line2\n    line3";
    expect(trimLeftSpaces(input)).toMatchInlineSnapshot(`
      "line1
        line2
      line3"
    `);
  });

  it("should accept explicit spaceToTrim", () => {
    const input = "    line1\n      line2";
    expect(trimLeftSpaces(input, 2)).toMatchInlineSnapshot(`
      "  line1
          line2"
    `);
  });

  it("should skip empty leading lines when detecting indent", () => {
    const input = "\n    line1\n    line2";
    expect(trimLeftSpaces(input)).toMatchInlineSnapshot(`
      "
      line1
      line2"
    `);
  });

  it("should return text as-is if no leading spaces", () => {
    expect(trimLeftSpaces("no indent\nhere")).toMatchInlineSnapshot(`
      "no indent
      here"
    `);
  });

  it("should not remove more spaces than a line has", () => {
    const input = "      line1\n  line2";
    expect(trimLeftSpaces(input)).toMatchInlineSnapshot(`
      "line1
      line2"
    `);
  });
});

describe("text", () => {
  it("should concatenate template parts", () => {
    const result = text`hello world`;
    expect(result).toMatchInlineSnapshot(`"hello world"`);
  });

  it("should splice interpolated values", () => {
    const name = "world";
    const result = text`hello ${name}`;
    expect(result).toMatchInlineSnapshot(`"hello world"`);
  });

  it("should treat null as empty string", () => {
    const result = text`hello ${null} world`;
    expect(result).toMatchInlineSnapshot(`"hello  world"`);
  });

  it("should treat undefined as empty string", () => {
    const result = text`hello ${undefined} world`;
    expect(result).toMatchInlineSnapshot(`"hello  world"`);
  });

  it("should unescape dollar-brace syntax", () => {
    const result = text`echo \${HOME}`;
    expect(result).toMatchInlineSnapshot(`"echo \${HOME}"`);
  });

  it("should return empty string for empty template", () => {
    const result = text``;
    expect(result).toMatchInlineSnapshot(`""`);
  });

  it("should stringify non-string interpolated values", () => {
    const result = text`count=${42}`;
    expect(result).toMatchInlineSnapshot(`"count=42"`);
  });

  it("should preserve whitespace and newlines as-is", () => {
    const result = text`  line1
  line2  `;
    expect(result).toMatchInlineSnapshot(`
      "  line1
        line2  "
    `);
  });

  it("should handle multiple interpolated values", () => {
    const a = "foo";
    const b = "bar";
    const result = text`${a} and ${b}`;
    expect(result).toMatchInlineSnapshot(`"foo and bar"`);
  });

  it("should unescape backticks and backslashes", () => {
    const result = text`echo \\\${HOME}`;
    expect(result).toMatchInlineSnapshot(`"echo \\\${HOME}"`);
  });
});

describe("code", () => {
  it("should dedent and trim the result", () => {
    const result = code`
      line1
      line2
    `;
    expect(result).toMatchInlineSnapshot(`
      "line1
      line2"
    `);
  });

  it("should trim trailing whitespace from each line", () => {
    const result = code`
      line1${" "}
      line2${"   "}
    `;
    expect(result).toMatchInlineSnapshot(`
      "line1
      line2"
    `);
  });

  it("should preserve dollar-brace syntax", () => {
    const result = code`echo \${HOME}`;
    expect(result).toMatchInlineSnapshot(`"echo \${HOME}"`);
  });

  it("should splice interpolated values", () => {
    const tool = "starship";
    const result = code`
      if type -P ${tool} &>/dev/null; then
        eval "\$(${tool} init bash)"
      fi
    `;
    expect(result).toContain("if type -P starship &>/dev/null; then");
    expect(result).toContain('eval "$(starship init bash)"');
  });

  it("should return empty string for empty template", () => {
    const result = code``;
    expect(result).toMatchInlineSnapshot(`""`);
  });

  it("should handle single line", () => {
    const result = code`  echo hello  `;
    expect(result).toMatchInlineSnapshot(`"echo hello"`);
  });

  it("should preserve relative indentation", () => {
    const result = code`
      function foo() {
        echo "hello"
      }
    `;
    expect(result).toMatchInlineSnapshot(`
      "function foo() {
        echo "hello"
      }"
    `);
  });
});

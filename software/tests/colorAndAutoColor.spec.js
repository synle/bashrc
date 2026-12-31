import { describe, it, expect } from "vitest";

import { getIndexFunction } from "./setup.js";

const color = getIndexFunction("color");

const _getAutoColor = getIndexFunction("_getAutoColor");

const _applyAutoColor = getIndexFunction("_applyAutoColor");

function getColorCode(text) {
  const fn = _getAutoColor(text);
  if (!fn) return null;
  // Apply the function to a probe string and extract the ANSI code
  const result = fn("X");
  const match = result.match(/\x1b\[([0-9;]+m)/);
  return match ? match[1] : null;
}

const CODES = {
  bgRed: "1;38;2;255;255;255;48;2;165;0;0m",
  bgYellow: "43;30m",
  bgOrange: "48;5;208;30m",
  bgCyan: "46;30m",
  bgMagenta: "45;97;1m",
  green: "32m",
  yellow: "33m",
  cyan: "36m",
  red: "1;31m",
  magenta: "35m",
  orange: "38;5;208m",
  blue: "34m",
  dim: "2m",
  boldYellow: "1;33m",
  boldCyan: "1;36m",
  boldMagenta: "1;35m",
};

describe("color", () => {
  it("should wrap string with ANSI escape codes", () => {
    const result = color("hello", "32m");
    expect(result).toMatchInlineSnapshot(`"[32mhello[0m"`);
  });

  it("should handle empty string", () => {
    const result = color("", "31m");
    expect(result).toMatchInlineSnapshot(`"[31m[0m"`);
  });
});

describe("_getAutoColor", () => {
  // ---- error keywords ----
  it("should return colorBgRed for 'error'", () => {
    expect(getColorCode("something error happened")).toMatchInlineSnapshot(`"1;38;2;255;255;255;48;2;165;0;0m"`);
  });

  it("should return colorBgRed for 'fail'", () => {
    expect(getColorCode("build fail")).toMatchInlineSnapshot(`"1;38;2;255;255;255;48;2;165;0;0m"`);
  });

  it("should return colorBgRed for 'failed'", () => {
    expect(getColorCode("task failed")).toMatchInlineSnapshot(`"1;38;2;255;255;255;48;2;165;0;0m"`);
  });

  it("should return colorBgRed for 'err'", () => {
    expect(getColorCode("err something broke")).toMatchInlineSnapshot(`"1;38;2;255;255;255;48;2;165;0;0m"`);
  });

  it("should return colorBgRed for 'failure'", () => {
    expect(getColorCode("build failure")).toMatchInlineSnapshot(`"1;38;2;255;255;255;48;2;165;0;0m"`);
  });

  it("should return colorBgRed for 'failing'", () => {
    expect(getColorCode("test failing")).toMatchInlineSnapshot(`"1;38;2;255;255;255;48;2;165;0;0m"`);
  });

  it("should return colorBgRed for 'errors'", () => {
    expect(getColorCode("found errors")).toMatchInlineSnapshot(`"1;38;2;255;255;255;48;2;165;0;0m"`);
  });

  it("should return colorBgRed for 'failures'", () => {
    expect(getColorCode("3 failures")).toMatchInlineSnapshot(`"1;38;2;255;255;255;48;2;165;0;0m"`);
  });

  it("should match error keyword at start of string", () => {
    expect(getColorCode("error at line 5")).toMatchInlineSnapshot(`"1;38;2;255;255;255;48;2;165;0;0m"`);
  });

  it("should match error keyword at end of string", () => {
    expect(getColorCode("something error")).toMatchInlineSnapshot(`"1;38;2;255;255;255;48;2;165;0;0m"`);
  });

  it("should be case-insensitive for error keywords", () => {
    expect(getColorCode("ERROR happened")).toMatchInlineSnapshot(`"1;38;2;255;255;255;48;2;165;0;0m"`);
    expect(getColorCode("Failed build")).toMatchInlineSnapshot(`"1;38;2;255;255;255;48;2;165;0;0m"`);
  });

  // ---- success keywords ----
  it("should return colorGreen for 'done'", () => {
    expect(getColorCode("task done")).toMatchInlineSnapshot(`"32m"`);
  });

  it("should return colorGreen for 'success'", () => {
    expect(getColorCode("build success")).toMatchInlineSnapshot(`"32m"`);
  });

  it("should return colorGreen for 'finished'", () => {
    expect(getColorCode("job finished")).toMatchInlineSnapshot(`"32m"`);
  });

  it("should return colorGreen for 'complete'", () => {
    expect(getColorCode("download complete")).toMatchInlineSnapshot(`"32m"`);
  });

  it("should return colorGreen for 'completed'", () => {
    expect(getColorCode("task completed")).toMatchInlineSnapshot(`"32m"`);
  });

  it("should return colorGreen for 'accept'", () => {
    expect(getColorCode("accept changes")).toMatchInlineSnapshot(`"32m"`);
  });

  it("should return colorGreen for 'accepted'", () => {
    expect(getColorCode("changes accepted")).toMatchInlineSnapshot(`"32m"`);
  });

  it("should return colorGreen for 'succeed'", () => {
    expect(getColorCode("tests succeed")).toMatchInlineSnapshot(`"32m"`);
  });

  it("should return colorGreen for 'succeeded'", () => {
    expect(getColorCode("build succeeded")).toMatchInlineSnapshot(`"32m"`);
  });

  it("should return colorGreen for 'succeeds'", () => {
    expect(getColorCode("test succeeds")).toMatchInlineSnapshot(`"32m"`);
  });

  it("should NOT match 'autocomplete' as success", () => {
    expect(getColorCode("setup autocomplete")).not.toBe(CODES.green);
  });

  it("should NOT match 'autocompleted' as success", () => {
    expect(getColorCode("autocompleted task")).not.toBe(CODES.green);
  });

  it("should match 'complete' at start of line", () => {
    expect(getColorCode("complete")).toMatchInlineSnapshot(`"32m"`);
  });

  it("should match 'done' at start of line", () => {
    expect(getColorCode("done building")).toMatchInlineSnapshot(`"32m"`);
  });

  it("should be case-insensitive for success keywords", () => {
    expect(getColorCode("DONE")).toMatchInlineSnapshot(`"32m"`);
    expect(getColorCode("Success")).toMatchInlineSnapshot(`"32m"`);
  });

  // ---- > marker (level = marker count - 1) ----
  it("should return colorYellow for > (level 0)", () => {
    expect(getColorCode("> hello")).toMatchInlineSnapshot(`"33m"`);
  });

  it("should return colorGreen for >> (level 1)", () => {
    expect(getColorCode(">> hello")).toMatchInlineSnapshot(`"32m"`);
  });

  it("should return colorCyan for >>> (level 2)", () => {
    expect(getColorCode(">>> hello")).toMatchInlineSnapshot(`"36m"`);
  });

  it("should return colorBlue for >>>> (level 3)", () => {
    expect(getColorCode(">>>> hello")).toMatchInlineSnapshot(`"34m"`);
  });

  it("should return colorMagenta for >>>>> (level 4+)", () => {
    expect(getColorCode(">>>>> hello")).toMatchInlineSnapshot(`"35m"`);
  });

  // ---- < marker ----
  it("should return colorOrange for < (level 0)", () => {
    expect(getColorCode("< hello")).toMatchInlineSnapshot(`"38;5;208m"`);
  });

  it("should return colorRed for << (level 1)", () => {
    expect(getColorCode("<< hello")).toMatchInlineSnapshot(`"1;31m"`);
  });

  it("should return colorBlue for <<< (level 2)", () => {
    expect(getColorCode("<<< hello")).toMatchInlineSnapshot(`"34m"`);
  });

  it("should return colorMagenta for <<<< (level 3)", () => {
    expect(getColorCode("<<<< hello")).toMatchInlineSnapshot(`"35m"`);
  });

  it("should return colorMagenta for <<<<< (level 4+)", () => {
    expect(getColorCode("<<<<< hello")).toMatchInlineSnapshot(`"35m"`);
  });

  // ---- ## marker (bold foreground colors) ----
  it("should return colorBoldYellow for ## (level 1)", () => {
    expect(getColorCode("## header")).toMatchInlineSnapshot(`"1;33m"`);
  });

  it("should return colorBoldCyan for ### (level 2)", () => {
    expect(getColorCode("### header")).toMatchInlineSnapshot(`"1;36m"`);
  });

  it("should return colorBoldMagenta for #### (level 3)", () => {
    expect(getColorCode("#### header")).toMatchInlineSnapshot(`"1;35m"`);
  });

  it("should return colorOrange for ##### (level 4+)", () => {
    expect(getColorCode("##### header")).toMatchInlineSnapshot(`"38;5;208m"`);
  });

  // ---- path/URL detection ----
  it("should return colorDim for absolute unix path", () => {
    expect(getColorCode("/usr/local/bin/node")).toMatchInlineSnapshot(`"2m"`);
  });

  it("should return colorDim for home-relative path", () => {
    expect(getColorCode("~/.bash_syle")).toMatchInlineSnapshot(`"2m"`);
  });

  it("should return colorDim for https URL", () => {
    expect(getColorCode("https://example.com/file.txt")).toMatchInlineSnapshot(`"2m"`);
  });

  it("should return colorDim for http URL", () => {
    expect(getColorCode("http://example.com/api")).toMatchInlineSnapshot(`"2m"`);
  });

  it("should return colorDim for Windows-style path", () => {
    expect(getColorCode("C:\\Users\\me\\file.txt")).toMatchInlineSnapshot(`"2m"`);
  });

  it("should NOT return colorDim for mixed text with a path", () => {
    expect(getColorCode("installing to /usr/local/bin")).not.toBe(CODES.dim);
  });

  it("should NOT return colorDim for plain text", () => {
    expect(getColorCode("just some text")).toBeNull();
  });

  // ---- no match ----
  it("should return null for plain text", () => {
    expect(_getAutoColor("just some text")).toBeNull();
  });

  it("should return null for empty string", () => {
    expect(_getAutoColor("")).toBeNull();
  });
});

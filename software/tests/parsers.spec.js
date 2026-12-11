import { describe, it, expect } from "vitest";
import { getIndexFunction } from "./setup.js";

const parseString = getIndexFunction("parseString");
const parseInteger = getIndexFunction("parseInteger");
const parseBoolean = getIndexFunction("parseBoolean");

// ---- tests ----

describe("parseString", () => {
  it("should return trimmed string", () => {
    expect(parseString("  hello  ")).toMatchInlineSnapshot();
  });

  it("should return empty string for null/undefined", () => {
    expect(parseString(null)).toMatchInlineSnapshot();
    expect(parseString(undefined)).toMatchInlineSnapshot();
  });

  it("should convert numbers to string", () => {
    expect(parseString("42")).toMatchInlineSnapshot();
  });

  it("should return empty string for empty string", () => {
    expect(parseString("")).toMatchInlineSnapshot();
  });
});

describe("parseInteger", () => {
  it("should parse a numeric string", () => {
    expect(parseInteger("42")).toMatchInlineSnapshot();
  });

  it("should return default when parsing fails", () => {
    expect(parseInteger("abc", 10)).toMatchInlineSnapshot();
  });

  it("should return default for empty string", () => {
    expect(parseInteger("", 5)).toMatchInlineSnapshot();
  });

  it("should clamp to min/max with 3 arguments", () => {
    expect(parseInteger("1", 5, 20)).toMatchInlineSnapshot();
    expect(parseInteger("50", 5, 20)).toMatchInlineSnapshot();
    expect(parseInteger("10", 5, 20)).toMatchInlineSnapshot();
  });

  it("should use minValue as default when value is NaN with 3 args", () => {
    expect(parseInteger("abc", 5, 20)).toMatchInlineSnapshot();
  });

  it("should handle negative numbers", () => {
    expect(parseInteger("-3", 0)).toMatchInlineSnapshot();
  });

  it("should parse leading numeric portion of mixed string", () => {
    expect(parseInteger("42abc", 0)).toMatchInlineSnapshot();
  });
});

describe("parseBoolean", () => {
  it('should return true for "true"', () => {
    expect(parseBoolean("true")).toMatchInlineSnapshot();
  });

  it('should return true for "TRUE" (case-insensitive)', () => {
    expect(parseBoolean("TRUE")).toMatchInlineSnapshot();
  });

  it('should return true for "1"', () => {
    expect(parseBoolean("1")).toMatchInlineSnapshot();
  });

  it('should return false for "false"', () => {
    expect(parseBoolean("false")).toMatchInlineSnapshot();
  });

  it('should return false for "0"', () => {
    expect(parseBoolean("0")).toMatchInlineSnapshot();
  });

  it("should return false for empty/null", () => {
    expect(parseBoolean("")).toMatchInlineSnapshot();
    expect(parseBoolean(null)).toMatchInlineSnapshot();
  });

  it("should return false for random strings", () => {
    expect(parseBoolean("yes")).toMatchInlineSnapshot();
    expect(parseBoolean("no")).toMatchInlineSnapshot();
  });
});

import { describe, it, expect, beforeEach } from "vitest";

import { getIndexFunction, getSandboxProcess } from "./setup.js";

const parseRawArgs = getIndexFunction("parseRawArgs");

describe("parseRawArgs", () => {
  let proc;

  beforeEach(() => {
    proc = getSandboxProcess();
    // reset env vars that parseRawArgs sets
    delete proc.env.TEST_SCRIPT_FILES;
    delete proc.env.REFRESH_FILES;
    delete proc.env.IS_FORCE_REFRESH;
    delete proc.env.IS_SETUP;
    delete proc.env.IS_DEBUG;
    delete proc.env.IS_DRY_RUN;
    delete proc.env.IS_REMOVE_MODE;
    delete proc.env.NO_COLOR;
    delete proc.env.PRESETS_JSON;
  });

  it("should parse --debug flag", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--debug"]);
    const result = parseRawArgs();
    expect(result.debug).toMatchInlineSnapshot();
    expect(proc.env.IS_DEBUG).toMatchInlineSnapshot();
  });

  it("should parse -D shorthand for debug", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["-D"]);
    const result = parseRawArgs();
    expect(result.debug).toMatchInlineSnapshot();
  });

  it("should parse --dryrun flag", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--dryrun"]);
    const result = parseRawArgs();
    expect(result.dryrun).toMatchInlineSnapshot();
    expect(proc.env.IS_DRY_RUN).toMatchInlineSnapshot();
  });

  it("should parse --dry-run alias", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--dry-run"]);
    const result = parseRawArgs();
    expect(result.dryrun).toMatchInlineSnapshot();
  });

  it("should parse --remove flag", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--remove"]);
    const result = parseRawArgs();
    expect(result.remove).toMatchInlineSnapshot();
    expect(proc.env.IS_REMOVE_MODE).toMatchInlineSnapshot();
  });

  it("should parse --no-color flag", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--no-color"]);
    parseRawArgs();
    expect(proc.env.NO_COLOR).toMatchInlineSnapshot();
  });

  it("should treat bare args as file names", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["git.js", "vim-config.js"]);
    const result = parseRawArgs();
    expect(result.files).toMatchInlineSnapshot();
  });

  it("should track plain bare args separately in bareArgs[] for downstream fallback", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["git.js", "editors"]);
    const result = parseRawArgs();
    expect(result.bareArgs).toMatchInlineSnapshot();
    expect(proc.env.BASHRC_BARE_ARGS).toMatchInlineSnapshot();
  });

  it("should NOT track --files= entries as bare args (explicit flag is strict)", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--files=git.js", "vim-config.js"]);
    const result = parseRawArgs();
    expect(result.bareArgs).toMatchInlineSnapshot();
    expect(result.files).toMatchInlineSnapshot();
  });

  it("should treat @xxx bare arg as a strict preset request (skip script search)", () => {
    proc.env.PRESETS_JSON = JSON.stringify({
      llm: { files: ["claude.js", "copilot.js"] },
    });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["@llm"]);
    const result = parseRawArgs();
    expect(result.presets).toMatchInlineSnapshot();
    expect(result.files).toMatchInlineSnapshot();
    // @xxx is NOT a bare-arg-eligible candidate; it routed directly to the preset path.
    expect(result.bareArgs).toMatchInlineSnapshot();
  });

  it("should apply an explicit prefix wildcard to an at-sign selector", () => {
    proc.env.PRESETS_JSON = JSON.stringify({
      editors: { files: ["vim.js"] },
      browsers: { files: ["brave.js"] },
    });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["@edit*"]);
    const result = parseRawArgs();
    expect(result.presets).toMatchInlineSnapshot();
    expect(result.files).toMatchInlineSnapshot();
  });

  it("should strip leading @ from --preset=@xxx (symmetry with bare @xxx)", () => {
    proc.env.PRESETS_JSON = JSON.stringify({
      llm: { files: ["claude.js"] },
    });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset=@llm"]);
    const result = parseRawArgs();
    expect(result.presets).toMatchInlineSnapshot();
    expect(result.files).toMatchInlineSnapshot();
  });

  it("should reject an at-sign abbreviation without an explicit wildcard", () => {
    proc.env.PRESETS_JSON = JSON.stringify({
      editors: { files: ["a.js"] },
      "editor-pro": { files: ["b.js"] },
    });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["@editor"]);
    expect(() => parseRawArgs()).toThrow(/Unknown preset "editor"/);
    expect(proc.env.TEST_SCRIPT_FILES).toBeUndefined();
  });

  it("should treat lone @ as a no-op (empty preset name)", () => {
    proc.env.PRESETS_JSON = JSON.stringify({ lightweight: { files: ["a.js"] } });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["@"]);
    const result = parseRawArgs();
    expect(result.presets).toMatchInlineSnapshot();
    expect(result.files).toMatchInlineSnapshot();
  });

  it("should handle invalid JSON gracefully", () => {
    proc.env.BASHRC_RAW_ARGS = "not valid json";
    const result = parseRawArgs();
    expect(result.files).toMatchInlineSnapshot();
  });

  it("should handle combined flags and files", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--debug", "--files=git.js", "fzf.js"]);
    const result = parseRawArgs();
    expect(result.debug).toMatchInlineSnapshot();
    expect(result.files).toMatchInlineSnapshot();
  });

  it("should skip empty --files= value", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--files="]);
    const result = parseRawArgs();
    expect(result.files).toMatchInlineSnapshot();
  });

  it("should skip empty --refresh= value but still set forceRefresh", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--refresh="]);
    const result = parseRawArgs();
    expect(result.forceRefresh).toMatchInlineSnapshot();
    expect(result.files).toMatchInlineSnapshot();
    expect(result.refreshFiles).toMatchInlineSnapshot();
  });

  it("should append --refresh= values to already-set files and refreshFiles", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--refresh=a.js", "--refresh=b.js"]);
    const result = parseRawArgs();
    expect(result.files).toMatchInlineSnapshot();
    expect(result.refreshFiles).toMatchInlineSnapshot();
    expect(result.forceRefresh).toMatchInlineSnapshot();
  });

  it("should silently ignore unknown dash-prefixed flags", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--not-a-real-flag"]);
    const result = parseRawArgs();
    expect(result.files).toMatchInlineSnapshot();
    expect(result.bareArgs).toMatchInlineSnapshot();
  });

  it("should skip non-string preset references and empty file entries during expansion", () => {
    proc.env.PRESETS_JSON = JSON.stringify({
      a: { presets: [123, "b"] },
      b: { files: ["", "b.js"] },
    });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset=a"]);
    const result = parseRawArgs();
    expect(result.files).toMatchInlineSnapshot();
  });
  it("should detect a direct self-reference cycle", () => {
    proc.env.PRESETS_JSON = JSON.stringify({
      loop: { presets: ["loop"], files: ["a.js"] },
    });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset=loop"]);
    expect(() => parseRawArgs()).toThrow(/Preset cycle detected/);
    expect(() => parseRawArgs()).toThrow(/loop -> loop/);
  });

  it("should detect a transitive cycle (A -> B -> A)", () => {
    proc.env.PRESETS_JSON = JSON.stringify({
      a: { presets: ["b"] },
      b: { presets: ["a"] },
    });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset=a"]);
    expect(() => parseRawArgs()).toThrow(/Preset cycle detected/);
    expect(() => parseRawArgs()).toThrow(/a -> b -> a/);
  });

  it("should detect a deeper transitive cycle (A -> B -> C -> A)", () => {
    proc.env.PRESETS_JSON = JSON.stringify({
      a: { presets: ["b"] },
      b: { presets: ["c"] },
      c: { presets: ["a"] },
    });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset=a"]);
    expect(() => parseRawArgs()).toThrow(/a -> b -> c -> a/);
  });

  it("should throw when a sub-preset references an unknown preset name", () => {
    proc.env.PRESETS_JSON = JSON.stringify({
      a: { presets: ["does-not-exist"] },
    });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset=a"]);
    expect(() => parseRawArgs()).toThrow(/Unknown preset "does-not-exist".*referenced from "a"/);
  });
});

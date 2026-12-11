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

  it("should return defaults when BASHRC_RAW_ARGS is empty", () => {
    proc.env.BASHRC_RAW_ARGS = "[]";
    const result = parseRawArgs();
    expect(result.files).toMatchInlineSnapshot(`""`);
    expect(result.forceRefresh).toMatchInlineSnapshot(`false`);
    expect(result.debug).toMatchInlineSnapshot(`false`);
    expect(result.dryrun).toMatchInlineSnapshot(`false`);
    expect(result.remove).toMatchInlineSnapshot(`false`);
    expect(result.presets).toMatchInlineSnapshot(`[]`);
    expect(result.setup).toMatchInlineSnapshot(`false`);
  });

  it("should parse --files= flag", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--files=git.js"]);
    const result = parseRawArgs();
    expect(result.files).toMatchInlineSnapshot(`"git.js"`);
    expect(proc.env.TEST_SCRIPT_FILES).toMatchInlineSnapshot(`"git.js"`);
  });

  it("should parse -files= flag (single dash)", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["-files=fzf.js"]);
    const result = parseRawArgs();
    expect(result.files).toMatchInlineSnapshot(`"fzf.js"`);
  });

  it("should accumulate multiple --files= flags", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--files=a.js", "--files=b.js"]);
    const result = parseRawArgs();
    expect(result.files).toMatchInlineSnapshot(`"a.js,b.js"`);
  });

  it("should parse --force-refresh flag", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--force-refresh"]);
    const result = parseRawArgs();
    expect(result.forceRefresh).toMatchInlineSnapshot(`true`);
    expect(proc.env.IS_FORCE_REFRESH).toMatchInlineSnapshot(`"1"`);
  });

  it("should parse --force shorthand", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--force"]);
    const result = parseRawArgs();
    expect(result.forceRefresh).toMatchInlineSnapshot(`true`);
  });

  it("should parse -f shorthand", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["-f"]);
    const result = parseRawArgs();
    expect(result.forceRefresh).toMatchInlineSnapshot(`true`);
  });

  it("should parse --refresh= flag and set both files and forceRefresh", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--refresh=fzf.js,fonts.js"]);
    const result = parseRawArgs();
    expect(result.files).toMatchInlineSnapshot(`"fzf.js,fonts.js"`);
    expect(result.refreshFiles).toMatchInlineSnapshot(`"fzf.js,fonts.js"`);
    expect(result.forceRefresh).toMatchInlineSnapshot(`true`);
    expect(proc.env.REFRESH_FILES).toMatchInlineSnapshot(`"fzf.js,fonts.js"`);
  });

  it("should expand --preset=lightweight into its file list", () => {
    proc.env.PRESETS_JSON = JSON.stringify({
      lightweight: { files: ["git.js", "vim.js"] },
    });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset=lightweight"]);
    const result = parseRawArgs();
    expect(result.presets).toMatchInlineSnapshot(`
      [
        "lightweight",
      ]
    `);
    expect(result.files).toMatchInlineSnapshot(`"git.js,vim.js"`);
    expect(proc.env.TEST_SCRIPT_FILES).toMatchInlineSnapshot(`"git.js,vim.js"`);
  });

  it("should accept --presets= alias (plural)", () => {
    proc.env.PRESETS_JSON = JSON.stringify({
      lightweight: { files: ["git.js"] },
    });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--presets=lightweight"]);
    const result = parseRawArgs();
    expect(result.presets).toMatchInlineSnapshot(`
      [
        "lightweight",
      ]
    `);
    expect(result.files).toMatchInlineSnapshot(`"git.js"`);
  });

  it("should compose multiple presets (files union)", () => {
    proc.env.PRESETS_JSON = JSON.stringify({
      a: { files: ["a.js"] },
      b: { files: ["b.js"] },
    });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset=a,b"]);
    const result = parseRawArgs();
    expect(result.presets).toMatchInlineSnapshot(`
      [
        "a",
        "b",
      ]
    `);
    expect(result.files).toMatchInlineSnapshot(`"a.js,b.js"`);
  });

  it("should compose --preset with explicit --files=", () => {
    proc.env.PRESETS_JSON = JSON.stringify({ lightweight: { files: ["a.js"] } });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--files=extra.js", "--preset=lightweight"]);
    const result = parseRawArgs();
    expect(result.files).toMatchInlineSnapshot(`"extra.js,a.js"`);
  });

  it("should throw on unknown preset name", () => {
    proc.env.PRESETS_JSON = JSON.stringify({ lightweight: { files: ["a.js"] } });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset=does-not-exist"]);
    expect(() => parseRawArgs()).toThrow(/Unknown preset "does-not-exist"/);
  });

  it("should resolve an explicit prefix wildcard with one match", () => {
    proc.env.PRESETS_JSON = JSON.stringify({
      editors: { files: ["a.js"] },
      browsers: { files: ["b.js"] },
    });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset=editor*"]);
    const result = parseRawArgs();
    expect(result.presets).toMatchInlineSnapshot(`
      [
        "editors",
      ]
    `);
    expect(result.files).toMatchInlineSnapshot(`"a.js"`);
  });

  it("should resolve a case-insensitive exact match", () => {
    proc.env.PRESETS_JSON = JSON.stringify({ Lightweight: { files: ["a.js"] } });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset=LIGHTWEIGHT"]);
    const result = parseRawArgs();
    expect(result.presets).toMatchInlineSnapshot(`
      [
        "Lightweight",
      ]
    `);
  });

  it("should collect multiple preset matches for confirmation before execution", () => {
    proc.env.PRESETS_JSON = JSON.stringify({
      editors: { files: ["a.js"] },
      "editor-pro": { files: ["b.js"] },
    });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset=editor*"]);
    const { files, presets, confirmations } = parseRawArgs();
    expect({ files, presets, confirmations }).toMatchInlineSnapshot(`
      {
        "confirmations": [
          {
            "keyword": "editor*",
            "matches": [
              "editors",
              "editor-pro",
            ],
            "mode": "presets",
          },
        ],
        "files": "a.js,b.js",
        "presets": [
          "editors",
          "editor-pro",
        ],
      }
    `);
  });

  it("should still resolve presets by EXACT name regardless of prefix style", () => {
    // Underscore-prefixed names no longer get special handling — they're treated
    // like any other literal name.
    proc.env.PRESETS_JSON = JSON.stringify({
      _editors: { files: ["internal.js"] },
      "editors-pack": { files: ["public.js"] },
    });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset=_editors"]);
    const result = parseRawArgs();
    expect(result.presets).toMatchInlineSnapshot(`
      [
        "_editors",
      ]
    `);
    expect(result.files).toMatchInlineSnapshot(`"internal.js"`);
  });

  it("should prefer exact match over partial when both exist", () => {
    proc.env.PRESETS_JSON = JSON.stringify({
      // "edit" is an exact match; "editors" would also be a partial match.
      edit: { files: ["exact.js"] },
      editors: { files: ["partial.js"] },
    });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset=edit"]);
    const result = parseRawArgs();
    expect(result.presets).toMatchInlineSnapshot(`
      [
        "edit",
      ]
    `);
    expect(result.files).toMatchInlineSnapshot(`"exact.js"`);
  });

  it("should recursively expand a preset that references other presets via presets:[]", () => {
    proc.env.PRESETS_JSON = JSON.stringify({
      editors: { files: ["vim.js", "vs-code.js"] },
      emulators: { files: ["ghostty.js"] },
      combo: { presets: ["editors", "emulators"] },
    });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset=combo"]);
    const result = parseRawArgs();
    expect(result.files).toMatchInlineSnapshot(`"vim.js,vs-code.js,ghostty.js"`);
  });

  it("should expand nested preset references multiple levels deep", () => {
    proc.env.PRESETS_JSON = JSON.stringify({
      leaf: { files: ["leaf.js"] },
      mid: { presets: ["leaf"], files: ["mid.js"] },
      root: { presets: ["mid"], files: ["root.js"] },
    });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset=root"]);
    const result = parseRawArgs();
    // Referenced presets contribute first, this preset's own files appended after.
    expect(result.files).toMatchInlineSnapshot(`"leaf.js,mid.js,root.js"`);
  });

  it("should dedup files within a single preset expansion (shared sub-preset files run once)", () => {
    proc.env.PRESETS_JSON = JSON.stringify({
      a: { files: ["shared.js", "a.js"] },
      b: { files: ["shared.js", "b.js"] },
      combo: { presets: ["a", "b"] },
    });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset=combo"]);
    const result = parseRawArgs();
    expect(result.files).toMatchInlineSnapshot(`"shared.js,a.js,b.js"`);
  });

  it("should treat empty --preset= value as a no-op", () => {
    proc.env.PRESETS_JSON = JSON.stringify({ lightweight: { files: ["a.js"] } });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset="]);
    const result = parseRawArgs();
    expect(result.presets).toMatchInlineSnapshot(`[]`);
    expect(result.files).toMatchInlineSnapshot(`""`);
  });

  it("should handle missing PRESETS_JSON env var by treating any preset as unknown", () => {
    delete proc.env.PRESETS_JSON;
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset=lightweight"]);
    expect(() => parseRawArgs()).toThrow(/Unknown preset "lightweight"/);
  });

  it("should tolerate malformed PRESETS_JSON without crashing parse", () => {
    proc.env.PRESETS_JSON = "{not valid json";
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--preset=lightweight"]);
    // malformed JSON falls back to {}; preset is then unknown
    expect(() => parseRawArgs()).toThrow(/Unknown preset "lightweight"/);
  });

  it("should ignore presets when no --preset= flag is passed", () => {
    proc.env.PRESETS_JSON = JSON.stringify({ lightweight: { files: ["a.js"] } });
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--files=git.js"]);
    const result = parseRawArgs();
    expect(result.presets).toMatchInlineSnapshot(`[]`);
    expect(result.files).toMatchInlineSnapshot(`"git.js"`);
  });

  it("should parse --setup flag", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--setup"]);
    const result = parseRawArgs();
    expect(result.setup).toMatchInlineSnapshot(`true`);
    expect(proc.env.IS_SETUP).toMatchInlineSnapshot(`"1"`);
  });

  it("should parse --is-setup alias", () => {
    proc.env.BASHRC_RAW_ARGS = JSON.stringify(["--is-setup"]);
    const result = parseRawArgs();
    expect(result.setup).toMatchInlineSnapshot(`true`);
  });
});

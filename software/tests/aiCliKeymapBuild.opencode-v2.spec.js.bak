/** Verifies OpenCode keymap generation on macOS and Windows/Linux. */
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import { fileSystem, loadScriptHelpers, getIndexFunction } from "./setup.js";

beforeAll(() => {
  loadScriptHelpers("software/scripts/advanced/llm/opencode/setup.js");
});

beforeEach(() => {
  fileSystem["software/scripts/advanced/llm/opencode/opencode-keys.common.jsonc"] = fs.readFileSync(
    path.resolve("software/scripts/advanced/llm/opencode/opencode-keys.common.jsonc"),
    "utf-8",
  );
  fileSystem["software/scripts/advanced/llm/opencode/opencode-keys.windows.jsonc"] = fs.readFileSync(
    path.resolve("software/scripts/advanced/llm/opencode/opencode-keys.windows.jsonc"),
    "utf-8",
  );
});

describe("AI CLI keymap build - OpenCode", () => {
  it("keeps common keybinds on non-Windows platforms", async () => {
    const keybinds = await getIndexFunction("_loadOpencodeKeybinds")(false);
    expect(keybinds).toMatchInlineSnapshot(`
      {
        "command.palette.show": "ctrl+p,super+p",
        "input.buffer.end": "super+end",
        "input.buffer.home": "super+home",
        "input.delete.word.backward": "ctrl+w,ctrl+backspace",
        "input.line.end": "ctrl+e,end",
        "input.line.home": "ctrl+a,home",
        "input.newline": "shift+return,ctrl+return,alt+return,ctrl+j",
        "input.undo": "super+z,ctrl+-",
        "leader": "ctrl+o",
        "messages.copy": "ctrl+y",
        "prompt.clear": "escape",
        "prompt.editor": "ctrl+g,ctrl+x",
        "prompt.history.previous": "up,ctrl+r",
        "prompt.paste": "ctrl+v",
        "session.compact": "ctrl+l,super+l,<leader>c",
        "session.first": "ctrl+home,ctrl+alt+shift+g",
        "session.last": "ctrl+end,ctrl+alt+g",
        "session.rename": "f6",
        "session.sidebar.toggle": "ctrl+\\,super+\\",
      }
    `);
    expect(JSON.stringify(keybinds)).toContain("super+");
  });

  it("replaces super chords with alt on Windows without duplicate aliases", async () => {
    const keybinds = await getIndexFunction("_loadOpencodeKeybinds")(true);
    expect(keybinds).toMatchInlineSnapshot(`
      {
        "command.palette.show": "ctrl+p",
        "input.buffer.end": "alt+end",
        "input.buffer.home": "alt+home",
        "input.delete.word.backward": "ctrl+w,ctrl+backspace",
        "input.line.end": "ctrl+e,end",
        "input.line.home": "ctrl+a,home",
        "input.newline": "shift+return,ctrl+return,alt+return,ctrl+j",
        "input.undo": "alt+z,ctrl+-",
        "leader": "ctrl+o",
        "messages.copy": "ctrl+y",
        "prompt.clear": "escape",
        "prompt.editor": "ctrl+g,ctrl+x",
        "prompt.history.previous": "up,ctrl+r",
        "prompt.paste": "ctrl+v",
        "session.compact": "ctrl+l,alt+l,<leader>c",
        "session.first": "ctrl+home,ctrl+alt+shift+g",
        "session.last": "ctrl+end,ctrl+alt+g",
        "session.rename": "f6",
        "session.sidebar.toggle": "ctrl+\\,alt+\\",
      }
    `);
    expect(JSON.stringify(keybinds)).not.toContain("super+");
    const chords = Object.values(keybinds).flatMap((value) => value.split(","));
    expect(new Set(chords).size, "Windows keymap should not bind a chord to multiple commands").toBe(chords.length);
  });
});

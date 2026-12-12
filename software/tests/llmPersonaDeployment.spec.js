/** Verifies the OpenCode 2 persona plugin ports shared chat-mode behavior. */
import { beforeAll, describe, expect, it } from "vitest";
import vm from "vm";
import fs from "fs";
import { fileSystem, getIndexFunction, loadScriptHelpers, setSandboxGlobal } from "./setup.js";

/** Generated V2 plugin entry point. */
const PLUGIN_PATH = "/mock/home/.config/opencode/plugins/sy-persona-reminder/index.ts";

beforeAll(() => {
  loadScriptHelpers("software/scripts/advanced/llm/opencode/setup.js");
  setSandboxGlobal("getLLMPersonaRules", async () => ({
    caveman: fs.readFileSync("software/scripts/advanced/llm/_common/v_current/instructions-persona.md", "utf8"),
    ultracave: fs.readFileSync("software/scripts/advanced/llm/_common/v_current/instructions-persona-ultracave.md", "utf8"),
  }));
});

/** Loads the generated plugin with a minimal adapter for Plugin.define and captures registered session hooks.
 * @returns {Promise<Record<string, Function>>} Registered prompt, context, and compaction handlers.
 */
async function loadPersonaHooks() {
  await getIndexFunction("_doOpencodePersonaPluginWork")();
  const source = fileSystem[PLUGIN_PATH]
    .replace('import { Plugin } from "@opencode/plugin";', "const Plugin = { define: (plugin) => plugin };")
    .replace("export default", "var plugin =");
  const context = { AbortController };
  vm.runInNewContext(source, context);
  const hooks = {};
  await context.plugin.setup({
    session: {
      hook: async (name, handler) => {
        hooks[name] = handler;
      },
    },
    event: {
      subscribe: async function* () {},
    },
  });
  return hooks;
}

describe("OpenCode persona reinforcement", () => {
  it("keeps one tail reminder and preserves existing system context", async () => {
    const hooks = await loadPersonaHooks();
    const system = [
      { type: "text", text: "Repository policy" },
      { type: "text", text: "User context" },
    ];

    await hooks.context({ sessionID: "session", system });
    system.push({ type: "text", text: "Later context" });
    await hooks.context({ sessionID: "session", system });

    expect(system.slice(0, 2)).toEqual([
      { type: "text", text: "Repository policy" },
      { type: "text", text: "User context" },
    ]);
    expect(system).toHaveLength(4);
    expect(system.filter((entry) => entry.text.includes("<sy_persona mode="))).toHaveLength(1);
    expect(system[3].text).toContain("Before sending:");
  });

  it("keeps explicit mode changes isolated to their session", async () => {
    const hooks = await loadPersonaHooks();
    await hooks.prompt({ sessionID: "one", prompt: { text: "/caveman off" } });
    const first = { system: [] };
    await hooks.context({ sessionID: "one", system: first.system });
    expect(first.system[0].text).toContain('<sy_persona mode="off">');

    await hooks.prompt({ sessionID: "two", prompt: { text: "Explain /caveman off" } });
    const second = { system: [] };
    await hooks.context({ sessionID: "two", system: second.system });
    expect(second.system[0].text).toContain('<sy_persona mode="caveman">');

    await hooks.prompt({ sessionID: "one", prompt: { text: "/ultracave" } });
    await hooks.prompt({ sessionID: "one", prompt: { text: "/caveman status" } });
    const status = { system: [] };
    await hooks.context({ sessionID: "one", system: status.system });
    expect(status.system[0].text).toContain("Current persona mode: ultracave.");
    expect(status.system[1].text).toContain('<sy_persona mode="ultracave">');
  });

  it("adds one persona reminder during repeated compaction hooks", async () => {
    const hooks = await loadPersonaHooks();
    const system = [{ type: "text", text: "Keep unfinished work" }];

    await hooks.compaction({ sessionID: "session", system });
    await hooks.compaction({ sessionID: "session", system });

    expect(system).toHaveLength(2);
    expect(system[0]).toEqual({ type: "text", text: "Keep unfinished work" });
    expect(system[1].text).toContain("Caveman Speak");
  });
});

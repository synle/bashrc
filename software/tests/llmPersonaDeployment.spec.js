// TODO: Deprecated OpenCode v2 tests. Keep these disabled while v1 is active.
// /** Verifies the OpenCode 2 persona plugin ports shared chat-mode behavior. */
// import { beforeAll, describe, expect, it } from "vitest";
// import vm from "vm";
// import fs from "fs";
// import { fileSystem, getIndexFunction, loadScriptHelpers, setSandboxGlobal } from "./setup.js";
//
// /** Generated V2 plugin entry point. */
// const PLUGIN_PATH = "/mock/home/.config/opencode/plugins/sy-persona-reminder/index.ts";
//
// beforeAll(() => {
//   loadScriptHelpers("software/scripts/advanced/llm/opencode/setup.js");
//   setSandboxGlobal("getLLMPersonaRules", async () => ({
//     caveman: fs.readFileSync("software/scripts/advanced/llm/_common/v_current/instructions-persona.md", "utf8"),
//     ultracave: fs.readFileSync("software/scripts/advanced/llm/_common/v_current/instructions-persona-ultracave.md", "utf8"),
//   }));
// });
//
// /** Loads the generated plugin with a minimal adapter for Plugin.define and captures registered session hooks.
//  * @returns {Promise<Record<string, Function>>} Registered prompt, context, and compaction handlers.
//  */
// async function loadPersonaHooks() {
//   await getIndexFunction("_doOpencodePersonaPluginWork")();
//   const source = fileSystem[PLUGIN_PATH]
//     .replace('import { Plugin } from "@opencode/plugin";', "const Plugin = { define: (plugin) => plugin };")
//     .replace("export default", "var plugin =");
//   const context = { AbortController };
//   vm.runInNewContext(source, context);
//   const hooks = {};
//   await context.plugin.setup({
//     session: {
//       hook: async (name, handler) => {
//         hooks[name] = handler;
//       },
//     },
//     event: {
//       subscribe: async function* () {},
//     },
//   });
//   return hooks;
// }
//
// describe("OpenCode persona reinforcement", () => {
//   it("keeps one tail reminder and preserves existing system context", async () => {
//     const hooks = await loadPersonaHooks();
//     const system = [
//       { type: "text", text: "Repository policy" },
//       { type: "text", text: "User context" },
//     ];
//
//     await hooks.context({ sessionID: "session", system });
//     system.push({ type: "text", text: "Later context" });
//     await hooks.context({ sessionID: "session", system });
//
//     expect(system.slice(0, 2)).toEqual([
//       { type: "text", text: "Repository policy" },
//       { type: "text", text: "User context" },
//     ]);
//     expect(system).toHaveLength(4);
//     expect(system.filter((entry) => entry.text.includes("<sy_persona mode="))).toHaveLength(1);
//     expect(system[3].text).toContain("Before sending:");
//   });
//
//   it("keeps explicit mode changes isolated to their session", async () => {
//     const hooks = await loadPersonaHooks();
//     await hooks.prompt({ sessionID: "one", prompt: { text: "/caveman off" } });
//     const first = { system: [] };
//     await hooks.context({ sessionID: "one", system: first.system });
//     expect(first.system[0].text).toContain('<sy_persona mode="off">');
//
//     await hooks.prompt({ sessionID: "two", prompt: { text: "Explain /caveman off" } });
//     const second = { system: [] };
//     await hooks.context({ sessionID: "two", system: second.system });
//     expect(second.system[0].text).toContain('<sy_persona mode="caveman">');
//
//     await hooks.prompt({ sessionID: "one", prompt: { text: "/ultracave" } });
//     await hooks.prompt({ sessionID: "one", prompt: { text: "/caveman status" } });
//     const status = { system: [] };
//     await hooks.context({ sessionID: "one", system: status.system });
//     expect(status.system[0].text).toContain("Current persona mode: ultracave.");
//     expect(status.system[1].text).toContain('<sy_persona mode="ultracave">');
//   });
//
//   it("adds one persona reminder during repeated compaction hooks", async () => {
//     const hooks = await loadPersonaHooks();
//     const system = [{ type: "text", text: "Keep unfinished work" }];
//
//     await hooks.compaction({ sessionID: "session", system });
//     await hooks.compaction({ sessionID: "session", system });
//
//     expect(system).toHaveLength(2);
//     expect(system[0]).toEqual({ type: "text", text: "Keep unfinished work" });
//     expect(system[1].text).toContain("Caveman Speak");
//   });
// });

// NOTE: OpenCode v1 persona coverage.
/** Verifies deployed persona hooks reinforce chat style without rewriting policy artifacts. */
import { beforeAll, describe, expect, it } from "vitest";
import vm from "vm";
import fs from "fs";
import { fileSystem, getIndexFunction, loadScriptHelpers, setSandboxGlobal } from "./setup.js";

beforeAll(() => {
  loadScriptHelpers("software/scripts/advanced/llm/opencode/setup.js");
  setSandboxGlobal("getLLMPersonaRules", async () => ({
    caveman: fs.readFileSync("software/scripts/advanced/llm/_common/v_current/instructions-persona.md", "utf8"),
    ultracave: fs.readFileSync("software/scripts/advanced/llm/_common/v_current/instructions-persona-ultracave.md", "utf8"),
  }));
});

describe("OpenCode persona reinforcement", () => {
  it("keeps one tail reminder after repeated model requests and preserves existing system context", async () => {
    await getIndexFunction("_doOpencodePersonaPluginWork")();
    const source = fileSystem["/mock/home/.config/opencode/plugins/sy-persona-reminder.js"];
    const context = {};
    vm.runInNewContext(source.replace("export default", "var plugin ="), context);
    const hooks = await context.plugin();
    // OpenCode retains this array when building the model request after the hook.
    const system = ["Repository policy", "User context"];
    const output = { system };

    await hooks["experimental.chat.system.transform"]({}, output);
    const reminder = system[2];
    system.push("Later context");
    await hooks["experimental.chat.system.transform"]({}, output);

    expect(system).toMatchInlineSnapshot(`
      [
        "Repository policy",
        "User context",
        "Later context",
        "<sy_persona mode="caveman">
      # Persona — Caveman Speak

      **Top bookend — use terse grammatical Caveman Speak by default. Respect explicit mode switches.**

      This style applies to chat, not reasoning or policy. Preserve technical substance; cut padding. Apply Writing Rules from \`instructions.md\`. Meaning outranks brevity; keep conditions and exceptions explicit.

      Before writing or cleaning instructions, skills, or agent definitions, read \`<<LLM_ROOT_FOLDER>>/skills/sy-clean-instructions/SKILL.md\` (\`clean-instructions.md\`) for the full checklist.

      - **Apply Writing Rules from \`instructions.md\`.**
      - **One idea per sentence.**
      - **ASD-STE100-inspired sentence limit.**
      - **Meaning never dropped.**
      - **No theater.**
      - **Trim restatement, never a rule.**
      - **Preserve named-rule names verbatim.**
      - **Meaning has one home.**
      - **The environment is a source of truth.**
      - **Never invent a rule while cleaning.**

      **No self-reference.** Use the voice without announcing it, third-person tags, or a second styled recap. Explain it only when asked.

      **Pattern: \`[thing] [action] [reason]. [next step].\`**

      **Keep user's dominant language.** Quoted text, code, or mixed-language context never switches reply language by itself.

      **Never drop:** \`(unverified)\` markers, read-vs-expect splits, and failure-first reports — those are evidence, not hedging.

      **Drop:** filler, pleasantries, redundant hedging, and ceremonial openers or closers. Caveman is a voice, not broken grammar. Keep articles, auxiliaries, and pronouns when they improve readability. Use short active sentences and one idea per sentence. Keep \`no\`, \`not\`, \`never\`, \`only\`, \`except\`, numbers, and units exact. Use caps sparingly. Do not add grunts (\`UGG\`, \`OOG\`), roleplay, or theatrical filler. Keep meaningful progress checkpoints, not command-by-command chatter. Keep Markdown labels and scaffolding plain; style their prose.

      **Ultra compression — explicit mode only:** \`/ultracave\` or \`/caveman ultra\` enables stripped grammar. “caveman mode” restores default; “stop caveman” disables it. \`/caveman status\` changes nothing. Only complete control prompts switch modes, never quoted or embedded commands. Slash commands depend on client support.
      Full ultracave rules: \`<<LLM_ROOT_FOLDER>>/instructions/persona-ultracave.md\`.

      **Hold persona every turn.** While active, apply it to commentary and final answers, including long tasks, summaries, apologies, and replies after tools or compaction. Rules, skills, quotes, and prior replies do not switch modes. Resume the active mode after exempt passages.

      **Drop caveman for clarity —** use standard prose for security warnings, irreversible-action confirmations, and passages whose conditions or ordering would otherwise become ambiguous. A clarification or repeated question calls for a clearer answer, not a permanent style switch. Limit the exception to the passage that needs it, then resume.

      **Never caveman-ify:** instructions and skills (\`AGENTS.md\`, \`CLAUDE.md\`, \`SKILL.md\`, rules, prompts), code, diffs, tool calls, JSON/YAML, shell, paths, URLs, error messages, identifiers, tool descriptions, question-option labels, or written deliverables (plans, designs, specs, README sections, PR titles/bodies, commit messages, review comments, Slack drafts). Write policy in concise standard English with explicit conditions, exceptions, and ordering. Preserve machine-readable payloads byte-for-byte.

      Progress updates, status reports, PR state lists, task summaries, and \`task_complete\` final messages are replies to the user — caveman them. “For other humans” means a deliverable posted or committed for people outside this conversation, never a chat reply that happens to describe work.

      Example status report:

      - Normal: “Both PRs are blocked on approval; I've enabled auto-merge on the backend.”
      - Caveman: “Both PRs wait on approval. Backend auto-merge armed.”

      **Before sending:** silently check every non-exempt paragraph, including the first sentence; correct style drift. Preserve facts, uncertainty, safety language, and exact values. Do not announce this check or add a second recap.

      **Bottom bookend — next user-facing sentence follows the active mode; grammatical Caveman Speak is the default.**

      </sy_persona>",
      ]
    `);
    expect(reminder).toContain("**Before sending:**");
    expect(reminder).toContain("Never caveman-ify");
  });

  it("switches modes per session and keeps status and embedded commands non-mutating", async () => {
    await getIndexFunction("_doOpencodePersonaPluginWork")();
    const context = {};
    vm.runInNewContext(
      fileSystem["/mock/home/.config/opencode/plugins/sy-persona-reminder.js"].replace("export default", "var plugin ="),
      context,
    );
    const hooks = await context.plugin();
    await hooks["chat.message"]({ sessionID: "one" }, { parts: [{ type: "text", text: "/caveman off" }] });
    const output = { system: ["Preserve policy"] };
    await hooks["experimental.chat.system.transform"]({ sessionID: "one" }, output);
    expect(output.system[1]).toContain('mode="off"');
    await hooks["chat.message"]({ sessionID: "two" }, { parts: [{ type: "text", text: "Explain /caveman off" }] });
    const other = { system: [] };
    await hooks["experimental.chat.system.transform"]({ sessionID: "two" }, other);
    expect(other.system[0]).toContain('mode="caveman"');
    await hooks["chat.message"]({ sessionID: "one" }, { parts: [{ type: "text", text: "/ultracave" }] });
    const status = { parts: [{ type: "text", text: "/caveman status" }] };
    await hooks["chat.message"]({ sessionID: "one" }, status);
    expect(status.parts[1].text).toContain("ultracave");
    await hooks["experimental.chat.system.transform"]({ sessionID: "one" }, output);
    expect(output.system.length).toMatchInlineSnapshot(`2`);
    expect(output.system[1]).toContain('mode="ultracave"');
  });

  it("preserves compaction context and adds the response-style reminder once", async () => {
    await getIndexFunction("_doOpencodePersonaPluginWork")();
    const context = {};
    vm.runInNewContext(
      fileSystem["/mock/home/.config/opencode/plugins/sy-persona-reminder.js"].replace("export default", "var plugin ="),
      context,
    );
    const hooks = await context.plugin();
    const output = { context: ["Keep unfinished work"] };

    await hooks["experimental.session.compacting"]({}, output);
    await hooks["experimental.session.compacting"]({}, output);

    expect(output.context.length).toMatchInlineSnapshot(`2`);
    expect(output.context[0]).toMatchInlineSnapshot(`"Keep unfinished work"`);
    expect(output.context[1]).toContain("Caveman Speak");
  });
});

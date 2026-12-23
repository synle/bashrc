/**
 * Registry integrity for the Sy-managed LLM command corpus.
 *
 * `LLM_COMMAND_DEPLOY_MAP` in `llm-common.js` is the single registry every CLI's
 * `setup.js` iterates (see AGENTS.md section 13.1). Nothing else in the suite checks that
 * its entries actually resolve, so a typo in a value would deploy a command whose
 * body is missing - silently, on every machine, with no gate failing. These tests
 * close that gap from both directions: every registered command has a source file,
 * and every source file is registered.
 */
import { describe, it, expect } from "vitest";
import { stripMarkdown } from "./markdown.helpers.js";
import { expandSourceMarkers } from "./setup.js";
import fs from "fs";
import path from "path";
import vm from "vm";

const ROOT = path.resolve(".");
const LLM_COMMON_PATH = path.join(ROOT, "software/scripts/advanced/llm/llm-common.js");

/**
 * Evaluates `llm-common.js` in a sandbox and returns its top-level declarations.
 *
 * `const`/`let` are rewritten to `var` so every top-level declaration becomes a
 * sandbox property, matching the approach already used by `llmMcpRegistry.spec.js`.
 * Only the globals referenced during top-level evaluation need seeding - the file
 * declares functions and constants, so nothing that touches the filesystem runs.
 *
 * @returns {Record<string, any>} The populated sandbox.
 */
function loadLlmCommon() {
  const source = expandSourceMarkers(fs.readFileSync(LLM_COMMON_PATH, "utf-8")).replace(/^(const|let) /gm, "var ");
  /** @type {Record<string, any>} */
  const sandbox = {
    path,
    // llm-common.js derives every legacy folder from this at top level.
    BASE_HOMEDIR_LINUX: "/tmp/sandbox-home",
    // ...and the current LLM home from the personal root.
    SY_ROOT_FOLDER: "/tmp/sandbox-home/sy",
    // LLM_SHARED_ROOT_FOLDER reads LLM_ROOT_FOLDER directly with no default.
    process: { env: { LLM_ROOT_FOLDER: "/tmp/sandbox-home/sy/ai_llm" } },
    log: () => {},
    is_os_mac: 0,
    readJson: () => ({}),
    readText: () => "",
    getOllamaHosts: async () => [{ ip: "127.0.0.1", hostname: "local", tags: [], isDefault: true, isLocal: true }],
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return sandbox;
}

const llm = loadLlmCommon();
/** @type {Record<string, string>} Deployed command name (no extension) -> source basename. */
const DEPLOY_MAP = llm.LLM_COMMAND_DEPLOY_MAP;
/** @type {string} Repo-relative folder holding every command body. */
const SOURCE_FOLDER = llm.LLM_COMMAND_SOURCE_FOLDER;
/** @type {string} First-line prefix every command body carries. */
const MARKER = llm.LLM_SKILL_MARKER;

/**
 * Absolute path to a command body given its source basename.
 * @param {string} sourceName - A `LLM_COMMAND_DEPLOY_MAP` value, no `.md`.
 * @returns {string} Absolute path to the `.md` file.
 */
function sourcePath(sourceName) {
  return path.join(ROOT, SOURCE_FOLDER, `${sourceName}.md`);
}

/** @type {string[]} Every `.md` basename actually present in the source folder. */
const filesOnDisk = fs
  .readdirSync(path.join(ROOT, SOURCE_FOLDER))
  .filter((f) => f.endsWith(".md"))
  .map((f) => f.replace(/\.md$/, ""));

// ---- Constants resolve ----

describe("llm-common.js registry constants", () => {
  it("exposes a non-empty LLM_COMMAND_DEPLOY_MAP", () => {
    expect(DEPLOY_MAP).toBeTypeOf("object");
    expect(Object.keys(DEPLOY_MAP).length).toBeGreaterThan(0);
  });

  it("exposes the source folder and skill marker the deploy loop depends on", () => {
    expect(SOURCE_FOLDER).toMatchInlineSnapshot(`"software/scripts/advanced/llm/_common/v_current/skills"`);
    expect(MARKER).toMatchInlineSnapshot(`"[Sy] "`);
    expect(fs.existsSync(path.join(ROOT, SOURCE_FOLDER))).toMatchInlineSnapshot(`true`);
  });
});

// ---- Shared skills folder ----

describe("shared skills deploy constants", () => {
  it("puts the one physical skill copy under the shared LLM home", () => {
    expect(llm.LLM_SHARED_SKILLS_FOLDER).toMatchInlineSnapshot(`"/tmp/sandbox-home/sy/ai_llm/skills"`);
  });

  it("links shared skills once per discovery root, with Gemini using .agents", () => {
    expect(llm.LLM_SKILL_LINK_FOLDERS).toEqual([
      "/tmp/sandbox-home/.claude/skills",
      "/tmp/sandbox-home/.copilot/skills",
      "/tmp/sandbox-home/.config/opencode/skills",
      "/tmp/sandbox-home/.agents/skills",
    ]);
  });

  it("derives a YAML-safe, length-capped description from the [Sy] first line", () => {
    expect(llm.buildLLMSkillDescription('[Sy] Review a PR "carefully".\n\nbody')).toMatchInlineSnapshot(`"Review a PR \\"carefully\\"."`);
    expect(llm.buildLLMSkillDescription(`[Sy] ${"x".repeat(500)}`)).toHaveLength(llm.LLM_SKILL_DESCRIPTION_MAX);
  });
});

// ---- Every registered command resolves to a real body ----

describe("LLM_COMMAND_DEPLOY_MAP -> source files", () => {
  it("every registered command has a source file on disk", () => {
    const missing = Object.entries(DEPLOY_MAP)
      .filter(([, sourceName]) => !fs.existsSync(sourcePath(sourceName)))
      .map(([key, sourceName]) => `${key} -> ${SOURCE_FOLDER}/${sourceName}.md`);
    expect(missing, `registered commands with no source file:\n${missing.join("\n")}`).toMatchInlineSnapshot(`[]`);
  });

  it("every source file is registered - no orphans left behind by a rename", () => {
    const referenced = new Set(Object.values(DEPLOY_MAP));
    const orphans = filesOnDisk.filter((name) => !referenced.has(name));
    expect(
      orphans,
      `command bodies present but not in LLM_COMMAND_DEPLOY_MAP (add an entry or delete the file):\n${orphans.join("\n")}`,
    ).toMatchInlineSnapshot(`[]`);
  });

  it("registers the renamed PR skills without keeping old command aliases", () => {
    expect({
      babysit: DEPLOY_MAP["sy-pr-babysit"],
      list: DEPLOY_MAP["sy-pr-list"],
      pending: DEPLOY_MAP["sy-pr-list-pending"],
      refresh: DEPLOY_MAP["sy-pr-refresh-pending"],
      reconciliation: DEPLOY_MAP["sy-pr-reconciliation-pass"],
      review: DEPLOY_MAP["sy-pr-review"],
    }).toEqual({
      babysit: "babysit-pr",
      list: "list-prs",
      pending: "list-prs-pending",
      refresh: "refresh-pending",
      reconciliation: "pr-reconciliation-pass",
      review: "review-pr",
    });
    expect(Object.keys(DEPLOY_MAP)).not.toEqual(
      expect.arrayContaining([
        "sy-babysit-pr",
        "sy-list-prs",
        "sy-list-prs-pending",
        "sy-review-pr",
        "sy-pr-list-pending-refresh-and-start-over",
      ]),
    );
  });

  it("registers focused and full cleanup skills as separate commands", () => {
    expect({
      focused: DEPLOY_MAP["sy-clean-instructions"],
      full: DEPLOY_MAP["sy-clean-instructions-full"],
    }).toEqual({
      focused: "clean-instructions",
      full: "clean-instructions-full",
    });
  });

  it("shares babysit and review modes with the pending refresh dispatcher", () => {
    const pending = fs.readFileSync(sourcePath("list-prs-pending"), "utf-8");
    const refresh = fs.readFileSync(sourcePath("refresh-pending"), "utf-8");

    expect(pending).toContain("mode=babysit|review");
    expect(stripMarkdown(pending)).toContain("default mode is babysit");
    expect(pending).toContain("clusters pending reviewable scope=other");
    expect(refresh).toContain("runs one pass");
    expect(refresh).toContain("parallel=off");
    expect(refresh).toContain("Never fall back to a global GitHub search");
    expect(refresh).toContain("at or below the current working directory");
    expect(refresh).toContain("current fingerprint");
    expect(refresh).toContain("retry");
    expect(refresh).toContain("poll");
    expect(refresh).toContain("sy-pr-review");
    expect(refresh).toContain("sy-pr-babysit");
  });

  it("routes refresh requests through known project scopes before PWD fallback", () => {
    const instructionsPath = path.join(ROOT, "software/scripts/advanced/llm/_common/v_current/instructions-pr-workflow.md");
    const instructions = fs.readFileSync(instructionsPath, "utf-8");
    const prompt = fs.readFileSync(path.join(ROOT, "software/scripts/advanced/llm/llm.md"), "utf-8");

    expect(stripMarkdown(instructions)).toContain("For refresh, retry, or poll requests, use sy-pr-refresh-pending");
    expect(instructions).toContain("never search globally as a fallback");
    expect(prompt).toContain("Without a known scope, it searches Git repositories under PWD only");
    expect(prompt).toContain("routes new, changed, or eligible incomplete PRs");
  });

  it("keeps a repository bootstrap wrapper on the shared refresh dispatcher", () => {
    const helperPath = path.join(ROOT, "software/scripts/bash-git-helpers.profile.bash");
    const helper = fs.readFileSync(helperPath, "utf-8");

    expect(helper).toContain("function pr_refresh_pending()");
    expect(helper).toContain("launcher=sy_llm_run_interactive__pr-refresh-pending");
    expect(helper).toContain("Unknown scope falls back to Git repos under the current directory");
    expect(helper).toContain("Never performs a global PR search.");
    expect(helper).toContain("parallel_seen=0 action_seen=0");
  });

  it("routes both PR workflows through the shared reconciliation pass", () => {
    const instructionsPath = path.join(ROOT, "software/scripts/advanced/llm/_common/v_current/instructions-pr-workflow.md");
    const instructions = fs.readFileSync(instructionsPath, "utf-8");
    const babysit = fs.readFileSync(sourcePath("babysit-pr"), "utf-8");

    expect(DEPLOY_MAP["sy-pr-reconciliation-pass"]).toMatchInlineSnapshot(`"pr-reconciliation-pass"`);
    expect(instructions).toContain("/sy-pr-reconciliation-pass");
    expect(instructions).toContain("scope=all-actionable");
    expect(babysit).toContain("/sy-pr-reconciliation-pass");
    expect(babysit).toContain("scope=all-actionable");
  });

  it("every command body is non-empty and starts with the [Sy] marker", () => {
    const bad = [];
    for (const sourceName of new Set(Object.values(DEPLOY_MAP))) {
      const body = fs.readFileSync(sourcePath(sourceName), "utf-8");
      if (body.trim().length === 0) bad.push(`${sourceName}.md: empty`);
      else if (!body.startsWith(MARKER)) bad.push(`${sourceName}.md: first line must start with "${MARKER}"`);
    }
    expect(bad, bad.join("\n")).toMatchInlineSnapshot(`[]`);
  });

  it("every command body has a single-line description after the marker", () => {
    const bad = [];
    for (const sourceName of new Set(Object.values(DEPLOY_MAP))) {
      const firstLine = fs.readFileSync(sourcePath(sourceName), "utf-8").split("\n")[0];
      const description = firstLine.slice(MARKER.length).trim();
      if (description.length < 20) bad.push(`${sourceName}.md: description too short to be useful ("${description}")`);
    }
    expect(bad, bad.join("\n")).toMatchInlineSnapshot(`[]`);
  });
});

// ---- Key hygiene ----

describe("LLM_COMMAND_DEPLOY_MAP key hygiene", () => {
  it("every key is sy- prefixed so Sy commands cluster and never collide", () => {
    const bad = Object.keys(DEPLOY_MAP).filter((key) => !key.startsWith("sy-"));
    expect(bad, `keys missing the sy- prefix: ${bad.join(", ")}`).toMatchInlineSnapshot(`[]`);
  });

  it("every key is extension-less - the folder-based CLIs append their own", () => {
    const bad = Object.keys(DEPLOY_MAP).filter((key) => key.endsWith(".md"));
    expect(bad, `keys must not carry an extension: ${bad.join(", ")}`).toMatchInlineSnapshot(`[]`);
  });

  it("keys are sorted alphabetically so the deploy order is readable", () => {
    const keys = Object.keys(DEPLOY_MAP);
    expect(keys).toEqual([...keys].sort());
  });
});

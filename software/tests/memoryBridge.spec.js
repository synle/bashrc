/** Project memory exports must not inject unrelated contents into global instructions. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import vm from "vm";
import { replaceBlock } from "../common.js";

/** Script under test, evaluated without running the installer. */
const SOURCE = fs.readFileSync("software/scripts/advanced/llm/memory-bridge.standalone.js", "utf8");
/** Per-test temporary root, canonical to avoid macOS /var aliases. */
let home;
/** Selected project root. */
let project;
/** Selected source folder. */
let source;
/** Independent unrelated source. */
let unrelated;

/** Creates an isolated script environment with real filesystem writes and fake home.
 * @param {object} options - Runtime-option overrides.
 * @returns {object} Script sandbox and backup trace.
 */
function load(options = {}) {
  const backups = [];
  const values = { LLM_MEMORY_PROJECT: project, LLM_MEMORY_SOURCE: source, ...options };
  const sandbox = {
    fs,
    path,
    crypto,
    replaceBlock,
    BASE_HOMEDIR_LINUX: home,
    process: { env: { LLM_ROOT_FOLDER: path.join(home, "shared") } },
    getRuntimeOption: (key) => values[key],
    mkdir: async (folder) => fs.mkdirSync(folder, { recursive: true }),
    backupConfigFile: async (file) => {
      backups.push(file);
    },
    writeText: async (file, content) => fs.writeFileSync(file, content),
    log: () => {},
  };
  vm.runInNewContext(SOURCE.replace(/^(const|let) /gm, "var "), sandbox);
  return { sandbox, backups };
}

/** Returns the expected snapshot location from the documented project identity.
 * @returns {string} Absolute snapshot filename.
 */
function snapshotPath() {
  return path.join(home, "shared/project_memory", crypto.createHash("sha256").update(project).digest("hex") + ".json");
}

beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "llm-memory-")));
  project = path.join(home, "project-a");
  source = path.join(home, "claude-memory-a");
  unrelated = path.join(home, "claude-memory-b");
  fs.mkdirSync(project);
  fs.mkdirSync(source);
  fs.mkdirSync(unrelated);
  fs.writeFileSync(path.join(source, "MEMORY.md"), "- [Build](build.md)\n- [Build again](build.md)\n");
  fs.writeFileSync(path.join(source, "build.md"), "Project A uses make test.");
  fs.writeFileSync(path.join(unrelated, "MEMORY.md"), "PRIVATE-PROJECT-B");
  for (const target of [".copilot/copilot-instructions.md", ".gemini/GEMINI.md", ".config/opencode/AGENTS.md", ".pi/agent/AGENTS.md"]) {
    fs.mkdirSync(path.dirname(path.join(home, target)), { recursive: true });
    fs.writeFileSync(
      path.join(home, target),
      replaceBlock(
        "# User content",
        "synle/bashrc | software/scripts/advanced/llm/memory-bridge",
        "OLD-GLOBAL-MEMORY",
        "<!--",
        " -->",
        "append",
      ),
    );
  }
});

afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe("project-scoped memory bridge", () => {
  it("exports exactly the selected project with source identity and content hash", async () => {
    const { sandbox } = load();
    await sandbox.doWork();
    const result = JSON.parse(fs.readFileSync(snapshotPath(), "utf8"));
    expect(result.projectRoot).toBe(project);
    expect(result.sourceFolder).toBe(source);
    expect(result.version).toMatchInlineSnapshot(`1`);
    expect(result.sourceSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(result.linkedFiles).toMatchInlineSnapshot(`
      [
        {
          "content": "Project A uses make test.",
          "file": "build.md",
        },
      ]
    `);
    expect(JSON.stringify(result)).not.toContain("PRIVATE-PROJECT-B");
  });

  it.each([".copilot/copilot-instructions.md", ".gemini/GEMINI.md", ".config/opencode/AGENTS.md", ".pi/agent/AGENTS.md"])(
    "replaces legacy bodies with only a matching-project loader in %s",
    async (target) => {
      await load().sandbox.doWork();
      const content = fs.readFileSync(path.join(home, target), "utf8");
      expect(content).toContain("# User content");
      expect(content).toContain("projectRoot exactly matches");
      expect(content).toContain("do not enumerate snapshots");
      expect(content).not.toContain("OLD-GLOBAL-MEMORY");
      expect(content).not.toContain("Project A uses");
      expect(content).not.toContain("PRIVATE-PROJECT-B");
    },
  );

  it("converges on rerun and skips absent client instruction files", async () => {
    fs.unlinkSync(path.join(home, ".gemini/GEMINI.md"));
    const { sandbox } = load();
    await sandbox.doWork();
    const first = fs.readFileSync(snapshotPath(), "utf8");
    const instructions = fs.readFileSync(path.join(home, ".pi/agent/AGENTS.md"), "utf8");
    await sandbox.doWork();
    expect(fs.readFileSync(snapshotPath(), "utf8")).toBe(first);
    expect(fs.readFileSync(path.join(home, ".pi/agent/AGENTS.md"), "utf8")).toBe(instructions);
    expect(fs.existsSync(path.join(home, ".gemini/GEMINI.md"))).toMatchInlineSnapshot(`false`);
  });

  it.each([undefined, "", "relative", "/blocked.secret.file", "/home/.env", "/home/private.key"])(
    "rejects unsafe explicit scope %s before backups or writes",
    async (value) => {
      const { sandbox, backups } = load({ LLM_MEMORY_PROJECT: value });
      await expect(sandbox.doWork()).rejects.toThrow();
      expect(backups).toMatchInlineSnapshot(`[]`);
      expect(fs.existsSync(path.join(home, "shared"))).toMatchInlineSnapshot(`false`);
    },
  );

  it.each(["../outside.md", ".env.md", "linked.secret.note.md", "missing.md"])(
    "rejects unsafe or missing linked source %s before writes",
    async (name) => {
      fs.writeFileSync(path.join(source, "MEMORY.md"), `- [Bad](${name})`);
      const { sandbox, backups } = load();
      await expect(sandbox.doWork()).rejects.toThrow();
      expect(backups).toMatchInlineSnapshot(`[]`);
      expect(fs.existsSync(path.join(home, "shared"))).toMatchInlineSnapshot(`false`);
    },
  );

  it("rejects symlinked records and leaves global instructions unchanged", async () => {
    fs.unlinkSync(path.join(source, "build.md"));
    fs.symlinkSync(path.join(unrelated, "MEMORY.md"), path.join(source, "build.md"));
    const before = fs.readFileSync(path.join(home, ".pi/agent/AGENTS.md"), "utf8");
    await expect(load().sandbox.doWork()).rejects.toThrow("regular files");
    expect(fs.readFileSync(path.join(home, ".pi/agent/AGENTS.md"), "utf8")).toBe(before);
  });

  it("rejects symlinked output folders before writing anything", async () => {
    fs.symlinkSync(unrelated, path.join(home, "shared"), "dir");
    const { sandbox, backups } = load();
    await expect(sandbox.doWork()).rejects.toThrow("ancestors");
    expect(backups).toMatchInlineSnapshot(`[]`);
    expect(fs.readdirSync(unrelated)).toMatchInlineSnapshot(`
      [
        "MEMORY.md",
      ]
    `);
  });

  it("rejects symlinked client targets before writing the snapshot", async () => {
    const target = path.join(home, ".pi/agent/AGENTS.md");
    fs.unlinkSync(target);
    fs.symlinkSync(path.join(unrelated, "MEMORY.md"), target);
    const { sandbox, backups } = load();
    await expect(sandbox.doWork()).rejects.toThrow("unlinked regular files");
    expect(backups).toMatchInlineSnapshot(`[]`);
    expect(fs.existsSync(snapshotPath())).toMatchInlineSnapshot(`false`);
  });
});

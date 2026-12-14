import { describe, expect, it } from "vitest";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { addNote, getRuns, listRuns, openLedger, startRun, updateRun } from "../scripts/advanced/llm/pr-ledger.mjs";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CLI_SOURCE = path.join(ROOT, "software/scripts/advanced/llm/pr-ledger.mjs");
const LAUNCHER_SOURCE = path.join(ROOT, "software/scripts/git.pr_ledger.cjs");
const INSTALLER_SOURCE = fs.readFileSync(path.join(ROOT, "software/scripts/git-functions.js"), "utf8");

function makeFolder() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "pr-ledger-spec-"));
}

function runInput(scope, number, workflow = "review") {
  return {
    workflow,
    scope,
    prUrl: `https://github.com/acme/widget-store/pull/${number}`,
    title: `Example ${number}`,
    author: "alice",
    status: workflow === "review" ? "ranked" : "babysitting",
    rank: number,
    rankReason: "Explicit review request",
    fingerprint: `head-${number}`,
    prState: "OPEN",
    prCreatedAt: "2026-01-02T03:04:05Z",
  };
}

describe("pr_ledger SQLite contract", () => {
  it("lists all PWD scopes and workflows unless filters are supplied", () => {
    const root = makeFolder();
    const firstScope = path.join(root, "one");
    const secondScope = path.join(root, "two");
    fs.mkdirSync(firstScope);
    fs.mkdirSync(secondScope);
    const database = openLedger(path.join(root, "ledger.sqlite"));
    try {
      startRun(database, runInput(firstScope, 1, "review"));
      startRun(database, runInput(secondScope, 2, "babysit"));
      const canonicalFirstScope = fs.realpathSync(firstScope);
      const canonicalSecondScope = fs.realpathSync(secondScope);
      expect(listRuns(database).items.map(({ scope, workflow, url }) => ({ scope, workflow, url }))).toEqual([
        { scope: canonicalFirstScope, workflow: "review", url: "https://github.com/acme/widget-store/pull/1" },
        { scope: canonicalSecondScope, workflow: "babysit", url: "https://github.com/acme/widget-store/pull/2" },
      ]);
      expect(listRuns(database, { scope: firstScope }).items.map((row) => row.workflow)).toEqual(["review"]);
      expect(listRuns(database, { workflow: "babysit" }).items.map((row) => row.scope)).toEqual([canonicalSecondScope]);
    } finally {
      database.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("omits ranked PR rows from active lists", () => {
    const root = makeFolder();
    const scope = path.join(root, "workspace");
    fs.mkdirSync(scope);
    const database = openLedger(path.join(root, "ledger.sqlite"));
    try {
      startRun(database, runInput(scope, 1));
      startRun(database, { ...runInput(scope, 2), status: "reviewing" });
      expect(listRuns(database, { scope, active: true }).items.map(({ number, status }) => ({ number, status }))).toEqual([
        { number: 2, status: "reviewing" },
      ]);
    } finally {
      database.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("appends notes and freezes completed runs", () => {
    const root = makeFolder();
    const scope = path.join(root, "workspace");
    fs.mkdirSync(scope);
    const database = openLedger(path.join(root, "ledger.sqlite"));
    try {
      const run = startRun(database, runInput(scope, 3));
      addNote(database, { scope, workflow: "review", prUrl: run.url, runId: run.runId, note: "Check pagination edge" });
      updateRun(database, { workflow: "review", runId: run.runId, status: "complete" });
      expect(getRuns(database, { prUrl: run.url }).items[0].notes.map(({ note }) => note)).toEqual(["Check pagination edge"]);
      expect(() => updateRun(database, { workflow: "review", runId: run.runId, status: "reviewing" })).toThrow(
        "A terminal run cannot change",
      );
    } finally {
      database.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("serializes concurrent installed CLI starts without losing PR rows", async () => {
    const root = makeFolder();
    const scope = path.join(root, "workspace");
    const bin = path.join(root, "bin");
    fs.mkdirSync(scope);
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "pr_ledger"), fs.readFileSync(LAUNCHER_SOURCE), { mode: 0o755 });
    fs.writeFileSync(path.join(bin, "pr-ledger.mjs"), fs.readFileSync(CLI_SOURCE));
    try {
      await Promise.all(
        [11, 12, 13, 14].map((number) =>
          execFileAsync(
            path.join(bin, "pr_ledger"),
            [
              "start",
              "--workflow",
              "review",
              "--scope",
              scope,
              "--pr-url",
              `https://github.com/acme/widget-store/pull/${number}`,
              "--title",
              `Example ${number}`,
              "--author",
              "alice",
              "--status",
              "ranked",
              "--rank",
              String(number),
            ],
            {
              cwd: scope,
              env: { ...process.env, LLM_ROOT_FOLDER: root },
            },
          ),
        ),
      );
      const output = execFileSync(path.join(bin, "pr_ledger"), ["list", "--scope", scope, "--json"], {
        cwd: scope,
        env: { ...process.env, LLM_ROOT_FOLDER: root },
        encoding: "utf8",
      });
      expect(JSON.parse(output).items.map((row) => row.number)).toEqual([11, 12, 13, 14]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("registers the ESM payload and executable launcher in the git-functions installer", () => {
    expect(INSTALLER_SOURCE).toContain("software/scripts/advanced/llm/pr-ledger.mjs");
    expect(INSTALLER_SOURCE).toContain("software/scripts/git.pr_ledger.cjs");
    expect(INSTALLER_SOURCE).toContain("command: `pr_ledger`");
  });
});

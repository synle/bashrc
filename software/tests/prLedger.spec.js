import { describe, expect, it } from "vitest";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { addNote, getRuns, listRuns, openLedger, parseOptions, startRun, updateRun } from "../scripts/advanced/llm/pr-ledger.mjs";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CLI_SOURCE = path.join(ROOT, "software/scripts/advanced/llm/pr-ledger.mjs");
const LAUNCHER_SOURCE = path.join(ROOT, "software/scripts/git.pr_ledger.cjs");
const INSTALLER_SOURCE = fs.readFileSync(path.join(ROOT, "software/scripts/git-functions.js"), "utf8");

function makeFolder() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "pr-ledger-spec-"));
}

function runInput(number, workflow = "review", repo = "acme/widget-store") {
  return {
    workflow,
    prUrl: `https://github.com/${repo}/pull/${number}`,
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
  it("filters rows by repository identity without exposing working-directory data", () => {
    const root = makeFolder();
    const database = openLedger(path.join(root, "ledger.sqlite"));
    try {
      startRun(database, runInput(1));
      startRun(database, runInput(2, "babysit", "acme/other-store"));
      expect(listRuns(database).items.map(({ repo, workflow, url }) => ({ repo, workflow, url }))).toEqual([
        { repo: "acme/other-store", workflow: "babysit", url: "https://github.com/acme/other-store/pull/2" },
        { repo: "acme/widget-store", workflow: "review", url: "https://github.com/acme/widget-store/pull/1" },
      ]);
      expect(listRuns(database, { repo: "ACME/WIDGET-STORE" }).items.map((row) => row.repo)).toEqual(["acme/widget-store"]);
      expect(listRuns(database, { workflow: "babysit" }).items.map((row) => row.repo)).toEqual(["acme/other-store"]);
      expect(listRuns(database).items[0]).not.toHaveProperty("scope");
    } finally {
      database.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects working-directory scope options", () => {
    expect(() => parseOptions(["--scope", "/workspace/project"])).toThrow("Unknown option '--scope'");
  });

  it("migrates saved runs and notes to schema version 3 without retaining folder tables", () => {
    const root = makeFolder();
    const databasePath = path.join(root, "ledger.sqlite");
    const legacy = new DatabaseSync(databasePath);
    legacy.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE pwd_scopes (scope_id TEXT PRIMARY KEY, canonical_path TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, updated_at TEXT NOT NULL) STRICT;
      CREATE TABLE pull_requests (pr_id INTEGER PRIMARY KEY, repo TEXT NOT NULL, number INTEGER NOT NULL, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL, author TEXT NOT NULL, pr_state TEXT NOT NULL, pr_created_at TEXT, fingerprint TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE (repo, number)) STRICT;
      CREATE TABLE review_runs (run_id TEXT PRIMARY KEY, scope_id TEXT NOT NULL REFERENCES pwd_scopes(scope_id), pr_id INTEGER NOT NULL REFERENCES pull_requests(pr_id), status TEXT NOT NULL, rank INTEGER, rank_reason TEXT NOT NULL, fingerprint TEXT NOT NULL, description TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT) STRICT;
      CREATE TABLE babysit_runs (run_id TEXT PRIMARY KEY, scope_id TEXT NOT NULL REFERENCES pwd_scopes(scope_id), pr_id INTEGER NOT NULL REFERENCES pull_requests(pr_id), status TEXT NOT NULL, rank INTEGER, rank_reason TEXT NOT NULL, fingerprint TEXT NOT NULL, description TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT) STRICT;
      CREATE TABLE pr_notes (note_id TEXT PRIMARY KEY, scope_id TEXT NOT NULL REFERENCES pwd_scopes(scope_id), pr_id INTEGER NOT NULL REFERENCES pull_requests(pr_id), workflow TEXT NOT NULL, run_id TEXT, created_at TEXT NOT NULL, note TEXT NOT NULL) STRICT;
      INSERT INTO pwd_scopes VALUES ('old-scope', '/old/workspace', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      INSERT INTO pull_requests VALUES (1, 'acme/widget-store', 7, 'https://github.com/acme/widget-store/pull/7', 'Example', 'alice', 'OPEN', NULL, 'head-7', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      INSERT INTO review_runs VALUES ('run-7', 'old-scope', 1, 'reviewing', 1, 'Review requested', 'head-7', '', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', NULL);
      INSERT INTO pr_notes VALUES ('note-7', 'old-scope', 1, 'review', 'run-7', '2026-01-01T00:00:00.000Z', 'Keep this note');
      PRAGMA user_version = 1;
    `);
    legacy.close();
    const database = openLedger(databasePath);
    try {
      expect(listRuns(database, { repo: "acme/widget-store" }).items.map(({ runId, repo }) => ({ runId, repo }))).toEqual([
        { runId: "run-7", repo: "acme/widget-store" },
      ]);
      expect(getRuns(database, { prUrl: "https://github.com/acme/widget-store/pull/7" }).items[0].notes.map(({ note }) => note)).toEqual([
        "Keep this note",
      ]);
      expect(database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pwd_scopes'").get()).toBeUndefined();
      expect(database.prepare("PRAGMA user_version").get().user_version).toBe(3);
    } finally {
      database.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("omits ranked PR rows from active lists", () => {
    const root = makeFolder();
    const database = openLedger(path.join(root, "ledger.sqlite"));
    try {
      startRun(database, runInput(1));
      startRun(database, { ...runInput(2), status: "reviewing" });
      expect(
        listRuns(database, { repo: "acme/widget-store", active: true }).items.map(({ number, status }) => ({ number, status })),
      ).toEqual([{ number: 2, status: "reviewing" }]);
    } finally {
      database.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("appends notes and freezes completed runs", () => {
    const root = makeFolder();
    const database = openLedger(path.join(root, "ledger.sqlite"));
    try {
      const run = startRun(database, runInput(3));
      addNote(database, { workflow: "review", prUrl: run.url, runId: run.runId, note: "Check pagination edge" });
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
      const output = execFileSync(path.join(bin, "pr_ledger"), ["list", "--repo", "acme/widget-store", "--json"], {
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

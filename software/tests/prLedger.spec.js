import { describe, expect, it } from "vitest";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {
  addNote,
  downgradeSchema,
  getActivitySession,
  getRuns,
  listActivitySessions,
  listRuns,
  openLedger,
  parseOptions,
  runCli,
  startActivitySession,
  startRun,
  updateActivitySession,
  updateRun,
} from "../scripts/advanced/llm/pr-ledger.mjs";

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

function activityInput(overrides = {}) {
  return {
    workflow: "review",
    status: "running",
    passNumber: 1,
    dryRun: false,
    targetUrls: [
      "https://github.com/acme/widget-store/pull/42",
      "https://github.com/acme/widget-store/pull/43",
    ],
    deadlineAt: "2026-01-02T11:04:05.000Z",
    nextPollAt: "2026-01-02T03:24:05.000Z",
    reason: "Initial review visit",
    ...overrides,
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

  it("starts one fixed activity session and attaches matching invocations", () => {
    const root = makeFolder();
    const database = openLedger(path.join(root, "ledger.sqlite"));
    const startedAt = new Date("2026-01-02T03:04:05.000Z");
    try {
      const started = startActivitySession(database, activityInput(), startedAt);
      const attached = startActivitySession(
        database,
        activityInput({ targetUrls: [...activityInput().targetUrls].reverse() }),
        new Date("2026-01-02T03:05:05.000Z"),
      );
      const dryRun = startActivitySession(database, activityInput({ dryRun: true }), startedAt);

      expect(started.attached).toBe(false);
      expect(started.item).toMatchObject({
        workflow: "review",
        status: "running",
        passNumber: 1,
        dryRun: false,
        reason: "Initial review visit",
        startedAt: startedAt.toISOString(),
        updatedAt: startedAt.toISOString(),
        nextPollAt: "2026-01-02T03:24:05.000Z",
        deadlineAt: "2026-01-02T11:04:05.000Z",
      });
      expect(started.item.targets.map(({ url, rank }) => ({ url, rank }))).toMatchInlineSnapshot(`
        [
          {
            "rank": 1,
            "url": "https://github.com/acme/widget-store/pull/42",
          },
          {
            "rank": 2,
            "url": "https://github.com/acme/widget-store/pull/43",
          },
        ]
      `);
      expect(attached.attached).toBe(true);
      expect(attached.item.sessionId).toBe(started.item.sessionId);
      expect(attached.item.updatedAt).toBe(started.item.updatedAt);
      expect(dryRun.attached).toBe(false);
      expect(dryRun.item.sessionId).not.toBe(started.item.sessionId);
    } finally {
      database.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("updates activity pass and blocker, then lists the current session", () => {
    const root = makeFolder();
    const database = openLedger(path.join(root, "ledger.sqlite"));
    try {
      const started = startActivitySession(database, activityInput(), new Date("2026-01-02T03:04:05.000Z"));
      const updated = updateActivitySession(
        database,
        {
          sessionId: started.item.sessionId,
          status: "parked",
          passNumber: 2,
          reason: "Waiting for user input",
          nextPollAt: "2026-01-02T03:40:00.000Z",
        },
        new Date("2026-01-02T03:20:00.000Z"),
      );
      const listed = listActivitySessions(database, { workflow: "review" });

      expect(updated).toMatchObject({
        sessionId: started.item.sessionId,
        status: "parked",
        passNumber: 2,
        reason: "Waiting for user input",
        updatedAt: "2026-01-02T03:20:00.000Z",
        nextPollAt: "2026-01-02T03:40:00.000Z",
      });
      expect(listed.items.map(({ sessionId, workflow, status, passNumber }) => ({ sessionId, workflow, status, passNumber }))).toEqual([
        { sessionId: started.item.sessionId, workflow: "review", status: "parked", passNumber: 2 },
      ]);
      expect(getActivitySession(database, started.item.sessionId).reason).toBe("Waiting for user input");
    } finally {
      database.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("exposes activity lifecycle through the installed command API", () => {
    const root = makeFolder();
    const databasePath = path.join(root, "ledger.sqlite");
    const started = runCli(
      [
        "activity",
        "start",
        "--workflow",
        "babysit",
        "--status",
        "running",
        "--pass-number",
        "1",
        "--deadline-at",
        "2026-01-02T11:04:05.000Z",
        "--target-url",
        "https://github.com/acme/widget-store/pull/50",
      ],
      { databasePath, now: new Date("2026-01-02T03:04:05.000Z") },
    );
    const updated = runCli(
      ["activity", "update", "--session-id", started.item.sessionId, "--status", "complete", "--reason", "Quiet interval passed"],
      { databasePath, now: new Date("2026-01-02T03:30:00.000Z") },
    );
    const listed = runCli(["activity", "list", "--active"], { databasePath, now: new Date("2026-01-02T03:31:00.000Z") });

    expect(started.attached).toBe(false);
    expect(updated.item.status).toBe("complete");
    expect(listed.items).toEqual([]);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("downgrades activity metadata without removing PR run history", () => {
    const root = makeFolder();
    const databasePath = path.join(root, "ledger.sqlite");
    const database = openLedger(databasePath);
    try {
      const run = startRun(database, { ...runInput(51), status: "reviewing" });
      const session = startActivitySession(
        database,
        activityInput({ targetUrls: [run.url] }),
        new Date("2026-01-02T03:04:05.000Z"),
      );
      updateActivitySession(database, { sessionId: session.item.sessionId, status: "complete" }, new Date("2026-01-02T03:30:00.000Z"));
      expect(downgradeSchema(database, 3)).toMatchObject({ fromVersion: 4, toVersion: 3 });
      expect(database.prepare("PRAGMA user_version").get().user_version).toBe(3);
      expect(database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'workflow_sessions'").get()).toBeUndefined();
      expect(listRuns(database, { repo: "acme/widget-store" }).items.map(({ url }) => url)).toContain(run.url);
    } finally {
      database.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("installs the generated PR ledger bundle under the existing command name", () => {
    expect(INSTALLER_SOURCE).toContain(".build/pr-ledger.js");
    expect(INSTALLER_SOURCE).toContain("command: `pr_ledger`");
  });
});

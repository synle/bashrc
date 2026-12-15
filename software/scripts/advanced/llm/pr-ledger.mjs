#!/usr/bin/env node
/** Shared, local PR status ledger for review and babysit workflows. */

import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

/** Current on-disk schema version. */
export const SCHEMA_VERSION = 2;
/** Database filename under the shared LLM root. */
export const DATABASE_FILENAME = "ledger.sqlite";
/** Maximum wait for another process to finish a SQLite write transaction. */
export const SQLITE_BUSY_TIMEOUT_MS = 5000;
/** Maximum accepted note size, in Unicode code units. */
export const MAX_NOTE_LENGTH = 20000;
/** Workflows supported by the ledger. */
export const WORKFLOWS = Object.freeze(["review", "babysit"]);
/** Run states accepted by review runs. */
export const REVIEW_STATUSES = Object.freeze([
  "ranked",
  "reviewing",
  "waiting_ci",
  "needs_user",
  "paused",
  "complete",
  "failed",
  "cancelled",
]);
/** Run states accepted by babysit runs. */
export const BABYSIT_STATUSES = Object.freeze([
  "ranked",
  "babysitting",
  "repairing",
  "waiting_ci",
  "needs_user",
  "paused",
  "complete",
  "failed",
  "cancelled",
]);
/** Terminal states that cannot be changed after completion. */
export const TERMINAL_STATUSES = Object.freeze(["complete", "failed", "cancelled"]);

const PR_STATES = Object.freeze(["UNKNOWN", "OPEN", "CLOSED", "MERGED"]);
const ACTIVE_STATUSES = Object.freeze(["reviewing", "babysitting", "repairing", "waiting_ci", "needs_user", "paused"]);
const WORKFLOW_TABLES = Object.freeze({ review: "review_runs", babysit: "babysit_runs" });
const OUTPUT_FIELDS = Object.freeze([
  "workflow",
  "runId",
  "url",
  "title",
  "author",
  "repo",
  "number",
  "prState",
  "prCreatedAt",
  "status",
  "rank",
  "rankReason",
  "fingerprint",
  "description",
  "createdAt",
  "updatedAt",
  "completedAt",
]);

/** Resolves the shared database path from the declared LLM root. */
export function resolveDatabasePath(rootFolder = process.env.LLM_ROOT_FOLDER) {
  if (typeof rootFolder !== "string" || rootFolder.length === 0 || !isAbsolute(rootFolder)) {
    throw new TypeError("LLM_ROOT_FOLDER must be an absolute path");
  }
  return join(rootFolder, DATABASE_FILENAME);
}

/** Opens the ledger, applies its schema, and returns a synchronous SQLite connection. */
export function openLedger(databasePath) {
  if (typeof databasePath !== "string" || !isAbsolute(databasePath)) {
    throw new TypeError("databasePath must be an absolute path");
  }
  mkdirSync(dirname(databasePath), { recursive: true, mode: 0o700 });
  const database = new DatabaseSync(databasePath);
  database.exec("PRAGMA foreign_keys = ON");
  database.exec(`PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS}`);
  database.exec("PRAGMA synchronous = NORMAL");
  migrateSchema(database);
  if (process.platform !== "win32") chmodSync(databasePath, 0o600);
  return database;
}

/** Creates or migrates the repo-keyed schema without dropping workflow history. */
export function migrateSchema(database) {
  runTransaction(database, () => {
    const { user_version: userVersion } = database.prepare("PRAGMA user_version").get();
    if (userVersion > SCHEMA_VERSION) {
      throw new Error(`Ledger schema ${userVersion} is newer than supported schema ${SCHEMA_VERSION}`);
    }
    if (userVersion === SCHEMA_VERSION) return;
    if (userVersion === 1) {
      migrateScopeSchema(database);
      return;
    }
    createRepoSchema(database);
  });
}

/** Creates a fresh schema whose activity belongs to PR repositories, not folders. */
function createRepoSchema(database) {
  database.exec(`
    CREATE TABLE pull_requests (
      pr_id INTEGER PRIMARY KEY,
      repo TEXT NOT NULL,
      number INTEGER NOT NULL CHECK (number > 0),
      url TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      author TEXT NOT NULL,
      pr_state TEXT NOT NULL CHECK (pr_state IN ('UNKNOWN', 'OPEN', 'CLOSED', 'MERGED')),
      pr_created_at TEXT,
      fingerprint TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (repo, number)
    ) STRICT;

    CREATE TABLE review_runs (
      run_id TEXT PRIMARY KEY,
      pr_id INTEGER NOT NULL REFERENCES pull_requests(pr_id),
      status TEXT NOT NULL CHECK (status IN (${REVIEW_STATUSES.map((status) => `'${status}'`).join(", ")})),
      rank INTEGER CHECK (rank IS NULL OR rank > 0),
      rank_reason TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    ) STRICT;

    CREATE TABLE babysit_runs (
      run_id TEXT PRIMARY KEY,
      pr_id INTEGER NOT NULL REFERENCES pull_requests(pr_id),
      status TEXT NOT NULL CHECK (status IN (${BABYSIT_STATUSES.map((status) => `'${status}'`).join(", ")})),
      rank INTEGER CHECK (rank IS NULL OR rank > 0),
      rank_reason TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    ) STRICT;

    CREATE TABLE pr_notes (
      note_id TEXT PRIMARY KEY,
      pr_id INTEGER NOT NULL REFERENCES pull_requests(pr_id),
      workflow TEXT NOT NULL CHECK (workflow IN ('review', 'babysit')),
      run_id TEXT,
      created_at TEXT NOT NULL,
      note TEXT NOT NULL CHECK (length(note) <= ${MAX_NOTE_LENGTH})
    ) STRICT;
    CREATE INDEX review_runs_pr_status ON review_runs(pr_id, status, updated_at);
    CREATE INDEX babysit_runs_pr_status ON babysit_runs(pr_id, status, updated_at);
    CREATE INDEX pr_notes_pr_created ON pr_notes(pr_id, created_at, note_id);
    PRAGMA user_version = ${SCHEMA_VERSION};
  `);
}

/** Copies schema-version-1 rows before removing folder-based relationships. */
function migrateScopeSchema(database) {
  database.exec(`
    CREATE TABLE review_runs_repo (
      run_id TEXT PRIMARY KEY,
      pr_id INTEGER NOT NULL REFERENCES pull_requests(pr_id),
      status TEXT NOT NULL CHECK (status IN (${REVIEW_STATUSES.map((status) => `'${status}'`).join(", ")})),
      rank INTEGER CHECK (rank IS NULL OR rank > 0),
      rank_reason TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    ) STRICT;
    INSERT INTO review_runs_repo SELECT run_id, pr_id, status, rank, rank_reason, fingerprint, description, created_at, updated_at, completed_at FROM review_runs;
    DROP TABLE review_runs;
    ALTER TABLE review_runs_repo RENAME TO review_runs;

    CREATE TABLE babysit_runs_repo (
      run_id TEXT PRIMARY KEY,
      pr_id INTEGER NOT NULL REFERENCES pull_requests(pr_id),
      status TEXT NOT NULL CHECK (status IN (${BABYSIT_STATUSES.map((status) => `'${status}'`).join(", ")})),
      rank INTEGER CHECK (rank IS NULL OR rank > 0),
      rank_reason TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    ) STRICT;
    INSERT INTO babysit_runs_repo SELECT run_id, pr_id, status, rank, rank_reason, fingerprint, description, created_at, updated_at, completed_at FROM babysit_runs;
    DROP TABLE babysit_runs;
    ALTER TABLE babysit_runs_repo RENAME TO babysit_runs;

    CREATE TABLE pr_notes_repo (
      note_id TEXT PRIMARY KEY,
      pr_id INTEGER NOT NULL REFERENCES pull_requests(pr_id),
      workflow TEXT NOT NULL CHECK (workflow IN ('review', 'babysit')),
      run_id TEXT,
      created_at TEXT NOT NULL,
      note TEXT NOT NULL CHECK (length(note) <= ${MAX_NOTE_LENGTH})
    ) STRICT;
    INSERT INTO pr_notes_repo SELECT note_id, pr_id, workflow, run_id, created_at, note FROM pr_notes;
    DROP TABLE pr_notes;
    ALTER TABLE pr_notes_repo RENAME TO pr_notes;

    DROP TABLE pwd_scopes;
    CREATE INDEX review_runs_pr_status ON review_runs(pr_id, status, updated_at);
    CREATE INDEX babysit_runs_pr_status ON babysit_runs(pr_id, status, updated_at);
    CREATE INDEX pr_notes_pr_created ON pr_notes(pr_id, created_at, note_id);
    PRAGMA user_version = ${SCHEMA_VERSION};
  `);
}

/** Runs a synchronous operation inside an immediate transaction and rolls back on failure. */
export function runTransaction(database, operation) {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

/** Normalizes a GitHub pull-request URL into its stable repository identity. */
export function parsePrUrl(value) {
  if (typeof value !== "string" || value.length > 2048) {
    throw new TypeError("--pr-url must be a GitHub pull-request URL under 2048 characters");
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new TypeError("--pr-url must be a valid GitHub pull-request URL");
  }
  const match = /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]*)\/?$/.exec(parsed.pathname);
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname !== "github.com" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    !match
  ) {
    throw new TypeError("--pr-url must be https://github.com/<owner>/<repo>/pull/<number>");
  }
  const [, owner, repoName, numberText] = match;
  const number = Number(numberText);
  if (!Number.isSafeInteger(number)) throw new TypeError("PR number exceeds the safe integer range");
  return {
    url: `https://github.com/${owner}/${repoName}/pull/${number}`,
    repo: `${owner}/${repoName}`,
    number,
  };
}

/** Starts one workflow run and returns its stable run record. */
export function startRun(database, input, now = new Date()) {
  const normalized = normalizeRunInput(input);
  const timestamp = normalizeTimestamp(now);
  const pr = parsePrUrl(normalized.prUrl);
  const runId = normalized.runId ?? randomUUID();
  const table = WORKFLOW_TABLES[normalized.workflow];

  return runTransaction(database, () => {
    const prId = upsertPr(database, pr, normalized, timestamp);
    const activeRun = database
      .prepare(
        `SELECT run_id AS runId, status FROM ${table}
         WHERE pr_id = ? AND status NOT IN (?, ?, ?)
         ORDER BY updated_at DESC, run_id ASC LIMIT 1`,
      )
      .get(prId, ...TERMINAL_STATUSES);
    if (activeRun) {
      if (normalized.runId !== undefined && normalized.runId !== activeRun.runId) {
        throw new Error("An active run already owns this PR and workflow");
      }
      if (activeRun.status === "ranked") {
        database
          .prepare(`UPDATE ${table} SET rank = ?, rank_reason = ?, fingerprint = ?, description = ?, updated_at = ? WHERE run_id = ?`)
          .run(normalized.rank, normalized.rankReason, normalized.fingerprint, normalized.description, timestamp, activeRun.runId);
      }
      return getRun(database, normalized.workflow, activeRun.runId);
    }

    const existingRun = normalized.runId
      ? database.prepare(`SELECT pr_id FROM ${table} WHERE run_id = ?`).get(normalized.runId)
      : undefined;
    if (existingRun && existingRun.pr_id !== prId) {
      throw new Error("--run-id already belongs to another PR or workflow");
    }
    if (existingRun) return getRun(database, normalized.workflow, normalized.runId);

    const run = {
      runId,
      prId,
      status: normalized.status,
      rank: normalized.rank,
      rankReason: normalized.rankReason,
      fingerprint: normalized.fingerprint,
      description: normalized.description,
      createdAt: timestamp,
      updatedAt: timestamp,
      completedAt: TERMINAL_STATUSES.includes(normalized.status) ? timestamp : null,
    };
    database
      .prepare(
        `INSERT INTO ${table} (run_id, pr_id, status, rank, rank_reason, fingerprint, description, created_at, updated_at, completed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        run.runId,
        run.prId,
        run.status,
        run.rank,
        run.rankReason,
        run.fingerprint,
        run.description,
        run.createdAt,
        run.updatedAt,
        run.completedAt,
      );
    return getRun(database, normalized.workflow, runId);
  });
}

/** Updates one nonterminal workflow run without changing another run for the same PR. */
export function updateRun(database, input, now = new Date()) {
  const workflow = validateWorkflow(input.workflow);
  const runId = requireString(input.runId, "--run-id", 128);
  const status = validateStatus(workflow, input.status);
  const table = WORKFLOW_TABLES[workflow];
  const timestamp = normalizeTimestamp(now);
  const allowedFields = {
    rank: input.rank === undefined ? undefined : parseRank(input.rank),
    rankReason: input.rankReason === undefined ? undefined : requireString(input.rankReason, "--rank-reason", 2000, true),
    fingerprint: input.fingerprint === undefined ? undefined : requireString(input.fingerprint, "--fingerprint", 2048, true),
    description: input.description === undefined ? undefined : requireString(input.description, "--description", 1000, true),
  };

  return runTransaction(database, () => {
    const current = database.prepare(`SELECT status FROM ${table} WHERE run_id = ?`).get(runId);
    if (!current) throw new RangeError("--run-id does not match a ledger run for this workflow");
    if (TERMINAL_STATUSES.includes(current.status)) {
      if (current.status === status && Object.values(allowedFields).every((value) => value === undefined)) {
        return getRun(database, workflow, runId);
      }
      throw new Error("A terminal run cannot change; start a new run instead");
    }

    const updates = ["status = ?", "updated_at = ?", "completed_at = ?"];
    const values = [status, timestamp, TERMINAL_STATUSES.includes(status) ? timestamp : null];
    const columns = {
      rank: "rank",
      rankReason: "rank_reason",
      fingerprint: "fingerprint",
      description: "description",
    };
    for (const [field, column] of Object.entries(columns)) {
      if (allowedFields[field] === undefined) continue;
      updates.push(`${column} = ?`);
      values.push(allowedFields[field]);
    }
    values.push(runId);
    database.prepare(`UPDATE ${table} SET ${updates.join(", ")} WHERE run_id = ?`).run(...values);
    return getRun(database, workflow, runId);
  });
}

/** Adds one append-only note to the stable PR record and optional workflow run. */
export function addNote(database, input, now = new Date()) {
  const workflow = validateWorkflow(input.workflow);
  const pr = parsePrUrl(input.prUrl);
  const note = requireString(input.note, "--note", MAX_NOTE_LENGTH);
  const runId = input.runId === undefined ? null : requireString(input.runId, "--run-id", 128);
  const noteId = input.noteId === undefined ? randomUUID() : requireString(input.noteId, "--note-id", 128);
  const timestamp = normalizeTimestamp(now);
  const table = WORKFLOW_TABLES[workflow];

  return runTransaction(database, () => {
    const prRow = findPr(database, pr);
    if (!prRow) throw new RangeError("PR must have a ledger run before adding a note");
    if (runId) {
      const run = database.prepare(`SELECT pr_id FROM ${table} WHERE run_id = ?`).get(runId);
      if (!run || run.pr_id !== prRow.pr_id) {
        throw new RangeError("--run-id does not match this PR and workflow");
      }
    }
    database
      .prepare("INSERT INTO pr_notes (note_id, pr_id, workflow, run_id, created_at, note) VALUES (?, ?, ?, ?, ?, ?)")
      .run(noteId, prRow.pr_id, workflow, runId, timestamp, note);
    return { noteId, repo: pr.repo, workflow, runId, url: pr.url, createdAt: timestamp, note };
  });
}

/** Lists repo-keyed ledger runs with optional repository and workflow filters. */
export function listRuns(database, options = {}) {
  const repo = options.repo === undefined ? undefined : validateRepo(options.repo);
  const workflow = options.workflow === undefined ? undefined : validateWorkflow(options.workflow);
  const selectedWorkflows = workflow ? [workflow] : WORKFLOWS;
  const items = [];
  for (const selectedWorkflow of selectedWorkflows) {
    const table = WORKFLOW_TABLES[selectedWorkflow];
    const conditions = [];
    const values = [];
    if (repo !== undefined) {
      conditions.push("lower(p.repo) = ?");
      values.push(repo);
    }
    if (options.active === true) {
      conditions.push(`r.status IN (${ACTIVE_STATUSES.map(() => "?").join(", ")})`);
      values.push(...ACTIVE_STATUSES);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const rows = database
      .prepare(
        `SELECT r.run_id AS runId, r.status, r.rank, r.rank_reason AS rankReason,
                r.fingerprint, r.description, r.created_at AS createdAt, r.updated_at AS updatedAt,
                r.completed_at AS completedAt, p.url, p.title, p.author, p.repo, p.number,
                p.pr_state AS prState, p.pr_created_at AS prCreatedAt
         FROM ${table} r
         JOIN pull_requests p ON p.pr_id = r.pr_id
         ${where}`,
      )
      .all(...values)
      .map((row) => ({ workflow: selectedWorkflow, ...row }));
    items.push(...rows);
  }
  items.sort(compareRuns);
  return { schemaVersion: SCHEMA_VERSION, items: items.map(projectOutput) };
}

/** Gets every matching run for one PR URL, optionally filtered by workflow. */
export function getRuns(database, options = {}) {
  const pr = parsePrUrl(options.prUrl);
  const result = listRuns(database, options);
  const notesQuery = database.prepare(
    `SELECT n.note_id AS noteId, n.workflow, n.run_id AS runId, n.created_at AS createdAt, n.note
     FROM pr_notes n JOIN pull_requests p ON p.pr_id = n.pr_id
     WHERE p.url = ? AND n.workflow = ?
     ORDER BY n.created_at ASC, n.note_id ASC`,
  );
  const items = result.items
    .filter((item) => item.url === pr.url)
    .map((item) => ({
      ...item,
      notes: notesQuery.all(pr.url, item.workflow),
    }));
  return { schemaVersion: SCHEMA_VERSION, items };
}

/** Parses the CLI, executes one command, and writes its stable JSON result. */
export function runCli(args, context = {}) {
  if (args.length === 0 || args[0] === "--help" || args[0] === "-h") return { help: HELP_TEXT };
  const [command, ...remaining] = args;
  if (!["init", "list", "get", "start", "update", "set", "note"].includes(command)) {
    throw new TypeError(`Unknown command '${command}'. Use --help for usage.`);
  }
  const commandArgs = [...remaining];
  if (command === "note" && commandArgs.shift() !== "add") {
    throw new TypeError("Usage: pr_ledger note add --workflow ...");
  }
  const parsed = parseOptions(commandArgs);
  const databasePath = context.databasePath ?? resolveDatabasePath(context.rootFolder);
  const database = openLedger(databasePath);
  try {
    if (command === "init") return { schemaVersion: SCHEMA_VERSION, databasePath };
    if (command === "list") return listRuns(database, parsed);
    if (command === "get") return getRuns(database, { ...parsed, prUrl: parsed["pr-url"] });
    if (command === "start") return { schemaVersion: SCHEMA_VERSION, item: startRun(database, toRunInput(parsed), context.now) };
    if (command === "update" || command === "set") {
      return { schemaVersion: SCHEMA_VERSION, item: updateRun(database, toUpdateInput(parsed), context.now) };
    }
    if (command === "note") return { schemaVersion: SCHEMA_VERSION, item: addNote(database, toNoteInput(parsed), context.now) };
  } finally {
    database.close();
  }
}

/** Parses long options, rejecting duplicates, missing values, and unknown names. */
export function parseOptions(args) {
  const values = {};
  const allowed = new Set([
    "active",
    "author",
    "repo",
    "description",
    "fingerprint",
    "note",
    "note-id",
    "pr-created-at",
    "pr-state",
    "pr-url",
    "rank",
    "rank-reason",
    "run-id",
    "status",
    "title",
    "workflow",
  ]);
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (!token.startsWith("--")) throw new TypeError(`Unexpected argument '${token}'`);
    const equals = token.indexOf("=");
    const key = token.slice(2, equals === -1 ? undefined : equals);
    if (key === "json") continue;
    if (!allowed.has(key)) throw new TypeError(`Unknown option '--${key}'`);
    if (Object.hasOwn(values, key)) throw new TypeError(`Option '--${key}' was provided more than once`);
    if (key === "active") {
      values[key] = true;
      continue;
    }
    const value = equals === -1 ? args[++index] : token.slice(equals + 1);
    if (value === undefined || (equals === -1 && value.startsWith("--"))) {
      throw new TypeError(`Option '--${key}' requires a value`);
    }
    values[key] = value;
  }
  return values;
}

/** Closes the database connection after one CLI invocation. */
/** Validates and projects one run record without exposing database column names. */
function projectOutput(row) {
  const output = {};
  for (const key of OUTPUT_FIELDS) output[key] = row[key] ?? null;
  return output;
}

/** Sorts runs deterministically by workflow, rank, repository identity, and run ID. */
function compareRuns(left, right) {
  return (
    compareText(left.workflow, right.workflow) ||
    compareNullableNumber(left.rank, right.rank) ||
    compareText(left.repo, right.repo) ||
    left.number - right.number ||
    compareText(left.createdAt, right.createdAt) ||
    compareText(left.runId, right.runId)
  );
}

/** Compares strings by code-unit order so locale settings cannot change JSON order. */
function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Sorts null ranks after numeric ranks. */
function compareNullableNumber(left, right) {
  if (left === null || left === undefined) return right === null || right === undefined ? 0 : 1;
  if (right === null || right === undefined) return -1;
  return left - right;
}

/** Upserts verified PR metadata and returns its database identity. */
function upsertPr(database, pr, input, timestamp) {
  const current = findPrDetails(database, pr);
  const title = requireString(input.title, "--title", 1000);
  const author = requireString(input.author, "--author", 256);
  let prState = current?.pr_state ?? "UNKNOWN";
  if (input.prState !== undefined) prState = validatePrState(input.prState);
  let prCreatedAt = current?.pr_created_at ?? null;
  if (input.prCreatedAt !== undefined) prCreatedAt = normalizeTimestamp(input.prCreatedAt);
  let fingerprint = current?.fingerprint ?? "";
  if (input.fingerprint !== undefined) {
    fingerprint = requireString(input.fingerprint, "--fingerprint", 2048, true);
  }
  database
    .prepare(
      `INSERT INTO pull_requests (repo, number, url, title, author, pr_state, pr_created_at, fingerprint, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(repo, number) DO UPDATE SET
         url = excluded.url, title = excluded.title, author = excluded.author,
         pr_state = excluded.pr_state, pr_created_at = COALESCE(excluded.pr_created_at, pull_requests.pr_created_at),
         fingerprint = excluded.fingerprint, updated_at = excluded.updated_at`,
    )
    .run(pr.repo, pr.number, pr.url, title, author, prState, prCreatedAt, fingerprint, timestamp, timestamp);
  return findPr(database, pr).pr_id;
}

/** Finds a PR by its parsed repository identity. */
function findPr(database, pr) {
  return findPrDetails(database, pr);
}

/** Reads stored PR metadata without exposing user data in errors. */
function findPrDetails(database, pr) {
  return database
    .prepare("SELECT pr_id, url, pr_state, pr_created_at, fingerprint FROM pull_requests WHERE repo = ? AND number = ?")
    .get(pr.repo, pr.number);
}

/** Reads one run by workflow and stable run ID. */
function getRun(database, workflow, runId) {
  const table = WORKFLOW_TABLES[workflow];
  const row = database
    .prepare(
      `SELECT r.run_id AS runId, r.status, r.rank, r.rank_reason AS rankReason,
              r.fingerprint, r.description, r.created_at AS createdAt, r.updated_at AS updatedAt,
              r.completed_at AS completedAt, p.url, p.title, p.author, p.repo, p.number,
              p.pr_state AS prState, p.pr_created_at AS prCreatedAt
       FROM ${table} r JOIN pull_requests p ON p.pr_id = r.pr_id WHERE r.run_id = ?`,
    )
    .get(runId);
  if (!row) throw new RangeError("Ledger run disappeared during the update");
  return projectOutput({ workflow, ...row });
}

/** Validates and normalizes new run input. */
function normalizeRunInput(input) {
  const workflow = validateWorkflow(input.workflow);
  return {
    workflow,
    prUrl: requireString(input.prUrl, "--pr-url", 2048),
    title: requireString(input.title, "--title", 1000),
    author: requireString(input.author, "--author", 256),
    status: validateStatus(workflow, input.status),
    rank: input.rank === undefined ? null : parseRank(input.rank),
    rankReason: input.rankReason === undefined ? "" : requireString(input.rankReason, "--rank-reason", 2000, true),
    fingerprint: input.fingerprint === undefined ? "" : requireString(input.fingerprint, "--fingerprint", 2048, true),
    description: input.description === undefined ? "" : requireString(input.description, "--description", 1000, true),
    prState: input.prState,
    prCreatedAt: input.prCreatedAt,
    runId: input.runId === undefined ? undefined : requireString(input.runId, "--run-id", 128),
  };
}

/** Converts parsed CLI options into a run input object. */
function toRunInput(values) {
  return {
    workflow: values.workflow,
    prUrl: values["pr-url"],
    title: values.title,
    author: values.author,
    status: values.status,
    rank: values.rank,
    rankReason: values["rank-reason"],
    fingerprint: values.fingerprint,
    description: values.description,
    prState: values["pr-state"],
    prCreatedAt: values["pr-created-at"],
    runId: values["run-id"],
  };
}

/** Converts parsed CLI options into an update input object. */
function toUpdateInput(values) {
  return {
    workflow: values.workflow,
    runId: values["run-id"],
    status: values.status,
    rank: values.rank,
    rankReason: values["rank-reason"],
    fingerprint: values.fingerprint,
    description: values.description,
  };
}

/** Converts parsed CLI options into a note input object. */
function toNoteInput(values) {
  return {
    workflow: values.workflow,
    prUrl: values["pr-url"],
    runId: values["run-id"],
    noteId: values["note-id"],
    note: values.note,
  };
}

/** Validates a full GitHub repository identity. */
function validateRepo(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value)) {
    throw new TypeError("--repo must be OWNER/REPO");
  }
  return value.toLowerCase();
}

/** Validates a supported workflow name. */
function validateWorkflow(value) {
  if (!WORKFLOWS.includes(value)) throw new TypeError("--workflow must be 'review' or 'babysit'");
  return value;
}

/** Validates a workflow-specific status. */
function validateStatus(workflow, value) {
  const allowed = workflow === "review" ? REVIEW_STATUSES : BABYSIT_STATUSES;
  if (!allowed.includes(value)) throw new TypeError(`--status is invalid for workflow '${workflow}'`);
  return value;
}

/** Validates a GitHub pull-request lifecycle state. */
function validatePrState(value) {
  if (!PR_STATES.includes(value)) throw new TypeError("--pr-state must be UNKNOWN, OPEN, CLOSED, or MERGED");
  return value;
}

/** Parses a positive integer rank. */
function parseRank(value) {
  const rank = Number(value);
  if (!Number.isSafeInteger(rank) || rank < 1) throw new TypeError("--rank must be a positive safe integer");
  return rank;
}

/** Validates one string option and its maximum length. */
function requireString(value, option, maximumLength, allowEmpty = false) {
  if (typeof value !== "string" || value.length > maximumLength || (!allowEmpty && value.trim().length === 0)) {
    throw new TypeError(`${option} must be a string no longer than ${maximumLength} characters`);
  }
  return value;
}

/** Normalizes a timestamp to an ISO-8601 UTC value. */
function normalizeTimestamp(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new TypeError("Timestamp must be a valid date");
  return date.toISOString();
}

/** Writes one result as stable, indented JSON. */
function writeResult(result) {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

/** Writes a typed error and chooses a retryable process status. */
function writeError(error) {
  const code = error?.code === "SQLITE_BUSY" || error?.code === "SQLITE_LOCKED" ? "database_busy" : "invalid_request";
  const retryable = code === "database_busy";
  process.stderr.write(`${JSON.stringify({ error: { code, message: error.message, retryable } })}\n`);
}

/** Human-readable command contract. */
export const HELP_TEXT = [
  "pr_ledger list [--repo OWNER/REPO] [--workflow review|babysit] [--active]",
  "pr_ledger get --pr-url URL [--workflow review|babysit]",
  "pr_ledger start --workflow review|babysit --pr-url URL --title TEXT --author NAME --status STATE [--rank N] [--rank-reason TEXT] [--fingerprint VALUE]",
  "pr_ledger update --workflow review|babysit --run-id ID --status STATE [--rank N] [--rank-reason TEXT] [--fingerprint VALUE] [--description TEXT]",
  "pr_ledger note add --workflow review|babysit --pr-url URL --note TEXT [--run-id ID]",
  "pr_ledger init",
  "Read commands default to every repository and both workflows. Writes require an explicit workflow.",
].join("\n");

/** Executes the command-line interface without printing raw exception details. */
export function main(args = process.argv.slice(2)) {
  try {
    const result = runCli(args);
    if (result.help) process.stdout.write(`${result.help}\n`);
    else writeResult(result);
  } catch (error) {
    writeError(error);
    process.exitCode = error?.code === "SQLITE_BUSY" || error?.code === "SQLITE_LOCKED" ? 75 : 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();

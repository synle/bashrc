#!/usr/bin/env node
/** Shared, local PR status ledger for review and babysit workflows. */

import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { collectPrFingerprint } from "./pr-fingerprint.mjs";

/** Current on-disk schema version. */
export const SCHEMA_VERSION = 4;
/** Repo-keyed schema version before checkout registries were added. */
const REPO_SCHEMA_VERSION = 2;
/** Schema version before workflow activity sessions were added. */
const PATH_REGISTRY_SCHEMA_VERSION = 3;
/** Workflow-level activity states that remain visible as current work. */
const ACTIVITY_STATUSES = Object.freeze(["running", "waiting", "parked", "complete", "paused", "cancelled", "failed"]);
const ACTIVE_ACTIVITY_STATUSES = Object.freeze(["running", "waiting", "parked"]);
const TERMINAL_ACTIVITY_STATUSES = Object.freeze(["complete", "paused", "cancelled", "failed"]);
const MAX_ACTIVITY_TARGETS = 500;
const MAX_ACTIVITY_SESSIONS = 100;
const MAX_ACTIVITY_REASON_LENGTH = 500;
/** Default age for PR-ledger history pruning, in days. */
const DEFAULT_PRUNE_AGE_DAYS = 21;
/** Minimum and maximum ages accepted by the PR-ledger prune command. */
const MIN_PRUNE_AGE_DAYS = 1;
const MAX_PRUNE_AGE_DAYS = 3650;
/** Number of milliseconds in one day. */
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;
/** Database filename under the shared LLM root. */
export const DATABASE_FILENAME = "ledger.sqlite";
/** Maximum wait for another process to finish a SQLite write transaction. */
export const SQLITE_BUSY_TIMEOUT_MS = 5000;
/** Maximum accepted note size, in Unicode code units. */
export const MAX_NOTE_LENGTH = 20000;
/** Maximum rows returned by one filtered repository query. */
const MAX_LIST_RESULTS = 500;
/** Maximum repositories returned from one workspace search. */
const MAX_REPO_SEARCH_RESULTS = 100;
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
  "snapshot",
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
    let currentVersion = userVersion;
    if (currentVersion === 0) {
      createRepoSchema(database);
      currentVersion = REPO_SCHEMA_VERSION;
    }
    if (currentVersion === 1) {
      migrateScopeSchema(database);
      currentVersion = REPO_SCHEMA_VERSION;
    }
    if (currentVersion === REPO_SCHEMA_VERSION) {
      migratePathRegistrySchema(database);
      currentVersion = PATH_REGISTRY_SCHEMA_VERSION;
    }
    if (currentVersion === PATH_REGISTRY_SCHEMA_VERSION) migrateActivitySchema(database);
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
    PRAGMA user_version = ${REPO_SCHEMA_VERSION};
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
    PRAGMA user_version = ${REPO_SCHEMA_VERSION};
  `);
}

/** Adds local checkout registrations and current-head PR snapshots without changing run history. */
function migratePathRegistrySchema(database) {
  database.exec(`
    CREATE TABLE repo_folders (
      canonical_path TEXT PRIMARY KEY,
      repo TEXT NOT NULL CHECK (repo GLOB '*/*'),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX repo_folders_repo ON repo_folders(repo, canonical_path);

    CREATE TABLE pr_snapshots (
      pr_id INTEGER PRIMARY KEY REFERENCES pull_requests(pr_id),
      head_sha TEXT NOT NULL,
      review_decision TEXT NOT NULL CHECK (review_decision IN ('APPROVED', 'CHANGES_REQUESTED', 'REVIEW_REQUIRED', 'UNKNOWN')),
      ci_state TEXT NOT NULL CHECK (ci_state IN ('PASSING', 'FAILING', 'PENDING', 'UNKNOWN')),
      mergeable TEXT NOT NULL CHECK (mergeable IN ('MERGEABLE', 'CONFLICTING', 'UNKNOWN')),
      is_draft INTEGER NOT NULL CHECK (is_draft IN (0, 1)),
      unresolved_threads INTEGER NOT NULL CHECK (unresolved_threads >= 0),
      checked_at TEXT NOT NULL
    ) STRICT;
    PRAGMA user_version = ${PATH_REGISTRY_SCHEMA_VERSION};
  `);
}

/** Adds workflow-level activity sessions without changing per-PR history. */
function migrateActivitySchema(database) {
  database.exec(`
    CREATE TABLE workflow_sessions (
      session_id TEXT PRIMARY KEY,
      workflow TEXT NOT NULL CHECK (workflow IN ('review', 'babysit')),
      status TEXT NOT NULL CHECK (status IN (${ACTIVITY_STATUSES.map((status) => `'${status}'`).join(", ")})),
      pass_number INTEGER NOT NULL CHECK (pass_number > 0),
      dry_run INTEGER NOT NULL CHECK (dry_run IN (0, 1)),
      scope_fingerprint TEXT NOT NULL CHECK (length(scope_fingerprint) = 64),
      reason TEXT NOT NULL CHECK (length(reason) <= ${MAX_ACTIVITY_REASON_LENGTH}),
      started_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      next_poll_at TEXT,
      deadline_at TEXT NOT NULL,
      completed_at TEXT
    ) STRICT;
    CREATE TABLE workflow_session_targets (
      session_id TEXT NOT NULL REFERENCES workflow_sessions(session_id) ON DELETE CASCADE,
      url TEXT NOT NULL,
      repo TEXT NOT NULL CHECK (repo GLOB '*/*'),
      number INTEGER NOT NULL CHECK (number > 0),
      rank INTEGER NOT NULL CHECK (rank > 0),
      PRIMARY KEY (session_id, url),
      UNIQUE (session_id, rank)
    ) STRICT;
    CREATE INDEX workflow_sessions_status_updated ON workflow_sessions(status, updated_at, session_id);
    CREATE INDEX workflow_session_targets_repo ON workflow_session_targets(repo, session_id, rank);
    CREATE UNIQUE INDEX workflow_sessions_active_scope ON workflow_sessions(workflow, scope_fingerprint)
      WHERE status IN ('running', 'waiting', 'parked');
    PRAGMA user_version = ${SCHEMA_VERSION};
  `);
}

/** Downgrades schema version 4 to 3 by removing only activity-session metadata.
 * @param {DatabaseSync} database Open ledger connection.
 * @param {number|string} targetVersion Required target schema version.
 * @returns {{schemaVersion: number, fromVersion: number, toVersion: number, removedSessions: number}} Downgrade result.
 * @throws {TypeError|Error} If the target version is unsupported or sessions remain active.
 * @sideEffects Drops workflow-session tables but preserves per-PR review and babysit history.
 */
export function downgradeSchema(database, targetVersion) {
  const parsedVersion = Number(targetVersion);
  if (parsedVersion !== PATH_REGISTRY_SCHEMA_VERSION) {
    throw new TypeError(`--to-version must be ${PATH_REGISTRY_SCHEMA_VERSION}`);
  }
  return runTransaction(database, () => {
    const { user_version: currentVersion } = database.prepare("PRAGMA user_version").get();
    if (currentVersion !== SCHEMA_VERSION) {
      throw new Error(`Ledger schema ${currentVersion} cannot be downgraded to ${parsedVersion}`);
    }
    const active = database
      .prepare(`SELECT COUNT(*) AS count FROM workflow_sessions WHERE status IN (${ACTIVE_ACTIVITY_STATUSES.map(() => "?").join(", ")})`)
      .get(...ACTIVE_ACTIVITY_STATUSES).count;
    if (active > 0) throw new Error("Cannot downgrade while workflow activity sessions are active");
    const removedSessions = database.prepare("SELECT COUNT(*) AS count FROM workflow_sessions").get().count;
    database.exec(
      `DROP TABLE workflow_session_targets; DROP TABLE workflow_sessions; PRAGMA user_version = ${PATH_REGISTRY_SCHEMA_VERSION};`,
    );
    return {
      schemaVersion: PATH_REGISTRY_SCHEMA_VERSION,
      fromVersion: currentVersion,
      toVersion: PATH_REGISTRY_SCHEMA_VERSION,
      removedSessions,
    };
  });
}

/** Registers a verified Git repository root under its canonical local path.
 * @param {DatabaseSync} database Open ledger connection.
 * @param {{path: string, repo: string}} input Absolute Git root and expected OWNER/REPO.
 * @param {Date|string} [now] Timestamp for deterministic persistence.
 * @returns {{path: string, repo: string, createdAt: string, updatedAt: string}} The saved mapping.
 * @throws {TypeError|Error} If the path, origin, or repository identity is invalid.
 * @sideEffects Runs bounded Git subprocesses and writes the local registry.
 */
export function registerRepoFolder(database, input, now = new Date()) {
  const canonicalPath = resolveGitRoot(input.path);
  const repo = validateRepo(input.repo);
  if (readGitHubRepo(canonicalPath) !== repo) throw new Error("--repo does not match the repository origin");
  const timestamp = normalizeTimestamp(now);
  return runTransaction(database, () => {
    const existing = database.prepare("SELECT repo, created_at AS createdAt FROM repo_folders WHERE canonical_path = ?").get(canonicalPath);
    if (existing && existing.repo !== repo) throw new Error("Registered path already maps to another repository");
    database
      .prepare(
        `INSERT INTO repo_folders (canonical_path, repo, created_at, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(canonical_path) DO UPDATE SET updated_at = excluded.updated_at`,
      )
      .run(canonicalPath, repo, existing?.createdAt ?? timestamp, timestamp);
    return { path: canonicalPath, repo, createdAt: existing?.createdAt ?? timestamp, updatedAt: timestamp };
  });
}

/** Lists registered checkout paths in stable canonical-path order.
 * @param {DatabaseSync} database Open ledger connection.
 * @returns {{schemaVersion: number, items: Array<{path: string, repo: string, createdAt: string, updatedAt: string}>}} The local mappings.
 */
export function listRepoFolders(database) {
  const items = database
    .prepare(
      "SELECT canonical_path AS path, repo, created_at AS createdAt, updated_at AS updatedAt FROM repo_folders ORDER BY canonical_path",
    )
    .all();
  return { schemaVersion: SCHEMA_VERSION, items };
}

/** Looks up one exact canonical checkout path.
 * @param {DatabaseSync} database Open ledger connection.
 * @param {{path: string}} input Absolute existing folder to resolve.
 * @returns {{schemaVersion: number, items: Array<Object>}} Zero or one matching mapping.
 * @throws {TypeError|Error} If the path is not an existing absolute folder.
 */
export function findRepoFolder(database, input) {
  const canonicalPath = resolveExistingFolder(input.path);
  const item = database
    .prepare(
      "SELECT canonical_path AS path, repo, created_at AS createdAt, updated_at AS updatedAt FROM repo_folders WHERE canonical_path = ?",
    )
    .get(canonicalPath);
  return { schemaVersion: SCHEMA_VERSION, items: item ? [item] : [] };
}

/** Finds registrations equal to or below one canonical workspace path.
 * @param {DatabaseSync} database Open ledger connection.
 * @param {{path: string}} input Absolute existing workspace folder.
 * @returns {{schemaVersion: number, items: Array<Object>}} Up to 100 matching mappings.
 * @throws {TypeError|RangeError|Error} If the path is invalid or exceeds the result cap.
 */
export function searchRepoFolders(database, input) {
  const workspace = normalizePathForCompare(resolveExistingFolder(input.path));
  const folderPrefix = workspace.endsWith(sep) ? workspace : workspace + sep;
  const pathColumn = process.platform === "win32" ? "lower(canonical_path)" : "canonical_path";
  const items = database
    .prepare(
      `SELECT canonical_path AS path, repo, created_at AS createdAt, updated_at AS updatedAt
     FROM repo_folders
     WHERE ${pathColumn} = ? OR substr(${pathColumn}, 1, length(?)) = ?
     ORDER BY canonical_path LIMIT ?`,
    )
    .all(workspace, folderPrefix, folderPrefix, MAX_REPO_SEARCH_RESULTS + 1);
  if (items.length > MAX_REPO_SEARCH_RESULTS) throw new RangeError("Workspace search exceeds 100 registered repositories");
  return { schemaVersion: SCHEMA_VERSION, items };
}

/** Removes one exact registered checkout path, including a deleted checkout.
 * @param {DatabaseSync} database Open ledger connection.
 * @param {{path: string}} input Absolute registered path.
 * @returns {{path: string, removed: boolean}} Whether a mapping was removed.
 * @throws {TypeError} If the path is not absolute.
 * @sideEffects Deletes one local registry row.
 */
export function unregisterRepoFolder(database, input) {
  const canonicalPath = resolveRegisteredFolder(input.path);
  return runTransaction(database, () => {
    const result = database.prepare("DELETE FROM repo_folders WHERE canonical_path = ?").run(canonicalPath);
    return { path: canonicalPath, removed: result.changes === 1 };
  });
}

/** Stores verified current-head PR metadata without review or comment bodies.
 * @param {DatabaseSync} database Open ledger connection.
 * @param {Record<string, string|boolean>} input Parsed snapshot CLI fields.
 * @param {Date|string} [now] Verification timestamp.
 * @returns {Object} The saved snapshot without private review content.
 * @throws {TypeError|RangeError} If snapshot values or the existing PR identity are invalid.
 * @sideEffects Writes one current-head snapshot row.
 */
export function savePrSnapshot(database, input, now = new Date()) {
  const pr = parsePrUrl(input["pr-url"]);
  const headSha = requireString(input["head-sha"], "--head-sha", 64);
  if (!/^[a-f0-9]{7,64}$/i.test(headSha)) throw new TypeError("--head-sha must be a hexadecimal Git commit ID");
  const reviewDecision = validateSnapshotValue(
    input["review-decision"],
    ["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED", "UNKNOWN"],
    "--review-decision",
  );
  const ciState = validateSnapshotValue(input["ci-state"], ["PASSING", "FAILING", "PENDING", "UNKNOWN"], "--ci-state");
  const mergeable = validateSnapshotValue(input.mergeable, ["MERGEABLE", "CONFLICTING", "UNKNOWN"], "--mergeable");
  const unresolvedThreads = Number(input["unresolved-threads"]);
  if (!Number.isSafeInteger(unresolvedThreads) || unresolvedThreads < 0 || unresolvedThreads > 100000) {
    throw new TypeError("--unresolved-threads must be an integer from 0 to 100000");
  }
  const timestamp = normalizeTimestamp(now);
  return runTransaction(database, () => {
    const prRow = findPr(database, pr);
    if (!prRow) throw new RangeError("PR must have a ledger run before saving a snapshot");
    const result = database
      .prepare(
        `INSERT INTO pr_snapshots (pr_id, head_sha, review_decision, ci_state, mergeable, is_draft, unresolved_threads, checked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(pr_id) DO UPDATE SET head_sha = excluded.head_sha, review_decision = excluded.review_decision,
         ci_state = excluded.ci_state, mergeable = excluded.mergeable, is_draft = excluded.is_draft,
         unresolved_threads = excluded.unresolved_threads, checked_at = excluded.checked_at
       WHERE excluded.checked_at > pr_snapshots.checked_at`,
      )
      .run(prRow.pr_id, headSha, reviewDecision, ciState, mergeable, input.draft === true ? 1 : 0, unresolvedThreads, timestamp);
    if (result.changes !== 1) throw new Error("A newer PR snapshot already exists");
    return {
      url: pr.url,
      repo: pr.repo,
      number: pr.number,
      headSha,
      reviewDecision,
      ciState,
      mergeable,
      isDraft: input.draft === true,
      unresolvedThreads,
      checkedAt: timestamp,
    };
  });
}

/** Resolves an absolute registry path even when its checkout no longer exists.
 * @param {string} value Registered absolute path.
 * @returns {string} Canonical path or normalized missing path.
 * @throws {TypeError|Error} If the path is relative or fails for another filesystem reason.
 */
function resolveRegisteredFolder(value) {
  if (typeof value !== "string" || !isAbsolute(value)) throw new TypeError("--path must be an absolute path");
  try {
    return realpathSync(value);
  } catch (error) {
    if (error?.code === "ENOENT") return resolve(value);
    throw error;
  }
}

/** Resolves an absolute path and verifies it is an existing directory. */
function resolveExistingFolder(value) {
  if (typeof value !== "string" || !isAbsolute(value)) throw new TypeError("--path must be an absolute path");
  const canonicalPath = realpathSync(value);
  if (!statSync(canonicalPath).isDirectory()) throw new TypeError("--path must be an existing folder");
  return canonicalPath;
}

/** Requires a registered path to be its actual Git root. */
function resolveGitRoot(value) {
  const canonicalPath = resolveExistingFolder(value);
  let gitRoot;
  try {
    gitRoot = execFileSync("git", ["-C", canonicalPath, "rev-parse", "--show-toplevel"], { encoding: "utf8", timeout: 5000 }).trim();
  } catch {
    throw new TypeError("--path must be an existing Git repository root");
  }
  if (normalizePathForCompare(realpathSync(gitRoot)) !== normalizePathForCompare(canonicalPath)) {
    throw new TypeError("--path must be the Git repository root");
  }
  return canonicalPath;
}

/** Validates the GitHub identity exposed by the repository's origin remote. */
function readGitHubRepo(folder) {
  let remote;
  try {
    remote = execFileSync("git", ["-C", folder, "remote", "get-url", "origin"], { encoding: "utf8", timeout: 5000 }).trim();
  } catch {
    throw new TypeError("Repository must have a GitHub origin remote");
  }
  const match =
    /^(?:https:\/\/github\.com\/|ssh:\/\/[^@/]+@github\.com[/:]|(?:[^@/]+@)?github\.com:)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/i.exec(
      remote,
    );
  if (!match) throw new TypeError("Repository origin must identify github.com OWNER/REPO");
  return validateRepo(match[1]);
}

/** Normalizes local path comparison on Windows. */
function normalizePathForCompare(value) {
  const normalized = resolve(value);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

/** Validates one allowed snapshot enum value. */
function validateSnapshotValue(value, allowed, option) {
  if (!allowed.includes(value)) throw new TypeError(`${option} must be one of ${allowed.join(", ")}`);
  return value;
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
  const repoList =
    options.repo === undefined ? undefined : [...new Set((Array.isArray(options.repo) ? options.repo : [options.repo]).map(validateRepo))];
  if (repoList && repoList.length > MAX_REPO_SEARCH_RESULTS) throw new RangeError("--repo accepts at most 100 repositories");
  const workflow = options.workflow === undefined ? undefined : validateWorkflow(options.workflow);
  const selectedWorkflows = workflow ? [workflow] : WORKFLOWS;
  const recentComplete = options["recent-complete"] === undefined ? undefined : parseBoundedCount(options["recent-complete"]);
  const hasBoundedFilter = options.active === true || options.incomplete === true || recentComplete !== undefined;
  const recentOnly = recentComplete !== undefined && options.incomplete !== true && options.active !== true;
  let limitClause = "";
  if (recentOnly) limitClause = `ORDER BY r.updated_at DESC, r.run_id ASC LIMIT ${recentComplete}`;
  else if (hasBoundedFilter) limitClause = `LIMIT ${MAX_LIST_RESULTS + 1}`;
  const items = [];
  for (const selectedWorkflow of selectedWorkflows) {
    const table = WORKFLOW_TABLES[selectedWorkflow];
    const conditions = [];
    const values = [];
    if (repoList !== undefined) {
      conditions.push(`lower(p.repo) IN (${repoList.map(() => "?").join(", ")})`);
      values.push(...repoList);
    }
    if (options.active === true) {
      conditions.push(`r.status IN (${ACTIVE_STATUSES.map(() => "?").join(", ")})`);
      values.push(...ACTIVE_STATUSES);
    }
    if (recentOnly) conditions.push("r.status = 'complete'");
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const rows = database
      .prepare(
        `SELECT r.run_id AS runId, r.status, r.rank, r.rank_reason AS rankReason,
                r.fingerprint, r.description, r.created_at AS createdAt, r.updated_at AS updatedAt,
                r.completed_at AS completedAt, p.url, p.title, p.author, p.repo, p.number,
                p.pr_state AS prState, p.pr_created_at AS prCreatedAt,
                s.head_sha AS headSha, s.review_decision AS reviewDecision, s.ci_state AS ciState,
                s.mergeable AS mergeable, s.is_draft AS isDraft, s.unresolved_threads AS unresolvedThreads,
                s.checked_at AS checkedAt
         FROM ${table} r
         JOIN pull_requests p ON p.pr_id = r.pr_id
         LEFT JOIN pr_snapshots s ON s.pr_id = p.pr_id
         ${where}
         ${limitClause}`,
      )
      .all(...values);
    if (hasBoundedFilter && rows.length > MAX_LIST_RESULTS) throw new RangeError("Filtered repository list exceeds 500 rows");
    items.push(...rows.map((row) => ({ workflow: selectedWorkflow, ...row, snapshot: projectSnapshot(row) })));
  }
  let filteredItems = items;
  if (options.incomplete === true) filteredItems = filteredItems.filter((item) => !TERMINAL_STATUSES.includes(item.status));
  if (recentComplete !== undefined) {
    const complete = filteredItems
      .filter((item) => item.status === "complete")
      .sort((left, right) => compareText(right.updatedAt, left.updatedAt))
      .slice(0, recentComplete);
    filteredItems = [...filteredItems.filter((item) => item.status !== "complete"), ...complete];
  }
  filteredItems.sort(compareRuns);
  return { schemaVersion: SCHEMA_VERSION, items: filteredItems.map(projectOutput) };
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

/** Starts one activity session or attaches to an active session with the same workflow and exact target set.
 * @param {DatabaseSync} database Open ledger connection.
 * @param {{workflow: string, targetUrls: string[], deadlineAt?: string, budgetHours?: number, startedAt?: string, passNumber?: number, dryRun?: boolean, status?: string, reason?: string, nextPollAt?: string|null}} input Fixed scope and watch metadata.
 * @param {Date|string} [now] Timestamp for deterministic persistence.
 * @returns {{attached: boolean, item: object}} Session record and whether an exact active session already owned the scope.
 * @throws {TypeError|RangeError|Error} If the session metadata or target scope is invalid.
 * @sideEffects Writes or attaches to local workflow-session state.
 */
export function startActivitySession(database, input, now = new Date()) {
  const normalized = normalizeActivityInput(input, now);
  const timestamp = normalizeTimestamp(now);
  return runTransaction(database, () => {
    const expired = database
      .prepare(
        `SELECT session_id AS sessionId FROM workflow_sessions
         WHERE workflow = ? AND scope_fingerprint = ? AND status IN (${ACTIVE_ACTIVITY_STATUSES.map(() => "?").join(", ")})
           AND deadline_at <= ?`,
      )
      .all(normalized.workflow, normalized.scopeFingerprint, ...ACTIVE_ACTIVITY_STATUSES, timestamp);
    for (const { sessionId } of expired) {
      database
        .prepare("UPDATE workflow_sessions SET status = 'paused', reason = ?, updated_at = ?, completed_at = ? WHERE session_id = ?")
        .run("Deadline elapsed before the session recorded a terminal state.", timestamp, timestamp, sessionId);
    }

    const active = database
      .prepare(
        `SELECT session_id AS sessionId FROM workflow_sessions
         WHERE workflow = ? AND scope_fingerprint = ? AND status IN (${ACTIVE_ACTIVITY_STATUSES.map(() => "?").join(", ")})
         ORDER BY started_at ASC, session_id ASC LIMIT 1`,
      )
      .get(normalized.workflow, normalized.scopeFingerprint, ...ACTIVE_ACTIVITY_STATUSES);
    if (active) return { attached: true, item: getActivitySession(database, active.sessionId) };

    const sessionId = randomUUID();
    database
      .prepare(
        `INSERT INTO workflow_sessions (
           session_id, workflow, status, pass_number, dry_run, scope_fingerprint, reason,
           started_at, updated_at, next_poll_at, deadline_at, completed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(
        sessionId,
        normalized.workflow,
        normalized.status,
        normalized.passNumber,
        normalized.dryRun ? 1 : 0,
        normalized.scopeFingerprint,
        normalized.reason,
        timestamp,
        timestamp,
        normalized.nextPollAt,
        normalized.deadlineAt,
      );
    const insertTarget = database.prepare(
      "INSERT INTO workflow_session_targets (session_id, url, repo, number, rank) VALUES (?, ?, ?, ?, ?)",
    );
    for (const target of normalized.targets) {
      insertTarget.run(sessionId, target.url, target.repo, target.number, target.rank);
    }
    return { attached: false, item: getActivitySession(database, sessionId) };
  });
}

/** Updates one nonterminal session and refreshes its heartbeat timestamp.
 * @param {DatabaseSync} database Open ledger connection.
 * @param {{sessionId: string, status?: string, passNumber?: number, reason?: string, nextPollAt?: string|null}} input Session id and changed activity metadata.
 * @param {Date|string} [now] Timestamp for deterministic persistence.
 * @returns {object} The updated session and its fixed targets.
 * @throws {TypeError|RangeError|Error} If the session is missing, terminal, or the update is invalid.
 * @sideEffects Writes one activity-session heartbeat and any supplied metadata.
 */
export function updateActivitySession(database, input, now = new Date()) {
  const sessionId = requireString(input.sessionId, "--session-id", 128);
  const status = input.status === undefined ? undefined : validateActivityStatus(input.status);
  const passNumber = input.passNumber === undefined ? undefined : parseActivityPass(input.passNumber);
  const reason = input.reason === undefined ? undefined : normalizeActivityReason(input.reason);
  const nextPollAt = input.nextPollAt === undefined ? undefined : normalizeOptionalTimestamp(input.nextPollAt, "--next-poll-at");
  const timestamp = normalizeTimestamp(now);

  return runTransaction(database, () => {
    const current = database.prepare("SELECT status FROM workflow_sessions WHERE session_id = ?").get(sessionId);
    if (!current) throw new RangeError("--session-id does not match an activity session");
    if (TERMINAL_ACTIVITY_STATUSES.includes(current.status)) {
      if (status === current.status && passNumber === undefined && reason === undefined && nextPollAt === undefined) {
        return getActivitySession(database, sessionId);
      }
      throw new Error("A terminal activity session cannot change");
    }

    const updates = ["updated_at = ?"];
    const values = [timestamp];
    if (status !== undefined) {
      updates.push("status = ?", "completed_at = ?");
      values.push(status, TERMINAL_ACTIVITY_STATUSES.includes(status) ? timestamp : null);
    }
    if (passNumber !== undefined) {
      updates.push("pass_number = ?");
      values.push(passNumber);
    }
    if (reason !== undefined) {
      updates.push("reason = ?");
      values.push(reason);
    }
    if (nextPollAt !== undefined) {
      updates.push("next_poll_at = ?");
      values.push(nextPollAt);
    }
    values.push(sessionId);
    database.prepare(`UPDATE workflow_sessions SET ${updates.join(", ")} WHERE session_id = ?`).run(...values);
    return getActivitySession(database, sessionId);
  });
}

/** Reads one activity session and its ranked target set.
 * @param {DatabaseSync} database Open ledger connection.
 * @param {string} sessionId Stable workflow-session identifier.
 * @returns {object} Session metadata and target URLs.
 * @throws {TypeError|RangeError} If the identifier is invalid or absent.
 */
export function getActivitySession(database, sessionId) {
  const normalizedId = requireString(sessionId, "--session-id", 128);
  const row = database
    .prepare(
      `SELECT session_id AS sessionId, workflow, status, pass_number AS passNumber, dry_run AS dryRun,
              reason, started_at AS startedAt, updated_at AS updatedAt, next_poll_at AS nextPollAt,
              deadline_at AS deadlineAt, completed_at AS completedAt
       FROM workflow_sessions WHERE session_id = ?`,
    )
    .get(normalizedId);
  if (!row) throw new RangeError("Activity session was not found");
  const targets = database
    .prepare(
      `SELECT url, repo, number, rank FROM workflow_session_targets
       WHERE session_id = ? ORDER BY rank ASC, url ASC`,
    )
    .all(normalizedId);
  return { ...row, dryRun: row.dryRun === 1, targets };
}

/** Lists current activity sessions, optionally scoped by workflow and repository.
 * @param {DatabaseSync} database Open ledger connection.
 * @param {{workflow?: string, repo?: string|string[]}} [options] Active-session filters.
 * @returns {{schemaVersion: number, items: object[]}} Sessions ordered by latest heartbeat.
 * @throws {TypeError|RangeError} If a filter is invalid or the bounded result is exceeded.
 */
export function listActivitySessions(database, options = {}) {
  const workflow = options.workflow === undefined ? undefined : validateWorkflow(options.workflow);
  const repoList =
    options.repo === undefined ? undefined : [...new Set((Array.isArray(options.repo) ? options.repo : [options.repo]).map(validateRepo))];
  if (repoList && repoList.length > MAX_REPO_SEARCH_RESULTS) throw new RangeError("--repo accepts at most 100 repositories");
  const conditions = [`status IN (${ACTIVE_ACTIVITY_STATUSES.map(() => "?").join(", ")})`];
  const values = [...ACTIVE_ACTIVITY_STATUSES];
  if (workflow !== undefined) {
    conditions.push("workflow = ?");
    values.push(workflow);
  }
  if (repoList !== undefined) {
    conditions.push(
      `EXISTS (SELECT 1 FROM workflow_session_targets t WHERE t.session_id = workflow_sessions.session_id AND lower(t.repo) IN (${repoList.map(() => "?").join(", ")}))`,
    );
    values.push(...repoList);
  }
  const rows = database
    .prepare(
      `SELECT session_id AS sessionId FROM workflow_sessions
       WHERE ${conditions.join(" AND ")}
       ORDER BY updated_at DESC, session_id ASC LIMIT ${MAX_ACTIVITY_SESSIONS + 1}`,
    )
    .all(...values);
  if (rows.length > MAX_ACTIVITY_SESSIONS) throw new RangeError(`Activity session list exceeds ${MAX_ACTIVITY_SESSIONS} rows`);
  return { schemaVersion: SCHEMA_VERSION, items: rows.map(({ sessionId }) => getActivitySession(database, sessionId)) };
}

/** Cancels active activity sessions, then removes expired history without pruning checkout registrations.
 * @param {DatabaseSync} database Open ledger connection.
 * @param {{olderThanDays?: number|string}} [options] Retention age in whole days; defaults to 21.
 * @param {Date|string} [now] Current time for deterministic cutoff and cancellation timestamps.
 * @returns {{schemaVersion: number, olderThanDays: number, cutoff: string, cancelledSessions: number, removed: {pullRequests: number, reviewRuns: number, babysitRuns: number, notes: number, snapshots: number, workflowSessions: number, workflowSessionTargets: number}, repoFoldersPreserved: number}} Prune counts and retention boundary.
 * @throws {TypeError|RangeError|Error} If options, session state, or database operations are invalid.
 * @sideEffects Marks active sessions cancelled, deletes older PR history, and preserves every repo-folder registration.
 */
export function pruneLedger(database, options = {}, now = new Date()) {
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Prune options must be an object");
  }
  if (Object.keys(options).some((key) => key !== "olderThanDays")) {
    throw new TypeError("Prune accepts only olderThanDays");
  }
  const olderThanDays = options.olderThanDays === undefined ? DEFAULT_PRUNE_AGE_DAYS : parsePruneAgeDays(options.olderThanDays);
  const timestamp = normalizeTimestamp(now);
  const cutoff = new Date(Date.parse(timestamp) - olderThanDays * MILLISECONDS_PER_DAY).toISOString();
  const activeSessions = listActivitySessions(database).items;
  for (const { sessionId } of activeSessions) {
    updateActivitySession(database, { sessionId, status: "cancelled", nextPollAt: null }, timestamp);
  }

  return runTransaction(database, () => {
    const activeSession = database
      .prepare(`SELECT session_id FROM workflow_sessions WHERE status IN (${ACTIVE_ACTIVITY_STATUSES.map(() => "?").join(", ")}) LIMIT 1`)
      .get(...ACTIVE_ACTIVITY_STATUSES);
    if (activeSession) throw new Error("An active activity session appeared during pruning; no records were removed");

    const repoFoldersBefore = database.prepare("SELECT count(*) AS count FROM repo_folders").get().count;
    const workflowSessionTargets = database
      .prepare(
        `SELECT count(*) AS count FROM workflow_session_targets t
         JOIN workflow_sessions s ON s.session_id = t.session_id
         WHERE julianday(s.started_at) < julianday(?)`,
      )
      .get(cutoff).count;
    const reviewRuns = database.prepare("DELETE FROM review_runs WHERE julianday(updated_at) < julianday(?)").run(cutoff).changes;
    const babysitRuns = database.prepare("DELETE FROM babysit_runs WHERE julianday(updated_at) < julianday(?)").run(cutoff).changes;
    const notes = database.prepare("DELETE FROM pr_notes WHERE julianday(created_at) < julianday(?)").run(cutoff).changes;
    const snapshots = database.prepare("DELETE FROM pr_snapshots WHERE julianday(checked_at) < julianday(?)").run(cutoff).changes;
    const workflowSessions = database
      .prepare("DELETE FROM workflow_sessions WHERE julianday(started_at) < julianday(?)")
      .run(cutoff).changes;
    const pullRequests = database
      .prepare(
        `DELETE FROM pull_requests
         WHERE julianday(updated_at) < julianday(?)
           AND NOT EXISTS (SELECT 1 FROM review_runs r WHERE r.pr_id = pull_requests.pr_id)
           AND NOT EXISTS (SELECT 1 FROM babysit_runs b WHERE b.pr_id = pull_requests.pr_id)
           AND NOT EXISTS (SELECT 1 FROM pr_notes n WHERE n.pr_id = pull_requests.pr_id)
           AND NOT EXISTS (SELECT 1 FROM pr_snapshots s WHERE s.pr_id = pull_requests.pr_id)`,
      )
      .run(cutoff).changes;
    const repoFoldersPreserved = database.prepare("SELECT count(*) AS count FROM repo_folders").get().count;
    if (repoFoldersPreserved !== repoFoldersBefore) throw new Error("Pruning changed repo-folder registrations");

    return {
      schemaVersion: SCHEMA_VERSION,
      olderThanDays,
      cutoff,
      cancelledSessions: activeSessions.length,
      removed: { pullRequests, reviewRuns, babysitRuns, notes, snapshots, workflowSessions, workflowSessionTargets },
      repoFoldersPreserved,
    };
  });
}

/** Parses a whole-day PR-ledger retention age within the supported range.
 * @param {number|string} value Requested retention age.
 * @returns {number} Validated age in days.
 * @throws {RangeError} If the age is not an integer from 1 through 3650.
 */
function parsePruneAgeDays(value) {
  let days;
  if (typeof value === "number") days = value;
  else if (typeof value === "string" && /^[0-9]+$/.test(value)) days = Number(value);
  else days = Number.NaN;
  if (!Number.isSafeInteger(days) || days < MIN_PRUNE_AGE_DAYS || days > MAX_PRUNE_AGE_DAYS) {
    throw new RangeError(`--older-than-days must be an integer from ${MIN_PRUNE_AGE_DAYS} through ${MAX_PRUNE_AGE_DAYS}`);
  }
  return days;
}

/** Validates and normalizes a new workflow activity session.
 * @param {object} input Raw session start values.
 * @param {Date|string} now Session start time used for deadline validation.
 * @returns {object} Normalized activity session fields.
 * @throws {TypeError|RangeError} If workflow, targets, timing, or state is invalid.
 */
function normalizeActivityInput(input, now) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Activity input must be an object");
  const workflow = validateWorkflow(input.workflow);
  if (!Array.isArray(input.targetUrls) || input.targetUrls.length === 0) {
    throw new TypeError("--target-url requires at least one full GitHub PR URL");
  }
  if (input.targetUrls.length > MAX_ACTIVITY_TARGETS) {
    throw new RangeError(`Activity scope exceeds ${MAX_ACTIVITY_TARGETS} targets`);
  }
  const targets = [];
  const seenTargets = new Set();
  for (const value of input.targetUrls) {
    const parsed = parsePrUrl(value);
    const identity = `${parsed.repo.toLowerCase()}/${parsed.number}`;
    if (seenTargets.has(identity)) throw new TypeError("Activity target URLs must be unique");
    seenTargets.add(identity);
    targets.push({ url: parsed.url, repo: parsed.repo.toLowerCase(), number: parsed.number, rank: targets.length + 1 });
  }

  const status = validateActivityStatus(input.status ?? "running");
  if (!ACTIVE_ACTIVITY_STATUSES.includes(status)) throw new TypeError("New activity sessions must start in an active state");
  const passNumber = parseActivityPass(input.passNumber ?? 1);
  const dryRun = input.dryRun ?? false;
  if (typeof dryRun !== "boolean") throw new TypeError("--dry-run must be a boolean");
  const startedAt = input.startedAt === undefined ? normalizeTimestamp(now) : normalizeTimestamp(input.startedAt);
  const hasDeadline = input.deadlineAt !== undefined;
  const budgetHours = input.budgetHours === undefined ? undefined : parseActivityBudgetHours(input.budgetHours);
  if (hasDeadline === (budgetHours !== undefined)) {
    throw new TypeError("Provide exactly one of --deadline-at or --budget-hours");
  }
  const deadlineAt = hasDeadline
    ? normalizeTimestamp(input.deadlineAt)
    : new Date(Date.parse(startedAt) + budgetHours * 60 * 60 * 1000).toISOString();
  if (Date.parse(deadlineAt) <= Date.parse(startedAt)) throw new TypeError("--deadline-at must be later than session start");
  const nextPollAt = normalizeOptionalTimestamp(input.nextPollAt, "--next-poll-at") ?? null;
  const reason = normalizeActivityReason(input.reason ?? "");
  const targetIdentities = targets.map(({ repo, number }) => `${repo}/${number}`).sort(compareText);
  const scopeFingerprint = createHash("sha256")
    .update(`${workflow}\n${dryRun ? "dry-run" : "write"}\n${targetIdentities.join("\n")}`)
    .digest("hex");
  return { workflow, status, passNumber, dryRun, reason, startedAt, deadlineAt, nextPollAt, scopeFingerprint, targets };
}

/** Validates the bounded invocation-level pass counter. */
function parseActivityPass(value) {
  const passNumber = Number(value);
  if (!Number.isSafeInteger(passNumber) || passNumber < 1 || passNumber > 1000000) {
    throw new TypeError("--pass-number must be an integer from 1 to 1000000");
  }
  return passNumber;
}

/** Validates the bounded activity-session budget in hours. */
function parseActivityBudgetHours(value) {
  const hours = Number(value);
  if (!Number.isSafeInteger(hours) || hours < 1 || hours > 24) {
    throw new TypeError("--budget-hours must be an integer from 1 to 24");
  }
  return hours;
}

/** Validates an activity status from the closed ledger state set. */
function validateActivityStatus(value) {
  if (!ACTIVITY_STATUSES.includes(value)) throw new TypeError(`--status must be one of ${ACTIVITY_STATUSES.join(", ")}`);
  return value;
}

/** Normalizes an optional activity timestamp while preserving absence versus clearing. */
function normalizeOptionalTimestamp(value, option) {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  try {
    return normalizeTimestamp(value);
  } catch {
    throw new TypeError(`${option} must be a valid ISO-8601 timestamp`);
  }
}

/** Keeps the sidebar reason short and safe for one-line rendering. */
function normalizeActivityReason(value) {
  const reason = requireString(value, "--reason", MAX_ACTIVITY_REASON_LENGTH, true).trim();
  if (/[\u0000-\u001f\u007f]/.test(reason)) throw new TypeError("--reason cannot contain control characters");
  return reason;
}

/** Parses and executes one ledger command with stable JSON output.
 * @param {string[]} args CLI arguments after the executable name.
 * @param {{databasePath?: string, rootFolder?: string, now?: Date, readFingerprintGitHub?: Function}} [context] Optional path, clock, and GitHub reader for fixtures.
 * @returns {object} Command result, or the human-readable help text.
 * @throws {TypeError|RangeError|Error} If an option, workflow, ledger state, or schema operation is invalid.
 * @sideEffects Reads or writes SQLite, except for fingerprint, which only reads GitHub.
 */
export function runCli(args, context = {}) {
  if (args.length === 0 || args[0] === "--help" || args[0] === "-h") return { help: HELP_TEXT };
  const [command, ...remaining] = args;
  if (command === "fingerprint") {
    if (remaining.length === 1 && ["--help", "-h"].includes(remaining[0])) return { help: FINGERPRINT_HELP };
    if (remaining.length !== 1) throw new TypeError(FINGERPRINT_HELP);
    const match = /^(?:https?:\/\/)?(github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/[1-9][0-9]*\/?)$/i.exec(remaining[0]);
    if (!match || match[0] !== remaining[0] || /\/(?:\.|\.\.)(?:\/|$)/.test(match[1])) throw new TypeError(FINGERPRINT_HELP);
    return collectPrFingerprint(parsePrUrl(`https://${match[1]}`), context.readFingerprintGitHub);
  }
  if (
    ![
      "init",
      "list",
      "get",
      "start",
      "update",
      "set",
      "note",
      "register",
      "folders",
      "repos",
      "repo_search",
      "repo_list",
      "unregister",
      "snapshot",
      "activity",
      "prune",
      "downgrade",
    ].includes(command)
  ) {
    throw new TypeError(`Unknown command '${command}'. Use --help for usage.`);
  }
  if (command === "downgrade") return runDowngradeCommand(remaining, context);
  if (command === "activity" && (remaining[0] === "--help" || remaining[0] === "-h")) {
    return { help: ACTIVITY_HELP_TEXT };
  }
  if (command === "prune" && (remaining[0] === "--help" || remaining[0] === "-h")) {
    return { help: PRUNE_HELP_TEXT };
  }

  const commandArgs = [...remaining];
  let activityAction;
  if (command === "note" && commandArgs.shift() !== "add") {
    throw new TypeError("Usage: pr_ledger note add --workflow ...");
  }
  if (command === "activity") {
    activityAction = commandArgs.shift();
    if (!["start", "update", "get", "list"].includes(activityAction)) {
      throw new TypeError("Usage: pr_ledger activity {start|update|get|list} ...");
    }
  }
  const parsed = parseOptions(commandArgs);
  if (command === "prune" && Object.keys(parsed).some((key) => key !== "older-than-days")) {
    throw new TypeError("prune accepts only --older-than-days");
  }
  const databasePath = context.databasePath ?? resolveDatabasePath(context.rootFolder);
  const database = openLedger(databasePath);
  try {
    if (command === "init") return { schemaVersion: SCHEMA_VERSION, databasePath };
    if (command === "prune") return pruneLedger(database, { olderThanDays: parsed["older-than-days"] }, context.now);
    if (command === "register") return { schemaVersion: SCHEMA_VERSION, item: registerRepoFolder(database, parsed, context.now) };
    if (command === "folders") return listRepoFolders(database);
    if (command === "repos") return findRepoFolder(database, parsed);
    if (command === "repo_search") return searchRepoFolders(database, parsed);
    if (command === "repo_list") {
      const result = searchRepoFolders(database, parsed);
      return { schemaVersion: result.schemaVersion, items: result.items.map(({ path, repo }) => ({ path, repo })) };
    }
    if (command === "unregister") return { schemaVersion: SCHEMA_VERSION, item: unregisterRepoFolder(database, parsed) };
    if (command === "snapshot") return { schemaVersion: SCHEMA_VERSION, item: savePrSnapshot(database, parsed, context.now) };
    if (command === "list") return listRuns(database, parsed);
    if (command === "get") return getRuns(database, { ...parsed, prUrl: parsed["pr-url"] });
    if (command === "start") return { schemaVersion: SCHEMA_VERSION, item: startRun(database, toRunInput(parsed), context.now) };
    if (command === "update" || command === "set") {
      return { schemaVersion: SCHEMA_VERSION, item: updateRun(database, toUpdateInput(parsed), context.now) };
    }
    if (command === "note") return { schemaVersion: SCHEMA_VERSION, item: addNote(database, toNoteInput(parsed), context.now) };
    if (command === "activity") {
      if (activityAction === "start") {
        const result = startActivitySession(database, toActivityInput(parsed), context.now);
        return { schemaVersion: SCHEMA_VERSION, attached: result.attached, item: result.item };
      }
      if (activityAction === "update") {
        return { schemaVersion: SCHEMA_VERSION, item: updateActivitySession(database, toActivityUpdateInput(parsed), context.now) };
      }
      if (activityAction === "get") return { schemaVersion: SCHEMA_VERSION, item: getActivitySession(database, parsed["session-id"]) };
      return listActivitySessions(database, parsed);
    }
  } finally {
    database.close();
  }
}

/** Downgrades the ledger without auto-migrating it back to the current schema.
 * @param {string[]} args CLI arguments after the `downgrade` command.
 * @param {{databasePath?: string, rootFolder?: string}} [context] Optional test path.
 * @returns {{schemaVersion: number, fromVersion: number, toVersion: number, removedSessions: number}} Downgrade result.
 * @throws {TypeError|RangeError|Error} If the target, database, or active session state is invalid.
 * @sideEffects Drops workflow activity tables while preserving per-PR history.
 */
function runDowngradeCommand(args, context = {}) {
  const parsed = parseOptions(args);
  if (Object.keys(parsed).some((key) => key !== "to-version")) {
    throw new TypeError("downgrade accepts only --to-version");
  }
  const databasePath = context.databasePath ?? resolveDatabasePath(context.rootFolder);
  try {
    statSync(databasePath);
  } catch (error) {
    if (error?.code === "ENOENT") throw new RangeError("Ledger database does not exist");
    throw error;
  }
  const database = new DatabaseSync(databasePath);
  database.exec("PRAGMA foreign_keys = ON");
  database.exec(`PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS}`);
  try {
    return downgradeSchema(database, parsed["to-version"]);
  } finally {
    database.close();
  }
}

/** Parses long options, rejecting duplicates, missing values, and unknown names.
 * @param {string[]} args Long-form CLI options.
 * @returns {Record<string, string|boolean|string[]>} Parsed, duplicate-checked values.
 * @throws {TypeError} If an option is unknown, duplicated, missing a value, or malformed.
 */
export function parseOptions(args) {
  const values = {};
  const allowed = new Set([
    "active",
    "incomplete",
    "recent-complete",
    "author",
    "repo",
    "path",
    "head-sha",
    "review-decision",
    "ci-state",
    "mergeable",
    "draft",
    "dry-run",
    "unresolved-threads",
    "description",
    "fingerprint",
    "note",
    "note-id",
    "pr-created-at",
    "pr-state",
    "pr-url",
    "target-url",
    "deadline-at",
    "started-at",
    "budget-hours",
    "next-poll-at",
    "pass-number",
    "reason",
    "session-id",
    "to-version",
    "older-than-days",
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
    const repeatable = key === "repo" || key === "target-url";
    if (Object.hasOwn(values, key) && !repeatable) throw new TypeError(`Option '--${key}' was provided more than once`);
    if (["active", "incomplete", "draft", "dry-run"].includes(key)) {
      values[key] = true;
      continue;
    }
    const value = equals === -1 ? args[++index] : token.slice(equals + 1);
    if (value === undefined || (equals === -1 && value.startsWith("--"))) {
      throw new TypeError(`Option '--${key}' requires a value`);
    }
    if (repeatable && Object.hasOwn(values, key)) {
      const previous = values[key];
      values[key] = Array.isArray(previous) ? [...previous, value] : [previous, value];
    } else {
      values[key] = value;
    }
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
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/** Sorts null ranks after numeric ranks. */
function compareNullableNumber(left, right) {
  if (left === null || left === undefined) {
    if (right === null || right === undefined) return 0;
    return 1;
  }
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
              p.pr_state AS prState, p.pr_created_at AS prCreatedAt,
              s.head_sha AS headSha, s.review_decision AS reviewDecision, s.ci_state AS ciState,
              s.mergeable AS mergeable, s.is_draft AS isDraft, s.unresolved_threads AS unresolvedThreads,
              s.checked_at AS checkedAt
       FROM ${table} r JOIN pull_requests p ON p.pr_id = r.pr_id
       LEFT JOIN pr_snapshots s ON s.pr_id = p.pr_id WHERE r.run_id = ?`,
    )
    .get(runId);
  if (!row) throw new RangeError("Ledger run disappeared during the update");
  return projectOutput({ workflow, ...row, snapshot: projectSnapshot(row) });
}

/** Projects available snapshot columns without exposing internal SQLite naming. */
function projectSnapshot(row) {
  if (row.headSha == null) return null;
  return {
    headSha: row.headSha,
    reviewDecision: row.reviewDecision,
    ciState: row.ciState,
    mergeable: row.mergeable,
    isDraft: row.isDraft === 1,
    unresolvedThreads: row.unresolvedThreads,
    checkedAt: row.checkedAt,
  };
}

/** Parses a bounded non-negative result limit. */
function parseBoundedCount(value) {
  const count = Number(value);
  if (!Number.isSafeInteger(count) || count < 0 || count > 100) throw new TypeError("--recent-complete must be an integer from 0 to 100");
  return count;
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

/** Converts parsed activity-start options into a normalized session input. */
function toActivityInput(values) {
  const targetOption = values["target-url"];
  let targetUrls = [];
  if (Array.isArray(targetOption)) targetUrls = targetOption;
  else if (targetOption !== undefined) targetUrls = [targetOption];
  return {
    workflow: values.workflow,
    status: values.status,
    passNumber: values["pass-number"],
    dryRun: values["dry-run"] ?? false,
    targetUrls,
    startedAt: values["started-at"],
    deadlineAt: values["deadline-at"],
    budgetHours: values["budget-hours"],
    nextPollAt: values["next-poll-at"],
    reason: values.reason,
  };
}

/** Converts parsed activity-update options into a normalized session update. */
function toActivityUpdateInput(values) {
  return {
    sessionId: values["session-id"],
    status: values.status,
    passNumber: values["pass-number"],
    reason: values.reason,
    nextPollAt: values["next-poll-at"],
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

/** Human-readable activity-session command contract. */
const ACTIVITY_HELP_TEXT = [
  "pr_ledger activity start --workflow review|babysit --target-url URL ... [--started-at ISO] (--budget-hours N|--deadline-at ISO) [--pass-number N] [--dry-run] [--reason TEXT]",
  "pr_ledger activity update --session-id ID [--status running|waiting|parked|complete|paused|cancelled|failed] [--pass-number N] [--next-poll-at ISO] [--reason TEXT]",
  "pr_ledger activity get --session-id ID",
  "pr_ledger activity list [--workflow review|babysit] [--repo OWNER/REPO ...]",
].join("\n");

/** Human-readable PR-ledger pruning command contract. */
const PRUNE_HELP_TEXT = [
  "pr_ledger prune [--older-than-days N]",
  "Prunes rows older than N days; N defaults to 21 and must be from 1 through 3650.",
  "Cancels active activity sessions first. Preserves repo_folders and PR rows with remaining child history.",
].join("\n");

/** URL-only fingerprint command usage. */
const FINGERPRINT_HELP = "Usage: pr_ledger fingerprint <PR-URL> (github.com/OWNER/REPO/pull/NUMBER, with or without HTTP(S))";

/** Human-readable command contract. */
export const HELP_TEXT = [
  "pr_ledger list [--repo OWNER/REPO ...] [--workflow review|babysit] [--active] [--incomplete] [--recent-complete N]",
  "pr_ledger register --path GIT_ROOT --repo OWNER/REPO",
  "pr_ledger folders",
  "pr_ledger repos --path GIT_ROOT",
  "pr_ledger repo_search --path WORKSPACE_ROOT",
  "pr_ledger repo_list --path WORKSPACE_ROOT",
  "pr_ledger unregister --path GIT_ROOT",
  "pr_ledger snapshot --pr-url URL --head-sha SHA --review-decision APPROVED|CHANGES_REQUESTED|REVIEW_REQUIRED|UNKNOWN --ci-state PASSING|FAILING|PENDING|UNKNOWN --mergeable MERGEABLE|CONFLICTING|UNKNOWN --unresolved-threads N [--draft]",
  FINGERPRINT_HELP.replace("Usage: ", ""),
  "pr_ledger get --pr-url URL [--workflow review|babysit]",
  "pr_ledger start --workflow review|babysit --pr-url URL --title TEXT --author NAME --status STATE [--rank N] [--rank-reason TEXT] [--fingerprint VALUE]",
  "pr_ledger update --workflow review|babysit --run-id ID --status STATE [--rank N] [--rank-reason TEXT] [--fingerprint VALUE] [--description TEXT]",
  "pr_ledger note add --workflow review|babysit --pr-url URL --note TEXT [--run-id ID]",
  "pr_ledger activity {start|update|get|list} ...",
  "pr_ledger prune [--older-than-days N]",
  "pr_ledger downgrade --to-version 3",
  "pr_ledger init",
  "Read commands default to every repository and both workflows. Writes require an explicit workflow.",
  "Activity sessions group one fixed PR scope per review or babysit invocation.",
  "Pruning defaults to 21 days, accepts 1 through 3650 days, cancels active sessions first, and preserves repo_folders.",
  "Downgrade removes only activity-session metadata; back up the ledger first.",
].join("\n");

/** Executes the command-line interface without printing raw exception details. */
export function main(args = process.argv.slice(2)) {
  try {
    const result = runCli(args);
    if (result.help) process.stdout.write(`${result.help}\n`);
    else writeResult(result);
    if (result.comparisonIncomplete === true) process.exitCode = 3;
  } catch (error) {
    writeError(error);
    process.exitCode = error?.code === "SQLITE_BUSY" || error?.code === "SQLITE_LOCKED" ? 75 : 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();

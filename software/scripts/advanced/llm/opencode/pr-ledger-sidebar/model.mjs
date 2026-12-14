// Sy-managed PR ledger sidebar model.
import { realpathSync } from "fs";

const SCHEMA_VERSION = 1;
const WORKFLOWS = new Set(["review", "babysit"]);
const ACTIVE_STATUSES = new Set(["reviewing", "babysitting", "repairing", "waiting_ci", "needs_user", "paused"]);

/** Validates CLI JSON and returns active PR rows for exactly one canonical PWD scope. */
export function parseLedgerList(raw, scopePath) {
  let expectedScope;
  try {
    expectedScope = realpathSync(scopePath);
  } catch {
    throw new TypeError("OpenCode location must resolve to an existing folder");
  }
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new TypeError("Ledger response must contain valid JSON");
  }
  if (!payload || payload.schemaVersion !== SCHEMA_VERSION || !Array.isArray(payload.items)) {
    throw new TypeError("Ledger response must use schemaVersion 1 and contain items");
  }
  return payload.items
    .filter((row) => row.scope === expectedScope && WORKFLOWS.has(row.workflow) && ACTIVE_STATUSES.has(row.status))
    .map(validateRow)
    .sort(compareRows);
}

/** Validates the fields the sidebar renders and rejects unsafe external URLs. */
function validateRow(row) {
  if (!row || typeof row !== "object" || Array.isArray(row)) throw new TypeError("Ledger row must be an object");
  for (const field of ["title", "author", "repo", "status", "workflow", "url", "updatedAt"]) {
    if (typeof row[field] !== "string") throw new TypeError("Ledger row has an invalid " + field);
  }
  let url;
  try {
    url = new URL(row.url);
  } catch {
    throw new TypeError("Ledger row URL is invalid");
  }
  if (url.protocol !== "https:" || url.hostname !== "github.com" || url.username || url.password || url.search || url.hash) {
    throw new TypeError("Ledger row URL is not an allowed GitHub link");
  }
  if (row.url.length > 512 || !Number.isSafeInteger(row.number) || row.number < 1) {
    throw new TypeError("Ledger row identity exceeds display limits");
  }
  const prPath = url.pathname.match(/^\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]*)$/);
  if (!prPath || prPath[1] !== row.repo || Number(prPath[2]) !== row.number) {
    throw new TypeError("Ledger row URL is not an allowed GitHub PR link");
  }
  return {
    url: row.url,
    title: row.title,
    author: row.author,
    repo: row.repo,
    number: row.number,
    workflow: row.workflow,
    status: row.status,
    rank: Number.isSafeInteger(row.rank) ? row.rank : null,
    rankReason: typeof row.rankReason === "string" ? row.rankReason : "",
    updatedAt: row.updatedAt,
  };
}

/** Sorts rows by rank, workflow, and stable PR identity. */
function compareRows(left, right) {
  return (
    compareRank(left.rank, right.rank) ||
    compareText(left.workflow, right.workflow) ||
    compareText(left.repo, right.repo) ||
    left.number - right.number ||
    compareText(left.url, right.url)
  );
}

/** Places unranked PRs after ranked PRs. */
function compareRank(left, right) {
  if (left === null) return right === null ? 0 : 1;
  if (right === null) return -1;
  return left - right;
}

/** Compares strings by code-unit order for locale-independent output. */
function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

// Sy-managed PR ledger sidebar model.

import path from "path";

const SCHEMA_VERSION = 3;
const WORKFLOWS = new Set(["review", "babysit"]);
const ACTIVE_STATUSES = new Set(["reviewing", "babysitting", "repairing", "waiting_ci", "needs_user", "paused"]);
/** Full repository identities included in the TDE-wide sidebar scope. */
const TDE_REPOSITORIES = Object.freeze([
  "linkedin-context/tde-tool",
  "linkedin-multiproduct/tde-tool-docs",
  "linkedin-multiproduct/tde-tool-ui",
  "linkedin-multiproduct/tde-tool-backend",
  "linkedin-multiproduct/tde-agent",
  "linkedin-multiproduct/tde-grpc-proto-api",
]);

/** Parses a supported GitHub origin URL into a normalized owner/repository identity. */
export function parseGithubRepoRemote(remote) {
  if (typeof remote !== "string") return undefined;
  const match =
    /^(?:https:\/\/github\.com\/|ssh:\/\/[^@/]+@github\.com[/:]|(?:[^@/]+@)?github\.com:)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/i.exec(
      remote.trim(),
    );
  return match ? match[1].toLowerCase() : undefined;
}

/** Validates CLI JSON and returns active PR rows for one GitHub repository. */
export function parseLedgerList(raw, repo, options = {}) {
  const requestedRepos = Array.isArray(repo) ? repo : [repo];
  if (
    requestedRepos.length === 0 ||
    requestedRepos.some((item) => typeof item !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(item))
  ) {
    throw new TypeError("OpenCode repositories must use OWNER/REPO identities");
  }
  const expectedRepos = new Set(requestedRepos.map((item) => item.toLowerCase()));
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new TypeError("Ledger response must contain valid JSON");
  }
  if (!payload || ![2, SCHEMA_VERSION].includes(payload.schemaVersion) || !Array.isArray(payload.items)) {
    throw new TypeError("Ledger response must use schemaVersion 2 or 3 and contain items");
  }
  return payload.items
    .filter(
      (row) =>
        expectedRepos.has(row.repo?.toLowerCase()) &&
        WORKFLOWS.has(row.workflow) &&
        (options.includeInactive === true || ACTIVE_STATUSES.has(row.status)),
    )
    .map(validateRow)
    .sort(compareRows);
}

/** Parses path-to-repository registrations returned by the local ledger CLI. */
export function parseRepoFolders(raw) {
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new TypeError("Repository registry response must contain valid JSON");
  }
  if (!payload || payload.schemaVersion !== 3 || !Array.isArray(payload.items)) {
    throw new TypeError("Repository registry response must use schemaVersion 3 and contain items");
  }
  return payload.items.map((item) => {
    if (
      !item ||
      typeof item.path !== "string" ||
      (!item.path.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(item.path)) ||
      typeof item.repo !== "string" ||
      !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(item.repo)
    ) {
      throw new TypeError("Repository registry row has invalid path or repository identity");
    }
    return { path: item.path, repo: item.repo.toLowerCase() };
  });
}

/** Parses bounded worktree inventory into GitHub repositories located under a workspace.
 * @param {string} raw JSON from `worktree_list --raw`.
 * @param {string} workspacePath Absolute workspace folder.
 * @returns {Array<{path: string, repo: string}>} Unique repository paths found inside the workspace.
 * @throws {TypeError} If the inventory or workspace path is invalid.
 */
export function parseWorktreeRepos(raw, workspacePath) {
  if (typeof workspacePath !== "string" || !path.isAbsolute(workspacePath)) {
    throw new TypeError("Workspace path must be absolute");
  }
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new TypeError("Worktree inventory must contain valid JSON");
  }
  if (!Array.isArray(payload)) throw new TypeError("Worktree inventory must be an array");

  const workspace = path.resolve(workspacePath);
  const found = new Map();
  for (const row of payload) {
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new TypeError("Worktree inventory row must be an object");
    if (typeof row.worktree_path !== "string" || !path.isAbsolute(row.worktree_path)) {
      throw new TypeError("Worktree inventory row has an invalid worktree_path");
    }
    if (typeof row.org !== "string" || typeof row.repo !== "string") continue;
    if (!/^[A-Za-z0-9_.-]+$/.test(row.org) || !/^[A-Za-z0-9_.-]+$/.test(row.repo)) continue;

    const folder = path.resolve(row.worktree_path);
    const relative = path.relative(workspace, folder);
    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) continue;
    const repo = `${row.org}/${row.repo}`.toLowerCase();
    found.set(`${repo}\0${folder}`, { path: folder, repo });
  }
  return [...found.values()].sort((left, right) => left.repo.localeCompare(right.repo) || left.path.localeCompare(right.path));
}

/** Returns all six TDE repositories for a TDE checkout, or only the supplied repository. */
export function getLedgerRepos(repo) {
  if (typeof repo !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    throw new TypeError("OpenCode repository must use OWNER/REPO");
  }
  const normalizedRepo = repo.toLowerCase();
  return TDE_REPOSITORIES.includes(normalizedRepo) ? [...TDE_REPOSITORIES] : [normalizedRepo];
}

/** Validates and merges repo-scoped CLI responses while preserving full repository identities. */
export function parseLedgerLists(responses, options = {}) {
  if (!Array.isArray(responses)) throw new TypeError("Ledger responses must be an array");
  return responses
    .flatMap((response) => {
      if (
        !response ||
        typeof response !== "object" ||
        Array.isArray(response) ||
        (typeof response.repo !== "string" && !Array.isArray(response.repo)) ||
        typeof response.raw !== "string"
      ) {
        throw new TypeError("Ledger response must contain repo and raw JSON");
      }
      return parseLedgerList(response.raw, response.repo, options);
    })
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
  if (!prPath || prPath[1].toLowerCase() !== row.repo.toLowerCase() || Number(prPath[2]) !== row.number) {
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
    prState: typeof row.prState === "string" ? row.prState : "UNKNOWN",
    rank: Number.isSafeInteger(row.rank) ? row.rank : null,
    rankReason: typeof row.rankReason === "string" ? row.rankReason : "",
    updatedAt: row.updatedAt,
    snapshot: validateSnapshot(row.snapshot),
  };
}

/** Validates and projects one stored current-head snapshot. */
function validateSnapshot(snapshot) {
  if (snapshot == null) return null;
  if (
    typeof snapshot !== "object" ||
    Array.isArray(snapshot) ||
    typeof snapshot.headSha !== "string" ||
    !/^[a-f0-9]{7,64}$/i.test(snapshot.headSha) ||
    !["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED", "UNKNOWN"].includes(snapshot.reviewDecision) ||
    !["PASSING", "FAILING", "PENDING", "UNKNOWN"].includes(snapshot.ciState) ||
    !["MERGEABLE", "CONFLICTING", "UNKNOWN"].includes(snapshot.mergeable) ||
    typeof snapshot.isDraft !== "boolean" ||
    !Number.isSafeInteger(snapshot.unresolvedThreads) ||
    snapshot.unresolvedThreads < 0 ||
    typeof snapshot.checkedAt !== "string"
  )
    throw new TypeError("Ledger snapshot has invalid fields");
  return {
    headSha: snapshot.headSha,
    reviewDecision: snapshot.reviewDecision,
    ciState: snapshot.ciState,
    mergeable: snapshot.mergeable,
    isDraft: snapshot.isDraft,
    unresolvedThreads: snapshot.unresolvedThreads,
    checkedAt: snapshot.checkedAt,
  };
}

/** Selects review and babysit rows by the current user's role and lifecycle. */
export function selectSidebarRows(rows, login) {
  const normalizedLogin = typeof login === "string" ? login.toLowerCase() : "";
  const byRecent = (left, right) => compareText(right.updatedAt, left.updatedAt) || compareRows(left, right);
  const reviews = normalizedLogin ? rows.filter((row) => row.workflow === "review" && row.author.toLowerCase() !== normalizedLogin) : [];
  const reviewRows = [
    ...reviews.filter((row) => row.status !== "complete").sort(byRecent),
    ...reviews
      .filter((row) => row.status === "complete")
      .sort(byRecent)
      .slice(0, 5),
  ];
  const babysitRows = normalizedLogin
    ? rows
        .filter(
          (row) =>
            row.workflow === "babysit" &&
            row.author.toLowerCase() === normalizedLogin &&
            !["complete", "failed", "cancelled"].includes(row.status) &&
            row.prState !== "MERGED",
        )
        .sort(byRecent)
    : [];
  return [...reviewRows, ...babysitRows];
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
  if (left === null) {
    if (right === null) return 0;
    return 1;
  }
  if (right === null) return -1;
  return left - right;
}

/** Compares strings by code-unit order for locale-independent output. */
function compareText(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

// Sy-managed PR ledger sidebar model.

import path from "path";

/** Loads shared CommonJS status labels through OpenCode's async module loader. */
const sharedStatusModule = await import("./status.cjs");
const sharedStatus = sharedStatusModule.default ?? sharedStatusModule;

/** Schema version emitted by the local repository registry and activity ledger. */
const REPO_REGISTRY_SCHEMA_VERSION = 4;

/** Parses a supported GitHub origin URL into a normalized owner/repository identity. */
export function parseGithubRepoRemote(remote) {
  if (typeof remote !== "string") return undefined;
  const match =
    /^(?:https:\/\/github\.com\/|ssh:\/\/[^@/]+@github\.com[/:]|(?:[^@/]+@)?github\.com:)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/i.exec(
      remote.trim(),
    );
  return match ? match[1].toLowerCase() : undefined;
}

/** Splits shared `list_prs` human output into blank-line-delimited pull requests.
 * @param {string} output Human-readable output from `list_prs`.
 * @returns {string[]} Original CLI-rendered entries without surrounding whitespace.
 */
export function splitPrListing(output) {
  if (typeof output !== "string") throw new TypeError("PR listing output must be a string");
  const trimmedOutput = output.trim();
  return trimmedOutput.length === 0 ? [] : trimmedOutput.split(/\r?\n\s*\r?\n/);
}

/** Parses structured `list_prs --json` rows into safe sidebar display data.
 * @param {string} raw JSON array from `list_prs`.
 * @returns {Array<{title: string, titleDisplay: string, branch: string, branchDisplay: string, url: string, linkLabel: string, linkDisplay: string, reasonIcon: string, tags: Array<{label: string, tone: string|undefined}>}>} Validated display rows.
 * @throws {TypeError} If JSON, row fields, or the GitHub pull-request URL is invalid.
 */
export function parsePrListingRows(raw) {
  let rows;
  try {
    rows = JSON.parse(raw);
  } catch {
    throw new TypeError("PR listing must contain valid JSON");
  }
  if (!Array.isArray(rows)) throw new TypeError("PR listing must be a JSON array");

  return rows.map((row) => {
    if (
      !row ||
      typeof row !== "object" ||
      Array.isArray(row) ||
      typeof row.url !== "string" ||
      typeof row.repo !== "string" ||
      !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(row.repo) ||
      !Number.isSafeInteger(row.number) ||
      row.number < 1 ||
      typeof row.title !== "string" ||
      typeof row.headRefName !== "string" ||
      typeof row.reasonIcon !== "string" ||
      !Object.values(sharedStatus.REASON_ICONS).includes(row.reasonIcon) ||
      typeof row.reasonTag !== "string" ||
      (row.reasonTag !== "" && !/^\[[A-Za-z0-9_-]+\]$/.test(row.reasonTag)) ||
      typeof row.failedCheck !== "string" ||
      !Number.isSafeInteger(row.runningChecks) ||
      row.runningChecks < 0 ||
      typeof row.ci !== "string" ||
      typeof row.review !== "string" ||
      !Number.isSafeInteger(row.openThreads) ||
      row.openThreads < 0 ||
      typeof row.autoMerge !== "boolean"
    ) {
      throw new TypeError("PR listing row has invalid fields");
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(row.url);
    } catch {
      throw new TypeError("PR listing row has an invalid GitHub pull request URL");
    }
    const pullPath = /^\/([^/]+)\/([^/]+)\/pull\/([1-9][0-9]*)\/?$/.exec(parsedUrl.pathname);
    if (
      parsedUrl.protocol !== "https:" ||
      parsedUrl.hostname !== "github.com" ||
      parsedUrl.username !== "" ||
      parsedUrl.password !== "" ||
      parsedUrl.search !== "" ||
      parsedUrl.hash !== "" ||
      !pullPath ||
      `${pullPath[1]}/${pullPath[2]}`.toLowerCase() !== row.repo.toLowerCase() ||
      Number(pullPath[3]) !== row.number
    ) {
      throw new TypeError("PR listing row has an invalid GitHub pull request URL");
    }

    const ciTags = [];
    if (row.runningChecks > 0) ciTags.push("[ci_wip]");
    else if (row.ci === "CI PASSED") ciTags.push("[ci_success]");
    const tagValues = [
      ...(row.openThreads > 0 ? [`[${row.openThreads}]`] : []),
      ...(row.reasonTag ? [row.reasonTag] : []),
      ...(row.failedCheck ? ["[ci_failed]"] : []),
      ...ciTags,
      ...(row.review === "APPROVED" ? ["[pr_approved]"] : []),
      ...(row.review === "CHANGES REQUESTED" ? ["[pr_blocked]"] : []),
      ...(row.autoMerge ? ["[automerged]"] : []),
    ];

    const tags = tagValues.map((tag) => ({
      label: tag.slice(1, -1).toUpperCase(),
      tone: sharedStatus.getStatusTagTone(tag),
    }));
    const displayLines = sharedStatus
      .renderTemplate(sharedStatus.PR_ENTRY_TEMPLATE, {
        title: `${row.reasonIcon} ${row.title}`,
        branch: row.headRefName,
        link: `${pullPath[1]}/${pullPath[2]}#${pullPath[3]}`,
        tags: tags.map((tag, index) => `${tag.label}${index < tags.length - 1 ? "·" : ""}`).join(" "),
      })
      .split("\n");

    return {
      title: row.title,
      titleDisplay: displayLines[0],
      branch: row.headRefName,
      branchDisplay: displayLines[1],
      url: parsedUrl.href,
      linkLabel: `${pullPath[1]}/${pullPath[2]}#${pullPath[3]}`,
      linkDisplay: displayLines[2],
      reasonIcon: row.reasonIcon,
      tags,
    };
  });
}

/** Splits leading PR status tags from ordinary title text for semantic rendering.
 * @param {string} title CLI-rendered PR title line.
 * @returns {Array<{type: "text", value: string}|{type: "tag", value: string, displayValue: string, tone: string}>} Ordered title fragments.
 */
export function parsePrTitleTokens(title) {
  if (typeof title !== "string") throw new TypeError("PR title must be a string");
  const icon = Object.values(sharedStatus.REASON_ICONS).find((candidate) => title.startsWith(candidate));
  const tokens = icon ? [{ type: "text", value: icon }] : [];
  let cursor = icon ? icon.length : 0;
  while (cursor < title.length) {
    const whitespace = /^\s+/.exec(title.slice(cursor));
    if (!whitespace) break;
    const tagStart = cursor + whitespace[0].length;
    const match = /^\[[A-Za-z0-9_-]+\]/.exec(title.slice(tagStart));
    if (!match) break;
    const tone = sharedStatus.getStatusTagTone(match[0]);
    if (!tone) break;
    tokens.push({ type: "text", value: whitespace[0] });
    tokens.push({ type: "tag", value: match[0], displayValue: `${match[0].toUpperCase()}\u00b7`, tone });
    cursor = tagStart + match[0].length;
  }
  if (cursor < title.length) tokens.push({ type: "text", value: title.slice(cursor) });
  return tokens;
}

/** Builds the GitHub pull-request list URL for one repository identity.
 * @param {string} repo GitHub OWNER/REPO identity.
 * @returns {string} URL for the repository's open pull requests.
 * @throws {TypeError} If `repo` is not a valid GitHub OWNER/REPO identity.
 */
export function getRepositoryPullsUrl(repo) {
  if (typeof repo !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    throw new TypeError("Repository must use OWNER/REPO identity");
  }
  return `https://github.com/${repo}/pulls`;
}

/** Replaces an absolute home prefix with `~` for compact sidebar display.
 * @param {string} folder Absolute path to format.
 * @param {string} home Absolute user home folder.
 * @returns {string} Tilde-prefixed path when `folder` is under `home`; otherwise the input path.
 */
export function formatHomePath(folder, home) {
  if (typeof folder !== "string" || typeof home !== "string" || !path.isAbsolute(folder) || !path.isAbsolute(home)) return folder;
  const relative = path.relative(home, folder);
  if (relative === "") return "~";
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return folder;
  return "~/" + relative.split(path.sep).join("/");
}

/** Parses path-to-repository registrations returned by the local ledger CLI. */
export function parseRepoFolders(raw) {
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new TypeError("Repository registry response must contain valid JSON");
  }
  if (!payload || payload.schemaVersion !== REPO_REGISTRY_SCHEMA_VERSION || !Array.isArray(payload.items)) {
    throw new TypeError("Repository registry response must use schemaVersion 4 and contain items");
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

/** Parses bounded workflow activity sessions returned by `pr_ledger activity list`.
 * @param {string} raw JSON from the local activity ledger.
 * @returns {Array<object>} Validated sessions and ranked PR target rows.
 * @throws {TypeError} If the payload, session metadata, or target URL is invalid.
 */
export function parseActivitySessions(raw) {
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new TypeError("Activity session response must contain valid JSON");
  }
  if (!payload || payload.schemaVersion !== 4 || !Array.isArray(payload.items)) {
    throw new TypeError("Activity session response must use schemaVersion 4 and contain items");
  }
  return payload.items.map((session) => {
    if (
      !session ||
      typeof session !== "object" ||
      Array.isArray(session) ||
      typeof session.sessionId !== "string" ||
      session.sessionId.length === 0 ||
      !["review", "babysit"].includes(session.workflow) ||
      !["running", "waiting", "parked", "complete", "paused", "cancelled", "failed"].includes(session.status) ||
      !Number.isSafeInteger(session.passNumber) ||
      session.passNumber < 1 ||
      session.passNumber > 1000000 ||
      typeof session.dryRun !== "boolean" ||
      typeof session.reason !== "string" ||
      session.reason.length > 500 ||
      /[\u0000-\u001f\u007f]/.test(session.reason) ||
      !isValidTimestamp(session.startedAt) ||
      !isValidTimestamp(session.updatedAt) ||
      !isValidTimestamp(session.deadlineAt) ||
      (session.nextPollAt !== null && !isValidTimestamp(session.nextPollAt)) ||
      (session.completedAt !== null && !isValidTimestamp(session.completedAt)) ||
      !Array.isArray(session.targets) ||
      session.targets.length === 0 ||
      session.targets.length > 500
    ) {
      throw new TypeError("Activity session row is invalid");
    }
    const ranks = new Set();
    const urls = new Set();
    const targets = session.targets.map((target) => {
      const match =
        typeof target?.url === "string" &&
        /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]*)$/.exec(target.url);
      if (
        !match ||
        typeof target.repo !== "string" ||
        !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(target.repo) ||
        `${match[1]}/${match[2]}`.toLowerCase() !== target.repo.toLowerCase() ||
        !Number.isSafeInteger(target.number) ||
        Number(match[3]) !== target.number ||
        !Number.isSafeInteger(target.rank) ||
        target.rank < 1 ||
        ranks.has(target.rank) ||
        urls.has(target.url)
      ) {
        throw new TypeError("Activity session target is invalid");
      }
      ranks.add(target.rank);
      urls.add(target.url);
      return { url: target.url, repo: target.repo.toLowerCase(), number: target.number, rank: target.rank };
    });
    return {
      sessionId: session.sessionId,
      workflow: session.workflow,
      status: session.status,
      passNumber: session.passNumber,
      dryRun: session.dryRun,
      reason: session.reason,
      startedAt: session.startedAt,
      updatedAt: session.updatedAt,
      nextPollAt: session.nextPollAt,
      deadlineAt: session.deadlineAt,
      completedAt: session.completedAt,
      targets,
    };
  });
}

/** Checks whether one string is a parseable timestamp. */
function isValidTimestamp(value) {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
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

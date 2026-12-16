// Sy-managed PR ledger sidebar model.

import path from "path";

/** Loads shared CommonJS status labels through OpenCode's async module loader. */
const sharedStatusModule = await import("./status.cjs");
const sharedStatus = sharedStatusModule.default ?? sharedStatusModule;

/** Schema version emitted by the local repository registry. */
const REPO_REGISTRY_SCHEMA_VERSION = 3;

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

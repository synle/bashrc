/** @jsxImportSource @opentui/solid */
// @ts-nocheck
// Sy-managed PR ledger sidebar.

import { execFile } from "child_process";
import { For, createSignal } from "solid-js";
import { Plugin } from "@opencode/plugin/tui";
import { getLedgerRepos, parseGithubRepoRemote, parseLedgerLists } from "./model.mjs";

const REFRESH_INTERVAL_MS = 15000;
const LEDGER_TIMEOUT_MS = 8000;
const LEDGER_MAX_OUTPUT_BYTES = 524288;
const MAX_ROWS = 8;

function _getCleanPrTitle(rawTitle = "", repoName = "") {
  let title = String(rawTitle ?? "");

  if (repoName) {
    const escapedRepo = String(repoName).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    title = title.replace(new RegExp(escapedRepo, "gi"), "");
  }

  let seenWip = false;
  return title
    .replace(/DO NOT MERGE/gi, "wip")
    .replace(/\bwip\b/gi, () => (seenWip ? "" : ((seenWip = true), "wip")))
    .replace(/\[\s*\]/g, "")
    .replace(/["']+/g, "")
    .replace(/[-–—]+/g, "-")
    .replace(/\s*-\s*/g, " - ")
    .replace(/^(?:\s*-\s*)+|(?:\s*-\s*)+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Registers a collapsed-by-default PR accordion and refreshes it without blocking rendering. */
export default Plugin.define({
  id: "sy-pr-ledger-sidebar",
  setup(context) {
    const [rows, setRows] = createSignal([]);
    const [message, setMessage] = createSignal("Loading PR ledger");
    const [reviewExpanded, setReviewExpanded] = createSignal(false);
    const [babysitExpanded, setBabysitExpanded] = createSignal(false);
    const [currentUser, setCurrentUser] = createSignal("");
    let disposed = false;

    void readCurrentGithubLogin().then((login) => {
      if (!disposed) setCurrentUser(login);
    });

    async function refresh() {
      const location = context.location ?? context.data.location.default();
      const directory = location?.directory;
      if (!directory) {
        setRows([]);
        setMessage("Open a GitHub repository to view its PR ledger");
        return;
      }
      try {
        const repo = await readCurrentGithubRepo(directory);
        if (disposed) return;
        if (!repo) {
          setRows([]);
          setMessage("Open a GitHub repository to view its PR ledger");
          return;
        }
        const repos = getLedgerRepos(repo);
        const responses = await Promise.all(
          repos.map(async (ledgerRepo) => ({
            repo: ledgerRepo,
            raw: await readLedger(context.options, directory, ledgerRepo),
          })),
        );
        if (disposed) return;
        const activeRows = parseLedgerLists(responses);
        setRows(activeRows);
        const emptyMessage = repos.length > 1 ? "No active PR work across TDE repositories" : "No active PR work for " + repo;
        setMessage(activeRows.length === 0 ? emptyMessage : "");
      } catch {
        if (!disposed) setMessage("Ledger unavailable; showing the last successful read");
      }
    }

    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_INTERVAL_MS);
    const unregister = context.ui.slot({
      append: "sidebar.content",
      render: () => {
        const currentRows = rows();
        const currentMessage = message();
        const headerForeground = context.theme.text.base;
        const foreground = context.themeMode === "dark" ? "#ccc" : "#666";
        const linkForeground = context.themeMode === "dark" ? "#93c5fd" : "#1e3a8a";
        const mutedForeground = context.themeMode === "dark" ? "#333" : "#999";
        const reviewRows = currentRows.filter((row) => row.workflow === "review");
        const babysitRows = currentRows.filter((row) => row.workflow === "babysit");
        const renderSection = (title, sectionRows, isExpanded, setIsExpanded) => {
          const repoCount = new Set(sectionRows.map((row) => row.repo)).size;
          const prLabel = sectionRows.length === 1 ? "PR" : "PRs";
          const repoLabel = repoCount === 1 ? "Repo" : "Repos";
          const label =
            (isExpanded ? "▼ " : "▶ ") + title + " (" + sectionRows.length + " " + prLabel + ") (" + repoCount + " " + repoLabel + ")";
          return (
            <box flexDirection="column">
              <box onMouseDown={() => setIsExpanded((value) => !value)}>
                <text fg={headerForeground}>{label}</text>
              </box>
              {isExpanded ? (
                <box flexDirection="column">
                  <For each={sectionRows.slice(0, MAX_ROWS)}>
                    {(row) => {
                      const login = currentUser();
                      const author = login && row.author.toLowerCase() === login.toLowerCase() ? "" : row.author + " · ";
                      const repoName = row.repo.slice(row.repo.indexOf("/") + 1);
                      let cleanedPrTitle = _getCleanPrTitle(row.title, repoName);
                      return (
                        <box flexDirection="column">
                          <box>
                            <text
                              fg={linkForeground}
                              onMouseDown={() => openPrLink(row.url, () => setMessage("Could not open browser; retry the PR number"))}
                            >
                              {row.repo + "#" + row.number}
                              {" · "}
                              {cleanedPrTitle}
                            </text>
                          </box>
                          <box>
                            <text fg={foreground}>{author + "status=" + row.status}</text>
                          </box>
                          <box>{row.rankReason ? <text fg={mutedForeground}>{row.rankReason}</text> : null}</box>

                          <box>
                            <text fg={mutedForeground}>###===========================###</text>
                          </box>
                        </box>
                      );
                    }}
                  </For>
                  {sectionRows.length > MAX_ROWS ? (
                    <text fg={foreground}>{"+" + (sectionRows.length - MAX_ROWS) + " more PRs"}</text>
                  ) : null}
                </box>
              ) : null}
            </box>
          );
        };
        return (
          <box flexDirection="column">
            {currentMessage ? <text fg={foreground}>{currentMessage}</text> : null}
            {renderSection("PR Review", reviewRows, reviewExpanded(), setReviewExpanded)}
            {renderSection("PR Babysit", babysitRows, babysitExpanded(), setBabysitExpanded)}
          </box>
        );
      },
    });

    return () => {
      disposed = true;
      clearInterval(timer);
      unregister();
    };
  },
});

/** Resolves the opened checkout's GitHub repository from its origin remote. */
async function readCurrentGithubRepo(directory) {
  const root = await execFileText("git", ["-C", directory, "rev-parse", "--show-toplevel"]);
  if (!root) return undefined;
  const remote = await execFileText("git", ["-C", root, "remote", "get-url", "origin"]);
  if (!remote) return undefined;
  return parseGithubRepoRemote(remote);
}

/** Runs one bounded process and returns trimmed stdout or undefined on failure. */
function execFileText(command, args) {
  return new Promise((resolve) => {
    execFile(command, args, { encoding: "utf8", maxBuffer: 16384, timeout: 5000 }, (error, stdout) =>
      resolve(error ? undefined : stdout.trim()),
    );
  });
}

/** Reads the authenticated GitHub login for local author labeling. */
function readCurrentGithubLogin() {
  return new Promise((resolve) => {
    execFile("gh", ["api", "user", "--jq", ".login"], { encoding: "utf8", maxBuffer: 16384, timeout: 5000 }, (error, stdout) =>
      resolve(error ? "" : stdout.trim()),
    );
  });
}

/** Reads active rows for one repository through the single SQLite-owning CLI. */
function readLedger(options, directory, repo) {
  const command = options?.ledgerCommand ?? "pr_ledger";
  const root = options?.ledgerRoot ?? process.env.LLM_ROOT_FOLDER;
  if (typeof root !== "string" || root.length === 0) return Promise.reject(new Error("LLM_ROOT_FOLDER is not set"));
  return new Promise((resolve, reject) => {
    execFile(
      command,
      ["list", "--repo", repo, "--active", "--json"],
      {
        cwd: directory,
        env: { ...process.env, LLM_ROOT_FOLDER: root },
        encoding: "utf8",
        maxBuffer: LEDGER_MAX_OUTPUT_BYTES,
        timeout: LEDGER_TIMEOUT_MS,
      },
      (error, stdout) => {
        if (error) {
          reject(new Error("pr_ledger list failed"));
          return;
        }
        resolve(stdout);
      },
    );
  });
}

/**
 * Opens a validated GitHub pull request in the host browser without a shell.
 * @param {string} url - The GitHub pull request URL.
 * @param {() => void} onFailure - Called when the URL is unsafe or browser launch fails.
 * @returns {void} Starts the platform browser opener.
 */
function openPrLink(url, onFailure) {
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    onFailure();
    return;
  }
  const prPath = parsedUrl.pathname.match(/^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/[1-9][0-9]*$/);
  if (
    parsedUrl.protocol !== "https:" ||
    parsedUrl.hostname !== "github.com" ||
    parsedUrl.username ||
    parsedUrl.password ||
    parsedUrl.search ||
    parsedUrl.hash ||
    !prPath
  ) {
    onFailure();
    return;
  }
  const options = { timeout: 10000, windowsHide: true };
  if (process.platform === "win32") {
    execFile("cmd.exe", ["/c", "start", "", url], options, (error) => {
      if (error) onFailure();
    });
    return;
  }
  const command = process.platform === "darwin" ? "open" : process.platform === "linux" ? "xdg-open" : undefined;
  if (!command) {
    onFailure();
    return;
  }
  execFile(command, [url], options, (error) => {
    if (error) onFailure();
  });
}

/** @jsxImportSource @opentui/solid */
// @ts-nocheck
// Sy-managed PR ledger sidebar.

import { execFile } from "child_process";
import { For, createSignal } from "solid-js";
import { Plugin } from "@opencode/plugin/tui";
import { parseLedgerLists, parseRepoFolders, selectSidebarRows } from "./model.mjs";

// BEGIN pr-ledger-status-inline
// Shared PR status labels and logic, inlined into the OpenCode TUI.

const REASON_ICONS = Object.freeze({
  CHANGES_REQUESTED: "🗣️",
  MERGE_CONFLICT: "⚔️",
  CI_FAILED: "💥",
  BUILD_RUNNING: "🔨",
  AWAITING_REVIEW: "⏳",
  BEHIND_BASE: "🔄",
  READY: "🚀",
  READY_WITH_COMMENTS: "💬",
  PLACEHOLDER: "▫",
  DRAFT: "🛑",
  UNKNOWN: "❓",
});
const REASON_TAGS = Object.freeze({
  CHANGES_REQUESTED: "[rejected]",
  MERGE_CONFLICT: "[conflict]",
  CI_FAILED: "[ci-failed]",
  BEHIND_BASE: "[behind]",
  PLACEHOLDER: "[placeholder]",
  DRAFT: "[draft]",
});
const RUNNING_SUFFIX = "…";
const AUTO_MERGE_TAG = "[auto-merge]";
const BLOCKED_REASON_KEYS = Object.freeze(["CHANGES_REQUESTED", "MERGE_CONFLICT", "CI_FAILED"]);
const BLOCKED_TAGS = new Set(BLOCKED_REASON_KEYS.map((key) => REASON_TAGS[key]));

/** Selects the highest-priority reason for one classified pull request.
 * @param {Object} state Verified lifecycle, check, review, and thread facts.
 * @returns {string} The shared reason key.
 */
function reasonKeyFor(state) {
  if (state.placeholder) return "PLACEHOLDER";
  if (state.draft) return "DRAFT";
  if (state.changesRequested) return "CHANGES_REQUESTED";
  if (state.conflicted) return "MERGE_CONFLICT";
  if (state.ciFailed) return "CI_FAILED";
  if (state.running > 0) return "BUILD_RUNNING";
  if (!state.approved) return "AWAITING_REVIEW";
  if (state.behind) return "BEHIND_BASE";
  if (state.openThreads > 0) return "READY_WITH_COMMENTS";
  return "READY";
}

/** Maps one ledger snapshot and PR title to the shared status reason.
 * @param {Object|null} snapshot Verified current-head metadata, when available.
 * @param {string} [title=""] PR title used to detect placeholders and WIP drafts.
 * @returns {{key: string, icon: string, tag: string}} The shared icon and tag.
 */
function getPrStatus(snapshot, title = "") {
  const placeholder = /\bplaceholder\b/i.test(title);
  const draft = Boolean(snapshot?.isDraft) || /\b(?:wip|do not merge|dnm)\b/i.test(title);
  if (!snapshot && !placeholder && !draft) return { key: "UNKNOWN", icon: REASON_ICONS.UNKNOWN, tag: "" };
  const key = reasonKeyFor({
    placeholder,
    draft,
    changesRequested: snapshot?.reviewDecision === "CHANGES_REQUESTED",
    conflicted: snapshot?.mergeable === "CONFLICTING",
    ciFailed: snapshot?.ciState === "FAILING",
    running: snapshot?.ciState === "PENDING" ? 1 : 0,
    approved: snapshot?.reviewDecision === "APPROVED",
    behind: false,
    openThreads: snapshot?.unresolvedThreads ?? 0,
  });
  return { key, icon: REASON_ICONS[key], tag: REASON_TAGS[key] ?? "" };
}
// END pr-ledger-status-inline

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
        const registrations = await readWorkspaceRepoFolders(context.options, directory);
        if (disposed) return;
        const repos = [...new Set(registrations.map((registration) => registration.repo))];
        if (repos.length === 0) {
          setRows([]);
          setMessage("No registered repositories found for this workspace");
          return;
        }
        const responses = await Promise.all(
          repos.flatMap((repo) =>
            ["review", "babysit"].map(async (workflow) => ({
              repo,
              raw: await readLedger(context.options, directory, repo, workflow),
            })),
          ),
        );
        if (disposed) return;
        const ledgerRows = parseLedgerLists(responses, { includeInactive: true });
        const visibleRows = selectSidebarRows(ledgerRows, currentUser());
        setRows(visibleRows);
        setMessage(visibleRows.length === 0 ? "No eligible PR work for registered repositories" : "");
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
                      const cleanedPrTitle = _getCleanPrTitle(row.title, repoName);
                      const status = getPrStatus(row.snapshot, row.title);
                      const snapshotText = row.snapshot
                        ? `${row.snapshot.reviewDecision} · CI ${row.snapshot.ciState} · ${row.snapshot.mergeable} · ${row.snapshot.unresolvedThreads} unresolved · ${row.snapshot.headSha.slice(0, 7)} · checked ${row.snapshot.checkedAt}`
                        : "Feedback status unknown";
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
                            <text fg={foreground}>{author + row.status + " · " + status.icon + (status.tag ? " " + status.tag : "")}</text>
                          </box>
                          <box>
                            <text fg={mutedForeground}>{snapshotText}</text>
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

/** Resolves registered repositories from the active workspace, then its Git root. */
async function readWorkspaceRepoFolders(options, directory) {
  const workspaceRaw = await runLedger(options, directory, ["repo_search", "--path", directory, "--json"]);
  const workspaceRegistrations = parseRepoFolders(workspaceRaw);
  if (workspaceRegistrations.length > 0) return workspaceRegistrations;
  const root = await execFileText("git", ["-C", directory, "rev-parse", "--show-toplevel"]);
  if (!root) return [];
  return parseRepoFolders(await runLedger(options, directory, ["repos", "--path", root, "--json"]));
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

/** Reads a bounded workflow slice for one repository through the ledger CLI. */
function readLedger(options, directory, repo, workflow) {
  const filters = workflow === "review" ? ["--incomplete", "--recent-complete", "5"] : ["--incomplete"];
  return runLedger(options, directory, ["list", "--repo", repo, "--workflow", workflow, ...filters, "--json"]);
}

/** Runs one local ledger command with bounded output and a timeout. */
function runLedger(options, directory, args) {
  const command = options?.ledgerCommand ?? "pr_ledger";
  const root = options?.ledgerRoot ?? process.env.LLM_ROOT_FOLDER;
  if (typeof root !== "string" || root.length === 0) return Promise.reject(new Error("LLM_ROOT_FOLDER is not set"));
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        cwd: directory,
        env: { ...process.env, LLM_ROOT_FOLDER: root },
        encoding: "utf8",
        maxBuffer: LEDGER_MAX_OUTPUT_BYTES,
        timeout: LEDGER_TIMEOUT_MS,
      },
      (error, stdout) => {
        if (error) {
          reject(new Error("pr_ledger command failed"));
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

/** @jsxImportSource @opentui/solid */
// @ts-nocheck
// Sy-managed PR ledger sidebar.

import { execFile } from "child_process";
import { For, createSignal } from "solid-js";
import { Plugin } from "@opencode/plugin/tui";
import { parseGithubRepoRemote, parseLedgerLists, parseRepoFolders, parseWorktreeRepos, selectSidebarRows } from "./model.mjs";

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
    .replace(/["'\-·:]+/g, "-")
    .replace(/[-–—]+/g, "-")
    .replace(/\s*-\s*/g, " - ")
    .replace(/[-][ ]+[-]/g, "-")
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
    const [ledgerExpanded, setLedgerExpanded] = createSignal(true);
    const [ledgerScope, setLedgerScope] = createSignal({
      pwd: "",
      lookupPath: "",
      lookupMode: "Waiting for workspace",
      registrations: [],
      scanWarning: "",
      scanPending: false,
      error: "",
    });
    const [reviewDiagnostics, setReviewDiagnostics] = createSignal({ pwd: "", found: [], visible: [] });
    const [reviewExpanded, setReviewExpanded] = createSignal(false);
    const [babysitExpanded, setBabysitExpanded] = createSignal(false);
    const [currentUser, setCurrentUser] = createSignal("");
    let disposed = false;
    let refreshInFlight = false;

    void readCurrentGithubLogin().then((login) => {
      if (!disposed) setCurrentUser(login);
    });

    /** Skips overlapping repository scans while keeping the sidebar refresh interval. */
    async function refresh() {
      if (refreshInFlight) return;
      refreshInFlight = true;
      try {
        await refreshWorkspace();
      } finally {
        refreshInFlight = false;
      }
    }

    /** Refreshes the current workspace and its PR workflow rows. */
    async function refreshWorkspace() {
      const location = context.location ?? context.data.location.default();
      const directory = location?.directory;
      if (!directory) {
        setRows([]);
        setMessage("Open a GitHub repository to view its PR ledger");
        setLedgerScope({
          pwd: "unavailable",
          lookupPath: "",
          lookupMode: "No active workspace",
          registrations: [],
          scanWarning: "",
          scanPending: false,
          error: "",
        });
        setReviewDiagnostics({ pwd: "", found: [], visible: [] });
        return;
      }
      const previousScope = ledgerScope();
      const retainPrevious = previousScope.pwd === directory && previousScope.registrations.length > 0;
      if (!retainPrevious) {
        setRows([]);
        setReviewDiagnostics({ pwd: directory, found: [], visible: [] });
        setMessage("Scanning repositories for this workspace");
      }
      setLedgerScope({
        pwd: directory,
        lookupPath: retainPrevious ? previousScope.lookupPath : directory,
        lookupMode: retainPrevious ? "Refreshing repository scan" : "Scanning registered and workspace repositories",
        registrations: retainPrevious ? previousScope.registrations : [],
        scanWarning: retainPrevious ? previousScope.scanWarning : "",
        scanPending: true,
        error: "",
      });
      try {
        const discovery = await readWorkspaceRepoFolders(context.options, directory);
        if (disposed) return;
        const stableDiscovery =
          discovery.scanWarning && retainPrevious
            ? {
                ...discovery,
                registrations: previousScope.registrations,
                scanWarning: "worktree_list unavailable; retaining last successful scan",
              }
            : discovery;
        setLedgerScope({ pwd: directory, ...stableDiscovery, scanPending: false, error: "" });
        const repos = stableDiscovery.registrations.map((registration) => registration.repo);
        if (repos.length === 0) {
          setRows([]);
          setMessage("No GitHub repositories detected under this workspace");
          return;
        }
        const [reviewRaw, babysitRaw] = await Promise.all([
          readLedger(context.options, directory, repos, "review"),
          readLedger(context.options, directory, repos, "babysit"),
        ]);
        if (disposed) return;
        const ledgerRows = parseLedgerLists(
          [
            { repo: repos, raw: reviewRaw },
            { repo: repos, raw: babysitRaw },
          ],
          { includeInactive: true },
        );
        const visibleRows = selectSidebarRows(ledgerRows, currentUser());
        const reviewIds = (items) => [...new Set(items.filter((row) => row.workflow === "review").map((row) => row.repo + "#" + row.number))].sort();
        setReviewDiagnostics({ pwd: directory, found: reviewIds(ledgerRows), visible: reviewIds(visibleRows) });
        setRows(visibleRows);
        const scopeLabel = stableDiscovery.scanWarning ? "registered repositories" : "scanned repositories";
        setMessage(visibleRows.length === 0 ? `No eligible PR work for ${scopeLabel}` : "");
      } catch {
        if (!disposed) {
          setMessage("Ledger unavailable; showing the last successful read");
          setLedgerScope((current) => ({
            ...current,
            scanPending: false,
            error: "Repository lookup failed; showing last successful scope",
          }));
        }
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
        const currentScope = ledgerScope();
        const repoCount = currentScope.registrations.length;
        const ledgerCount = repoCount === 0 ? "" : " (" + repoCount + " repo" + (repoCount === 1 ? "" : "s") + ")";
        const ledgerLabel = (ledgerExpanded() ? "▼ " : "▶ ") + "PR Ledger" + ledgerCount;
        const reviewRows = currentRows.filter((row) => row.workflow === "review");
        const babysitRows = currentRows.filter((row) => row.workflow === "babysit");
        const renderLedgerSection = () => (
          <box flexDirection="column">
            <box onMouseDown={() => setLedgerExpanded((value) => !value)}>
              <text fg={headerForeground}>{ledgerLabel}</text>
            </box>
            {ledgerExpanded() ? (
              <box flexDirection="column">
                <text fg={foreground}>{"PWD: " + (currentScope.pwd || "unavailable")}</text>
                <text fg={mutedForeground}>
                  {"Lookup: " + currentScope.lookupMode + (currentScope.lookupPath ? " · " + currentScope.lookupPath : "")}
                </text>
                <text fg={foreground}>Scanned Repos:</text>
                {currentScope.scanWarning ? <text fg={mutedForeground}>{currentScope.scanWarning}</text> : null}
                {currentScope.error ? <text fg={mutedForeground}>{currentScope.error}</text> : null}
                {currentScope.scanPending ? (
                  <text fg={mutedForeground}>
                    {currentScope.registrations.length > 0 ? "Refreshing repository list..." : "Scanning repository list..."}
                  </text>
                ) : null}
                {currentScope.registrations.length > 0 && (
                  <For each={currentScope.registrations}>
                    {(registration) => {
                      const sources = [];
                      if (registration.registered) sources.push("registered");
                      if (registration.detected) sources.push("detected");
                      return (
                        <box flexDirection="column">
                          <text fg={mutedForeground}>{"- " + registration.repo + " · " + sources.join(" + ")}</text>
                          <For each={registration.paths}>{(folder) => <text fg={mutedForeground}>{"  " + folder}</text>}</For>
                        </box>
                      );
                    }}
                  </For>
                )}
                {currentScope.registrations.length === 0 && !currentScope.scanPending ? (
                  <text fg={mutedForeground}>- none detected</text>
                ) : null}
              </box>
            ) : null}
          </box>
        );
        const renderSection = (title, sectionRows, isExpanded, setIsExpanded) => {
          const repoCount = new Set(sectionRows.map((row) => row.repo)).size;
          const prLabel = sectionRows.length === 1 ? "PR" : "PRs";
          const repoLabel = repoCount === 1 ? "repo" : "repos";
          const counts =
            sectionRows.length === 0 ? "" : " (" + sectionRows.length + " " + prLabel + ") (" + repoCount + " " + repoLabel + ")";
          const label = (isExpanded ? "▼ " : "▶ ") + title + counts;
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
                              - {row.repo + "#" + row.number}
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
            {renderLedgerSection()}
            {currentMessage ? <text fg={foreground}>{currentMessage}</text> : null}
            {currentRows.length > 0 ? (
              <box flexDirection="column">
                {renderSection("PR Review", reviewRows, reviewExpanded(), setReviewExpanded)}
                {renderSection("PR Babysit", babysitRows, babysitExpanded(), setBabysitExpanded)}
              </box>
            ) : null}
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

/** Resolves registered and locally detected GitHub repositories inside one workspace. */
async function readWorkspaceRepoFolders(options, directory) {
  const [registryRaw, worktreeRaw] = await Promise.all([
    runLedger(options, directory, ["repo_search", "--path", directory, "--json"]),
    execFileText(options?.worktreeListCommand ?? "worktree_list", ["--raw"], { cwd: directory, timeout: LEDGER_TIMEOUT_MS }),
  ]);
  const registered = parseRepoFolders(registryRaw).map((entry) => ({ ...entry, registered: true, detected: false }));
  const detected =
    worktreeRaw === undefined
      ? []
      : parseWorktreeRepos(worktreeRaw, directory).map((entry) => ({ ...entry, registered: false, detected: true }));
  const entries = [...registered, ...detected];
  const root = await execFileText("git", ["-C", directory, "rev-parse", "--show-toplevel"], { cwd: directory });
  if (root) {
    const exact = parseRepoFolders(await runLedger(options, directory, ["repos", "--path", root, "--json"]));
    entries.push(...exact.map((entry) => ({ ...entry, registered: true, detected: false })));
    if (exact.length === 0) {
      const remote = await execFileText("git", ["-C", root, "remote", "get-url", "origin"], { cwd: directory });
      const repo = remote ? parseGithubRepoRemote(remote) : undefined;
      if (repo) entries.push({ path: root, repo, registered: false, detected: true });
    }
  }
  const lookupMode = worktreeRaw === undefined ? "Registry + active Git root" : "Registry + workspace scan + active Git root";
  const scanWarning = worktreeRaw === undefined ? "worktree_list unavailable; using registered and active-root mappings" : "";
  return { registrations: groupRepositoryFolders(entries), lookupPath: directory, lookupMode, scanWarning };
}

/** Groups discovered checkout paths by their full GitHub repository identity. */
function groupRepositoryFolders(entries) {
  const groups = new Map();
  for (const entry of entries) {
    let group = groups.get(entry.repo);
    if (!group) {
      group = { repo: entry.repo, paths: [], registered: false, detected: false };
      groups.set(entry.repo, group);
    }
    if (!group.paths.includes(entry.path)) group.paths.push(entry.path);
    group.registered ||= entry.registered === true;
    group.detected ||= entry.detected === true;
  }
  return [...groups.values()]
    .map((group) => ({ ...group, paths: group.paths.sort() }))
    .sort((left, right) => (left.repo < right.repo ? -1 : left.repo > right.repo ? 1 : 0));
}

/** Runs one bounded process and returns trimmed stdout or undefined on failure. */
function execFileText(command, args, options = {}) {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      {
        cwd: options.cwd,
        encoding: "utf8",
        maxBuffer: options.maxBuffer ?? LEDGER_MAX_OUTPUT_BYTES,
        timeout: options.timeout ?? 5000,
      },
      (error, stdout) => resolve(error ? undefined : stdout.trim()),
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

/** Reads a bounded workflow slice for every selected repository through the ledger CLI. */
function readLedger(options, directory, repos, workflow) {
  const filters = workflow === "review" ? ["--incomplete", "--recent-complete", "5"] : ["--incomplete"];
  const repoOptions = repos.flatMap((repo) => ["--repo", repo]);
  return runLedger(options, directory, ["list", ...repoOptions, "--workflow", workflow, ...filters, "--json"]);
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

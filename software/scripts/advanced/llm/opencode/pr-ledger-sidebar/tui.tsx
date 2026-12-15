/** @jsxImportSource @opentui/solid */
// @ts-nocheck
// Sy-managed PR ledger sidebar.

import { execFile } from "child_process";
import path from "path";
import { For, createSignal } from "solid-js";
import { Plugin } from "@opencode/plugin/tui";
import {
  formatHomePath,
  getRepositoryPullsUrl,
  parseGithubRepoRemote,
  parseRepoFolders,
  parseWorktreeRepos,
  splitPrListing,
} from "./model.mjs";

const REFRESH_INTERVAL_MS = 15000;
const LEDGER_TIMEOUT_MS = 8000;
/** Bounds the runtime of GitHub searches and PR enrichment. */
const PR_LIST_TIMEOUT_MS = 30000;
const LEDGER_MAX_OUTPUT_BYTES = 524288;
/** Maximum PR entries shown before the expand link appears. */
const MAX_VISIBLE_PRS = 10;
/** Divider displayed around the expandable PR count. */
const MORE_PR_DIVIDER = "==============";
/** Bounds browser and file-manager launch processes. */
const OPEN_TARGET_TIMEOUT_MS = 10000;

/** Registers a collapsed-by-default PR accordion and refreshes it without blocking rendering. */
export default Plugin.define({
  id: "sy-pr-ledger-sidebar",
  setup(context) {
    const [reviewOutput, setReviewOutput] = createSignal("");
    const [babysitOutput, setBabysitOutput] = createSignal("");
    const [message, setMessage] = createSignal("Loading PR listings");
    const [ledgerExpanded, setLedgerExpanded] = createSignal(true);
    const [ledgerScope, setLedgerScope] = createSignal({
      pwd: "",
      registrations: [],
      scanWarning: "",
      scanPending: false,
      error: "",
    });
    const [reviewExpanded, setReviewExpanded] = createSignal(false);
    const [reviewShowAll, setReviewShowAll] = createSignal(false);
    const [babysitExpanded, setBabysitExpanded] = createSignal(false);
    const [babysitShowAll, setBabysitShowAll] = createSignal(false);
    let disposed = false;
    let refreshInFlight = false;

    /** Resets both PR sections when the active repository scope changes. */
    function resetPrViews() {
      setReviewOutput("");
      setBabysitOutput("");
      setReviewExpanded(false);
      setReviewShowAll(false);
      setBabysitExpanded(false);
      setBabysitShowAll(false);
    }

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
        resetPrViews();
        setMessage("Open a GitHub repository to view its PR listings");
        setLedgerScope({
          pwd: "unavailable",
          registrations: [],
          scanWarning: "",
          scanPending: false,
          error: "",
        });
        return;
      }
      const previousScope = ledgerScope();
      const retainPrevious = previousScope.pwd === directory && previousScope.registrations.length > 0;
      if (!retainPrevious) {
        resetPrViews();
        setMessage("Scanning repositories for this workspace");
      }
      setLedgerScope({
        pwd: directory,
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
          resetPrViews();
          setMessage("No GitHub repositories detected under this workspace");
          return;
        }
        const [reviewListing, babysitListing] = await Promise.all([
          readPrList(context.options, directory, ["--no-url", "--me=0", ...repos]),
          readPrList(context.options, directory, ["--no-url", "--me=1", "--all", ...repos]),
        ]);
        if (disposed) return;
        setReviewOutput(reviewListing);
        setBabysitOutput(babysitListing);
        setMessage("");
      } catch {
        if (!disposed) {
          setMessage("PR listing unavailable; showing the last successful read");
          setLedgerScope((current) => ({
            ...current,
            scanPending: false,
            error: "Repository lookup or PR listing failed; showing last successful scope",
          }));
        }
      }
    }

    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_INTERVAL_MS);
    const unregister = context.ui.slot({
      append: "sidebar.content",
      render: () => {
        const currentReviewOutput = reviewOutput();
        const currentBabysitOutput = babysitOutput();
        const currentMessage = message();
        const headerForeground = context.theme.text.base;
        const foreground = context.themeMode === "dark" ? "#ccc" : "#666";
        const linkForeground = context.themeMode === "dark" ? "#93c5fd" : "#1e3a8a";
        const mutedForeground = context.themeMode === "dark" ? "#333" : "#999";
        const currentScope = ledgerScope();
        const homeFolder = process.env.HOME || process.env.USERPROFILE || "";
        const repoCount = currentScope.registrations.length;
        const ledgerLabel = (ledgerExpanded() ? "▼ " : "▶ ") + "PR Ledger";
        const renderLedgerSection = () => (
          <box flexDirection="column">
            <box onMouseDown={() => setLedgerExpanded((value) => !value)}>
              <text fg={headerForeground}>{ledgerLabel}</text>
            </box>
            {ledgerExpanded() ? (
              <box flexDirection="column">
                <text fg={foreground}>{"PWD: " + formatHomePath(currentScope.pwd || "unavailable", homeFolder)}</text>
                <text fg={foreground}>{"Results: (" + repoCount + " Repos)"}</text>
                {currentScope.scanWarning ? <text fg={mutedForeground}>{currentScope.scanWarning}</text> : null}
                {currentScope.error ? <text fg={mutedForeground}>{currentScope.error}</text> : null}
                {currentScope.scanPending ? (
                  <text fg={mutedForeground}>
                    {currentScope.registrations.length > 0 ? "Refreshing repository list..." : "Scanning repository list..."}
                  </text>
                ) : null}
                <For each={currentScope.registrations}>
                  {(registration) => (
                    <box flexDirection="row">
                      <text fg={mutedForeground}>- </text>
                      <text
                        fg={linkForeground}
                        onMouseDown={() =>
                          openRepositoryPulls(registration.repo, () => setMessage("Could not open repository pull requests"))
                        }
                      >
                        {registration.repo}
                      </text>
                      <For each={registration.paths}>
                        {(folder, index) => (
                          <>
                            <text fg={mutedForeground}>{index() === 0 ? " · " : " | "}</text>
                            <text
                              fg={linkForeground}
                              onMouseDown={() => openRepositoryFolder(folder, () => setMessage("Could not open repository folder"))}
                            >
                              {formatHomePath(folder, homeFolder)}
                            </text>
                          </>
                        )}
                      </For>
                    </box>
                  )}
                </For>
              </box>
            ) : null}
          </box>
        );
        const renderSection = (title, listing, sectionExpanded, setSectionExpanded, showAll, setShowAll) => {
          const entries = splitPrListing(listing);
          const hasMore = entries.length > MAX_VISIBLE_PRS;
          const visibleEntries = showAll ? entries : entries.slice(0, MAX_VISIBLE_PRS);
          const label = (sectionExpanded ? "▼ " : "▶ ") + title + " (" + entries.length + " PR" + (entries.length === 1 ? "" : "s") + ")";
          return (
            <box flexDirection="column">
              <box onMouseDown={() => setSectionExpanded((value) => !value)}>
                <text fg={headerForeground}>{label}</text>
              </box>
              {sectionExpanded ? (
                <box flexDirection="column">
                  {visibleEntries.length > 0 ? (
                    <text fg={foreground}>{visibleEntries.join("\n\n")}</text>
                  ) : (
                    <text fg={mutedForeground}>No matching PRs</text>
                  )}
                  {hasMore ? (
                    <box flexDirection="column">
                      <text fg={mutedForeground}>{MORE_PR_DIVIDER}</text>
                      <text fg={linkForeground} onMouseDown={() => setShowAll((value) => !value)}>
                        {showAll ? "Show fewer PRs <=" : "+" + (entries.length - MAX_VISIBLE_PRS) + " more PRs =>"}
                      </text>
                      <text fg={mutedForeground}>{MORE_PR_DIVIDER}</text>
                    </box>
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
            <box flexDirection="column">
              {renderSection("PR Review", currentReviewOutput, reviewExpanded(), setReviewExpanded, reviewShowAll(), setReviewShowAll)}
              {renderSection(
                "PR Babysit",
                currentBabysitOutput,
                babysitExpanded(),
                setBabysitExpanded,
                babysitShowAll(),
                setBabysitShowAll,
              )}
            </box>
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
  const registered = parseRepoFolders(registryRaw);
  const detected = worktreeRaw === undefined ? [] : parseWorktreeRepos(worktreeRaw, directory);
  const entries = [...registered, ...detected];
  const root = await execFileText("git", ["-C", directory, "rev-parse", "--show-toplevel"], { cwd: directory });
  if (root) {
    const exact = parseRepoFolders(await runLedger(options, directory, ["repos", "--path", root, "--json"]));
    entries.push(...exact);
    if (exact.length === 0) {
      const remote = await execFileText("git", ["-C", root, "remote", "get-url", "origin"], { cwd: directory });
      const repo = remote ? parseGithubRepoRemote(remote) : undefined;
      if (repo) entries.push({ path: root, repo });
    }
  }
  const scanWarning = worktreeRaw === undefined ? "worktree_list unavailable; using registered and active-root mappings" : "";
  return { registrations: groupRepositoryFolders(entries), scanWarning };
}

/** Groups discovered checkout paths by their full GitHub repository identity. */
function groupRepositoryFolders(entries) {
  const groups = new Map();
  for (const entry of entries) {
    let group = groups.get(entry.repo);
    if (!group) {
      group = { repo: entry.repo, paths: [] };
      groups.set(entry.repo, group);
    }
    if (!group.paths.includes(entry.path)) group.paths.push(entry.path);
  }
  return [...groups.values()]
    .map((group) => ({ ...group, paths: group.paths.sort() }))
    .sort((left, right) => (left.repo < right.repo ? -1 : left.repo > right.repo ? 1 : 0));
}

/** Opens the pull-request list for one validated GitHub repository.
 * @param {string} repo GitHub OWNER/REPO identity.
 * @param {() => void} onFailure Called when the repository is invalid or launch fails.
 * @returns {void} Starts the platform browser opener.
 */
function openRepositoryPulls(repo, onFailure) {
  let url;
  try {
    url = getRepositoryPullsUrl(repo);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    onFailure();
    return;
  }
  openHostTarget(url, "url", onFailure);
}

/** Opens one validated checkout path in the host file manager.
 * @param {string} folder Absolute local checkout path.
 * @param {() => void} onFailure Called when the path is invalid or launch fails.
 * @returns {void} Starts the platform file manager.
 */
function openRepositoryFolder(folder, onFailure) {
  if (typeof folder !== "string" || !path.isAbsolute(folder)) {
    onFailure();
    return;
  }
  openHostTarget(folder, "folder", onFailure);
}

/** Opens a GitHub URL or local folder with the platform's native handler.
 * @param {string} target Validated URL or absolute folder path.
 * @param {"url"|"folder"} targetType Selects the native launch route.
 * @param {() => void} onFailure Called when no platform handler exists or launch fails.
 * @returns {void} Starts the native handler.
 */
function openHostTarget(target, targetType, onFailure) {
  const options = { timeout: OPEN_TARGET_TIMEOUT_MS, windowsHide: true };
  if (process.platform === "win32") {
    const command = targetType === "folder" ? "explorer.exe" : "cmd.exe";
    const args = targetType === "folder" ? [target] : ["/c", "start", "", target];
    execFile(command, args, options, (error) => {
      if (error) onFailure();
    });
    return;
  }
  const command = process.platform === "darwin" ? "open" : process.platform === "linux" ? "xdg-open" : undefined;
  if (!command) {
    onFailure();
    return;
  }
  execFile(command, [target], options, (error) => {
    if (error) onFailure();
  });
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

/** Reads a bounded, explicitly scoped PR listing from the shared CLI.
 * @param {Object} options Plugin command paths.
 * @param {string} directory Active workspace path.
 * @param {string[]} args `list_prs` audience and repository arguments.
 * @returns {Promise<string>} Human-readable output from `list_prs` without URL lines.
 * @throws {Error} If the command fails or exceeds its timeout.
 */
function readPrList(options, directory, args) {
  const command = options?.listPrsCommand ?? "list_prs";
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        cwd: directory,
        encoding: "utf8",
        env: { ...process.env, NO_COLOR: "1" },
        maxBuffer: LEDGER_MAX_OUTPUT_BYTES,
        timeout: PR_LIST_TIMEOUT_MS,
      },
      (error, stdout) => {
        if (error) {
          reject(new Error("list_prs command failed"));
          return;
        }
        resolve(stdout);
      },
    );
  });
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

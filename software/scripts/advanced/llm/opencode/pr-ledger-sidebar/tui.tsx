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
  parseActivitySessions,
  parseRepoFolders,
  parseWorktreeRepos,
  parsePrTitleTokens,
  splitPrListing,
} from "./model.mjs";

/** Runs one shared workspace refresh every 5 minutes for activity, ledger, review, and babysit panels. */
const REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const LEDGER_TIMEOUT_MS = 8000;
/** Existing shell API used by each sidebar PR section. */
const PR_LIST_COMMANDS = Object.freeze({
  review: "pr_list_other_need_attention",
  babysit: "pr_list_my_need_attention",
});
/** Bounds the runtime of GitHub searches and PR enrichment. */
const PR_LIST_TIMEOUT_MS = 30000;
/** Rolling 28-day window for showing repositories with recently updated open PRs. */
const FOUR_WEEKS_IN_MS = 28 * 24 * 60 * 60 * 1000;
const LEDGER_MAX_OUTPUT_BYTES = 524288;
/** Maximum PR entries shown before the expand link appears. */
const MAX_VISIBLE_PRS = 10;
/** Bounds browser and file-manager launch processes. */
const OPEN_TARGET_TIMEOUT_MS = 10000;

/** Registers a collapsed-by-default PR accordion and refreshes it without blocking rendering. */
export default Plugin.define({
  id: "sy-pr-ledger-sidebar",
  setup(context) {
    const [reviewOutput, setReviewOutput] = createSignal("");
    const [babysitOutput, setBabysitOutput] = createSignal("");
    const [message, setMessage] = createSignal("");
    const [activitySessions, setActivitySessions] = createSignal([]);
    const [activityExpanded, setActivityExpanded] = createSignal(false);
    const [activityShowAll, setActivityShowAll] = createSignal(false);
    const [ledgerExpanded, setLedgerExpanded] = createSignal(true);
    const [ledgerScope, setLedgerScope] = createSignal({ pwd: "", registrations: [] });
    const [reviewExpanded, setReviewExpanded] = createSignal(false);
    const [reviewShowAll, setReviewShowAll] = createSignal(false);
    const [babysitExpanded, setBabysitExpanded] = createSignal(false);
    const [babysitShowAll, setBabysitShowAll] = createSignal(false);
    let disposed = false;
    const refreshesInFlight = new Set();

    /** Resets both PR sections when the active repository scope changes. */
    function resetPrViews() {
      setReviewOutput("");
      setBabysitOutput("");
      setReviewExpanded(false);
      setReviewShowAll(false);
      setBabysitExpanded(false);
      setBabysitShowAll(false);
    }

    /** Runs one panel refresh at a time while allowing other panels to refresh independently.
     * @param {string} key Panel or workspace refresh identity.
     * @param {() => Promise<void>} task Asynchronous panel read.
     * @returns {Promise<void>} Resolves when the task finishes or an equivalent refresh is already active.
     */
    async function refreshPanel(key, task) {
      if (refreshesInFlight.has(key)) return;
      refreshesInFlight.add(key);
      try {
        await task();
      } finally {
        refreshesInFlight.delete(key);
      }
    }

    /** Resolves the active workspace, falling back to the process folder when OpenCode has none.
     * @returns {string} Active workspace path or current process folder.
     */
    function currentDirectory() {
      const location = context.location ?? context.data.location.default();
      return location?.directory || process.cwd();
    }

    /** Refreshes all four panels without replacing their current content while reads run.
     * @returns {Promise<void>} Resolves after all available panel reads finish.
     */
    async function refresh() {
      await refreshPanel("all", refreshWorkspace);
    }

    /** Refreshes the current workspace and starts its four independent data reads.
     * @returns {Promise<void>} Resolves after the four panel reads finish.
     */
    async function refreshWorkspace() {
      const location = context.location ?? context.data.location.default();
      const directory = location?.directory;
      if (!directory) {
        resetPrViews();
        setLedgerScope({ pwd: "unavailable", registrations: [] });
        await refreshPanel("activity", () => refreshActivitySessions(context.options, process.cwd()));
        return;
      }
      const previousScope = ledgerScope();
      const retainPrevious = previousScope.pwd === directory;
      if (!retainPrevious) resetPrViews();
      setLedgerScope({
        pwd: directory,
        registrations: retainPrevious ? previousScope.registrations : [],
      });
      await Promise.all([
        refreshPanel("activity", () => refreshActivitySessions(context.options, directory)),
        refreshPanel("ledger", () => refreshPrLedger(context.options, directory)),
        refreshPanel("review", () => refreshPrListing(directory, "review", setReviewOutput)),
        refreshPanel("babysit", () => refreshPrListing(directory, "babysit", setBabysitOutput)),
      ]);
    }

    /** Starts one panel refresh from its local Refresh link.
     * @param {string} key Panel refresh identity.
     * @param {(directory: string) => Promise<void>} task Read operation for the active workspace.
     * @returns {void} Starts the refresh without blocking UI rendering.
     */
    function refreshCurrentPanel(key, task) {
      void refreshPanel(key, () => task(currentDirectory()));
    }

    /** Loads and filters repo/path rows by recent open-PR updates.
     * @param {Object} options Plugin command configuration.
     * @param {string} directory Active workspace path.
     * @returns {Promise<void>} Resolves after repository discovery and recency lookup finish.
     */
    async function refreshPrLedger(options, directory) {
      try {
        const [discovery, recentPrListing] = await Promise.all([
          readWorkspaceRepoFolders(options, directory),
          readRecentPrListing(options, directory),
        ]);
        if (disposed) return;
        const recentRepos = getRecentlyUpdatedRepos(recentPrListing);
        const registrations = discovery.registrations.filter((registration) => recentRepos.has(registration.repo));
        setLedgerScope({ pwd: directory, registrations });
      } catch {
        if (!disposed) process.stderr.write("OpenCode PR Ledger refresh failed\n");
      }
    }

    /** Loads one PR workflow listing without clearing the last successful output.
     * @param {string} directory Active workspace path.
     * @param {"review"|"babysit"} workflow Sidebar workflow name.
     * @param {(value: string) => void} setOutput Setter for that workflow's output.
     * @returns {Promise<void>} Resolves after the workflow listing finishes.
     */
    async function refreshPrListing(directory, workflow, setOutput) {
      try {
        const output = await readPrList(directory, workflow);
        if (disposed) return;
        setOutput(output);
        setMessage("");
      } catch {
        if (!disposed) process.stderr.write(`OpenCode ${workflow} PR refresh failed\n`);
      }
    }

    /** Loads current activity sessions without making the sidebar a writer. */
    async function refreshActivitySessions(options, directory) {
      try {
        const sessions = await readActivitySessions(options, directory);
        if (!disposed) setActivitySessions(sessions);
      } catch {
        if (!disposed) process.stderr.write("OpenCode PR activity refresh failed\n");
      }
    }

    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_INTERVAL_MS);
    const unregister = context.ui.slot({
      append: "sidebar.content",
      render: () => {
        const mutedForeground = context.themeMode === "dark" ? "#333" : "#999";
        const currentReviewOutput = reviewOutput();
        const currentBabysitOutput = babysitOutput();
        const currentActivitySessions = activitySessions();
        const currentMessage = message();
        const formatActivityTimestamp = (value) => (value ? value.replace("T", " ").replace(".000Z", "Z") : "not scheduled");
        const headerForeground = context.theme.text.base;
        const foreground = context.themeMode === "dark" ? "#ccc" : "#666";
        const linkForeground = context.themeMode === "dark" ? "#93c5fd" : "#1e3a8a";
        /** Theme foregrounds keyed by the shared semantic status-tag tones. */
        const statusForeground = {
          error: context.theme.text.feedback.error.base,
          warning: context.theme.text.feedback.warning.base,
          success: context.theme.text.feedback.success.base,
        };
        const currentScope = ledgerScope();
        const homeFolder = process.env.HOME || process.env.USERPROFILE || "";
        const ledgerLabel = (ledgerExpanded() ? "▼ " : "▶ ") + "PR Ledger";
        const renderLedgerSection = () => (
          <box flexDirection="column">
            <box flexDirection="row">
              <box onMouseDown={() => setLedgerExpanded((value) => !value)}>
                <text fg={headerForeground}>{ledgerLabel}</text>
              </box>
              <text
                fg={linkForeground}
                onMouseDown={() => refreshCurrentPanel("ledger", (directory) => refreshPrLedger(context.options, directory))}
              >
                ♻ Refresh
              </text>
            </box>
            {ledgerExpanded() ? (
              <box flexDirection="column">
                <For each={currentScope.registrations}>
                  {(registration, index) => (
                    <>
                      {index() > 0 ? <text fg={mutedForeground}> </text> : null}
                      <box flexDirection="row">
                        <text fg={mutedForeground}>- </text>
                        <text
                          fg={linkForeground}
                          onMouseDown={() =>
                            openRepositoryPulls(registration.repo, () => setMessage("Could not open repository pull requests"))
                          }
                        >
                          {trimBeforeSlash(registration.repo, 20)}
                        </text>
                        <text
                          fg={linkForeground}
                          onMouseDown={() => openRepositoryFolder(registration.path, () => setMessage("Could not open repository folder"))}
                        >
                          {formatHomePath(registration.path, homeFolder)}
                        </text>
                      </box>
                    </>
                  )}
                </For>
              </box>
            ) : null}
          </box>
        );
        const renderActivitySection = () => {
          const label = (activityExpanded() ? "▼ " : "▶ ") + "Current PR Activity (" + currentActivitySessions.length + ")";
          return (
            <box flexDirection="column">
              <box flexDirection="row">
                <box onMouseDown={() => setActivityExpanded((value) => !value)}>
                  <text fg={headerForeground}>{label}</text>
                </box>
                <text
                  fg={linkForeground}
                  onMouseDown={() => refreshCurrentPanel("activity", (directory) => refreshActivitySessions(context.options, directory))}
                >
                  ♻ Refresh
                </text>
              </box>
              {activityExpanded() ? (
                <box flexDirection="column">
                  <For each={currentActivitySessions}>
                    {(session) => {
                      const mode = session.workflow === "review" ? "reviewing" : "babysitting";
                      const deadlinePassed = Date.parse(session.deadlineAt) <= Date.now();
                      const state = deadlinePassed ? `${session.status} · deadline passed` : session.status;
                      const visibleTargets = activityShowAll() ? session.targets : session.targets.slice(0, MAX_VISIBLE_PRS);
                      const hasMoreTargets = session.targets.length > MAX_VISIBLE_PRS;
                      return (
                        <box flexDirection="column">
                          <text fg={headerForeground}>{`Status: ${mode} · ${state}${session.dryRun ? " · dry-run" : ""}`}</text>
                          <text fg={foreground}>{`Pass: ${session.passNumber}`}</text>
                          <text fg={foreground}>{`PRs in scope: ${session.targets.length}`}</text>
                          <text fg={foreground}>{`First started: ${formatActivityTimestamp(session.startedAt)}`}</text>
                          <text fg={foreground}>{`Last update: ${formatActivityTimestamp(session.updatedAt)}`}</text>
                          <text fg={foreground}>{`Next poll: ${formatActivityTimestamp(session.nextPollAt)}`}</text>
                          <text fg={foreground}>{`Deadline: ${formatActivityTimestamp(session.deadlineAt)}`}</text>
                          <text fg={foreground}>{`Reason: ${session.reason || "No blocker reported"}`}</text>
                          <For each={visibleTargets}>
                            {(target) => (
                              <text
                                fg={linkForeground}
                                onMouseDown={() => openHostTarget(target.url, "url", () => setMessage("Could not open pull request"))}
                              >
                                {target.repo + " PR " + target.number}
                              </text>
                            )}
                          </For>
                          {hasMoreTargets ? (
                            <text fg={linkForeground} onMouseDown={() => setActivityShowAll((value) => !value)}>
                              {activityShowAll() ? "Show fewer PRs" : "Show all " + session.targets.length + " scoped PRs"}
                            </text>
                          ) : null}
                        </box>
                      );
                    }}
                  </For>
                </box>
              ) : null}
            </box>
          );
        };
        /** Renders one PR workflow panel with inline rows and a local refresh action.
         * @param {string} title Visible panel title.
         * @param {string} listing CLI-rendered PR listing.
         * @param {boolean} sectionExpanded Whether PR rows are visible.
         * @param {(value: boolean | ((current: boolean) => boolean)) => void} setSectionExpanded Expanded-state setter.
         * @param {boolean} showAll Whether to show every PR row.
         * @param {(value: boolean | ((current: boolean) => boolean)) => void} setShowAll Visibility setter.
         * @param {"review"|"babysit"} workflow Panel refresh identity.
         * @param {(value: string) => void} setOutput Listing setter.
         * @returns {import("solid-js").JSX.Element} Rendered panel.
         */
        const renderSection = (title, listing, sectionExpanded, setSectionExpanded, showAll, setShowAll, workflow, setOutput) => {
          const entries = splitPrListing(listing).map(parsePrListingEntry);
          const hasMore = entries.length > MAX_VISIBLE_PRS;
          const visibleEntries = showAll ? entries : entries.slice(0, MAX_VISIBLE_PRS);
          const label = (sectionExpanded ? "▼ " : "▶ ") + title + " (" + entries.length + " PR" + (entries.length === 1 ? "" : "s") + ")";
          return (
            <box flexDirection="column">
              <box flexDirection="row">
                <box onMouseDown={() => setSectionExpanded((value) => !value)}>
                  <text fg={headerForeground}>{label}</text>
                </box>
                <text
                  fg={linkForeground}
                  onMouseDown={() => refreshCurrentPanel(workflow, (directory) => refreshPrListing(directory, workflow, setOutput))}
                >
                  ♻ Refresh
                </text>
              </box>
              {sectionExpanded ? (
                <box flexDirection="column">
                  {visibleEntries.length > 0 ? (
                    <For each={visibleEntries}>
                      {(entry, index) => (
                        <>
                          {index() > 0 ? <text fg={mutedForeground}> | </text> : null}
                          <box flexDirection="row">
                            <For each={parsePrTitleTokens(entry.title)}>
                              {(token) =>
                                token.type === "tag" ? (
                                  <text fg={statusForeground[token.tone]}>{token.displayValue}</text>
                                ) : (
                                  <text fg={foreground}>{token.value}</text>
                                )
                              }
                            </For>
                            {entry.url ? (
                              <text
                                fg={linkForeground}
                                onMouseDown={() => openHostTarget(entry.url, "url", () => setMessage("Could not open pull request"))}
                              >
                                {" " + trimBeforeSlash(entry.linkLabel)}
                              </text>
                            ) : null}
                          </box>
                        </>
                      )}
                    </For>
                  ) : null}
                  {hasMore ? (
                    <text fg={linkForeground} onMouseDown={() => setShowAll((value) => !value)}>
                      {showAll ? "Show fewer PRs" : "Show all " + entries.length + " PRs"}
                    </text>
                  ) : null}
                </box>
              ) : null}
            </box>
          );
        };
        return (
          <box flexDirection="column">
            <text fg={linkForeground} onMouseDown={() => void refresh()}>
              Refresh PR Ledger
            </text>
            {renderActivitySection()}
            {renderLedgerSection()}
            {currentMessage ? <text fg={foreground}>{currentMessage}</text> : null}
            <box flexDirection="column">
              {renderSection(
                "PR Review",
                currentReviewOutput,
                reviewExpanded(),
                setReviewExpanded,
                reviewShowAll(),
                setReviewShowAll,
                "review",
                setReviewOutput,
              )}
              {renderSection(
                "PR Babysit",
                currentBabysitOutput,
                babysitExpanded(),
                setBabysitExpanded,
                babysitShowAll(),
                setBabysitShowAll,
                "babysit",
                setBabysitOutput,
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

/** Resolves distinct repository/path rows from the ledger, local worktrees, and the active Git root.
 * @param {Object} options Plugin command configuration.
 * @param {string} directory Active workspace path.
 * @returns {Promise<{registrations: Array<{repo: string, path: string}>}>} Sorted repository/path rows.
 */
async function readWorkspaceRepoFolders(options, directory) {
  const [registryRaw, worktreeRaw] = await Promise.all([
    runLedger(options, directory, ["repo_list", "--path", directory, "--json"]),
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
  return { registrations: uniqueRepositoryFolders(entries) };
}

/** Reads all open PRs as JSON for recent-repository filtering.
 * @param {Object} options Plugin command configuration.
 * @param {string} directory Active workspace path.
 * @returns {Promise<string>} JSON rows from `list_prs --all --json --cwd`.
 * @throws {Error} If the command fails or exceeds its timeout.
 */
function readRecentPrListing(options, directory) {
  const command = options?.listPrsCommand ?? "list_prs";
  return new Promise((resolve, reject) => {
    execFile(
      command,
      ["--all", "--json", "--cwd"],
      {
        cwd: directory,
        encoding: "utf8",
        env: { ...process.env, NO_COLOR: "1" },
        maxBuffer: LEDGER_MAX_OUTPUT_BYTES,
        timeout: PR_LIST_TIMEOUT_MS,
      },
      (error, stdout) => {
        if (error) {
          reject(new Error("Recent PR listing command failed"));
          return;
        }
        resolve(stdout);
      },
    );
  });
}

/** Returns repos with an open PR updated during the rolling four-week window.
 * @param {string} rawJson JSON rows from `list_prs --all --json --cwd`.
 * @param {number} [now] Current time in milliseconds since the Unix epoch.
 * @returns {Set<string>} Lowercase repository identities updated within the window.
 * @throws {TypeError} If the command output is not a JSON array.
 */
function getRecentlyUpdatedRepos(rawJson, now = Date.now()) {
  let rows;
  try {
    rows = JSON.parse(rawJson);
  } catch {
    throw new TypeError("Recent PR listing must contain valid JSON");
  }
  if (!Array.isArray(rows)) throw new TypeError("Recent PR listing must be a JSON array");

  const cutoff = now - FOUR_WEEKS_IN_MS;
  const repos = new Set();
  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    if (typeof row.repo !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(row.repo)) continue;
    if (typeof row.updatedAt !== "string") continue;
    const updatedAt = Date.parse(row.updatedAt);
    if (!Number.isFinite(updatedAt) || updatedAt < cutoff || updatedAt > now) continue;
    repos.add(row.repo.toLowerCase());
  }
  return repos;
}

/** Deduplicates and sorts repository/path rows for the PR Ledger section.
 * @param {Array<{repo: string, path: string}>} entries Repository/path records.
 * @returns {Array<{repo: string, path: string}>} Unique rows sorted by repository and path.
 */
function uniqueRepositoryFolders(entries) {
  const folders = new Map();
  for (const entry of entries) folders.set(`${entry.repo}\0${entry.path}`, { repo: entry.repo, path: entry.path });
  return [...folders.values()].sort((left, right) => {
    const repoOrder = left.repo < right.repo ? -1 : left.repo > right.repo ? 1 : 0;
    if (repoOrder !== 0) return repoOrder;
    return left.path < right.path ? -1 : left.path > right.path ? 1 : 0;
  });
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

/** Parses one human-readable PR entry and validates its GitHub pull-request URL.
 * @param {string} entry One blank-line-delimited `list_prs` entry.
 * @returns {{title: string, url: string, linkLabel: string}} Title and safe clickable target, or empty link fields.
 */
function parsePrListingEntry(entry) {
  const lines = entry.split(/\r?\n/);
  const urlIndex = lines.findIndex((line) => line.startsWith("https://github.com/"));
  if (urlIndex === -1) return { title: entry, url: "", linkLabel: "" };

  const title = lines.slice(0, urlIndex).join("\n");
  let parsedUrl;
  try {
    parsedUrl = new URL(lines[urlIndex].trim());
  } catch {
    return { title, url: "", linkLabel: "" };
  }
  const pullPath = /^\/([^/]+)\/([^/]+)\/pull\/([1-9][0-9]*)\/?$/.exec(parsedUrl.pathname);
  if (
    parsedUrl.protocol !== "https:" ||
    parsedUrl.hostname !== "github.com" ||
    parsedUrl.username !== "" ||
    parsedUrl.password !== "" ||
    parsedUrl.search !== "" ||
    parsedUrl.hash !== "" ||
    !pullPath
  ) {
    return { title, url: "", linkLabel: "" };
  }
  return { title, url: parsedUrl.href, linkLabel: `${pullPath[1]}/${pullPath[2]}#${pullPath[3]}` };
}

/** Shortens the repository owner while preserving the slash and full repo/PR suffix.
 * @param {string} value Repository and pull-request identity.
 * @param {number} [maxLen=30] Maximum output length.
 * @returns {string} The original or shortened identity.
 */
function trimBeforeSlash(value, maxLen = 30) {
  const ellipsis = "\u2026";
  if (value.length <= maxLen) return value;

  const slashIndex = value.indexOf("/");
  if (slashIndex === -1) return value.slice(0, maxLen - ellipsis.length) + ellipsis;

  const prefix = value.slice(0, slashIndex);
  const suffix = value.slice(slashIndex);
  const keepPrefixLen = maxLen - suffix.length - ellipsis.length;
  if (keepPrefixLen <= 0) return ellipsis + suffix.slice(-(maxLen - ellipsis.length));
  return prefix.slice(0, keepPrefixLen) + ellipsis + suffix;
}

/** Reads active workflow sessions from the shared local ledger.
 * @param {Object} options Plugin command configuration.
 * @param {string} directory Working folder for the bounded command.
 * @returns {Promise<Array<object>>} Validated active sessions and their fixed PR scopes.
 * @throws {Error|TypeError} If the command fails or returns invalid session data.
 */
async function readActivitySessions(options, directory) {
  const output = await runLedger(options, directory, ["activity", "list", "--active", "--json"]);
  return parseActivitySessions(output);
}

/** Reads one bounded PR listing through its existing shell workflow command.
 * @param {string} directory Active workspace path.
 * @param {"review"|"babysit"} workflow Sidebar workflow name.
 * @returns {Promise<string>} Human-readable output with PR target URL lines, scoped to the current folder.
 * @throws {Error} If the command fails or exceeds its timeout.
 */
function readPrList(directory, workflow) {
  if (!Object.hasOwn(PR_LIST_COMMANDS, workflow)) return Promise.reject(new TypeError("Unsupported PR listing workflow"));
  const command = PR_LIST_COMMANDS[workflow];
  const script = `${command} --cwd`;
  return new Promise((resolve, reject) => {
    execFile(
      "bash",
      ["-lc", script, "pr-ledger-sidebar"],
      {
        cwd: directory,
        encoding: "utf8",
        env: { ...process.env, NO_COLOR: "1" },
        maxBuffer: LEDGER_MAX_OUTPUT_BYTES,
        timeout: PR_LIST_TIMEOUT_MS,
      },
      (error, stdout) => {
        if (error) {
          reject(new Error(`${command} command failed`));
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

/** @jsxImportSource @opentui/solid */
// @ts-nocheck
// Sy-managed PR ledger sidebar.

import { execFile } from "child_process";
import { For, createSignal } from "solid-js";
import { Plugin } from "@opencode/plugin/tui";
import { parseLedgerList } from "./model.mjs";

const REFRESH_INTERVAL_MS = 15000;
const LEDGER_TIMEOUT_MS = 8000;
const LEDGER_MAX_OUTPUT_BYTES = 524288;
const MAX_ROWS = 8;

/** Registers a collapsed-by-default PR accordion and refreshes it without blocking rendering. */
export default Plugin.define({
  id: "sy-pr-ledger-sidebar",
  setup(context) {
    const [rows, setRows] = createSignal([]);
    const [message, setMessage] = createSignal("Loading PR ledger");
    const [expanded, setExpanded] = createSignal(false);
    const foreground = context.theme.text.base;
    const linkForeground = context.theme.text.action;
    let disposed = false;

    async function refresh() {
      const location = context.location ?? context.data.location.default();
      const scope = location?.directory;
      if (!scope) {
        setRows([]);
        setMessage("Open a workspace to view its PR ledger");
        return;
      }
      try {
        const output = await readLedger(context.options, scope);
        if (disposed) return;
        const activeRows = parseLedgerList(output, scope);
        setRows(activeRows);
        setMessage(activeRows.length === 0 ? "No active PR work in this PWD scope" : "");
      } catch {
        if (!disposed) setMessage("Ledger unavailable; showing the last successful read");
      }
    }

    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_INTERVAL_MS);
    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [
        {
          id: "sy.pr-ledger.toggle",
          title: "Toggle PR activity",
          group: "PR ledger",
          palette: true,
          slash: { name: "pr-ledger" },
          enabled: () => true,
          run: () => setExpanded((value) => !value),
        },
      ],
    }));

    const unregister = context.ui.slot({
      append: "sidebar.content",
      render: () => {
        const currentRows = rows();
        const currentMessage = message();
        const isExpanded = expanded();
        const label = (isExpanded ? "▼" : "▶") + " PR activity (" + currentRows.length + ") — click or /pr-ledger to toggle";
        return (
          <box flexDirection="column">
            <box onMouseDown={() => setExpanded((value) => !value)}>
              <text fg={foreground}>{label}</text>
            </box>
            {isExpanded ? (
              <box flexDirection="column">
                {currentMessage ? <text fg={foreground}>{currentMessage}</text> : null}
                <For each={currentRows.slice(0, MAX_ROWS)}>
                  {(row) => (
                    <box flexDirection="column">
                      <box onMouseDown={() => openPrLink(row.url, () => setMessage("Could not open browser; use the PR link below"))}>
                        <text>
                          <a href={row.url} fg={linkForeground}>
                            {row.title}
                          </a>
                        </text>
                      </box>
                      <text fg={foreground}>{"#" + row.number + " · " + row.author + " · " + row.workflow + ": " + row.status}</text>
                      {row.rankReason ? <text fg={foreground}>{row.rankReason}</text> : null}
                      <box onMouseDown={() => openPrLink(row.url, () => setMessage("Could not open browser; use the PR link above"))}>
                        <text>
                          <a href={row.url} fg={linkForeground}>
                            {row.url}
                          </a>
                        </text>
                      </box>
                    </box>
                  )}
                </For>
                {currentRows.length > MAX_ROWS ? <text fg={foreground}>{"+" + (currentRows.length - MAX_ROWS) + " more PRs"}</text> : null}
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

/** Reads active scoped rows through the single SQLite-owning CLI. */
function readLedger(options, scope) {
  const command = options?.ledgerCommand ?? "pr_ledger";
  const root = options?.ledgerRoot ?? process.env.LLM_ROOT_FOLDER;
  if (typeof root !== "string" || root.length === 0) return Promise.reject(new Error("LLM_ROOT_FOLDER is not set"));
  return new Promise((resolve, reject) => {
    execFile(
      command,
      ["list", "--scope", scope, "--active", "--json"],
      {
        cwd: scope,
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

/** @jsxImportSource @opentui/solid */
// @ts-nocheck
// Sy-managed PR ledger sidebar.

import { execFile } from "node:child_process";
import { link, t } from "@opentui/core";
import { For, Show, createSignal } from "solid-js";
import { parseLedgerList } from "./model.mjs";

const REFRESH_INTERVAL_MS = 15000;
const LEDGER_TIMEOUT_MS = 8000;
const LEDGER_MAX_OUTPUT_BYTES = 524288;
const MAX_ROWS = 8;
const ACTIVE_STATUSES = new Set([
  "ranked",
  "reviewing",
  "babysitting",
  "repairing",
  "waiting_ci",
  "needs_user",
  "paused",
]);

/** Registers the PR sidebar and refreshes it without blocking OpenCode's render loop. */
async function tui(api, options) {
  const [rows, setRows] = createSignal([]);
  const [message, setMessage] = createSignal("Loading PR ledger");
  let disposed = false;

  const refresh = async () => {
    const scope = api.state.path.directory;
    if (!scope) {
      setRows([]);
      setMessage("Open a workspace to view its PR ledger");
      return;
    }
    try {
      const output = await readLedger(options?.ledgerCommand, options?.ledgerRoot, scope);
      if (disposed) return;
      const items = parseLedgerList(output, scope);
      setRows(items);
      setMessage(items.length === 0 ? "No active PR work in this PWD scope" : "");
    } catch {
      if (!disposed) setMessage("Ledger unavailable; showing the last successful read");
    }
  };

  void refresh();
  const timer = setInterval(() => void refresh(), REFRESH_INTERVAL_MS);
  api.lifecycle.onDispose(() => {
    disposed = true;
    clearInterval(timer);
  });

  api.slots.register({
    order: 100,
    slots: {
      sidebar_content() {
        return (
          <box flexDirection="column">
            <text>PR activity</text>
            <Show when={message()}>
              <text>{message()}</text>
            </Show>
            <For each={rows().slice(0, MAX_ROWS)}>
              {(row) => (
                <box flexDirection="column">
                  <text content={t`${link(row.url)(row.title)}`} />
                  <text>{"#" + row.number + " · " + row.author + " · " + row.workflow + ": " + row.status}</text>
                  <Show when={row.rankReason}>
                    <text>{row.rankReason}</text>
                  </Show>
                </box>
              )}
            </For>
            <Show when={rows().length > MAX_ROWS}>
              <text>{"+" + (rows().length - MAX_ROWS) + " more PRs"}</text>
            </Show>
          </box>
        );
      },
    },
  });
}

/** Reads active scoped rows through the single SQLite-owning CLI. */
function readLedger(command, root, scope) {
  if (typeof command !== "string" || command.length === 0 || typeof root !== "string" || root.length === 0) {
    return Promise.reject(new TypeError("Ledger plugin settings are missing"));
  }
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

export default { id: "sy-pr-ledger-sidebar", tui };

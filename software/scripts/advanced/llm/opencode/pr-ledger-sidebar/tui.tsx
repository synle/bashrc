/** @jsxImportSource @opentui/solid */
// @ts-nocheck
// Sy-managed PR ledger sidebar.

import { execFile } from "node:child_process";
import { link, t } from "@opentui/core";
import { For, Show, createSignal, onCleanup, onMount } from "solid-js";
import { Plugin } from "@opencode/plugin/tui";
import { parseLedgerList } from "./model.mjs";

const REFRESH_INTERVAL_MS = 15000;
const LEDGER_TIMEOUT_MS = 8000;
const LEDGER_MAX_OUTPUT_BYTES = 524288;
const MAX_ROWS = 8;

/** Displays active ledger rows for the current OpenCode location. */
function LedgerSection(props) {
  const [rows, setRows] = createSignal([]);
  const [message, setMessage] = createSignal("Loading PR ledger");
  let disposed = false;
  let refreshTimer;

  async function refresh() {
    const directory = props.location?.directory;
    if (!directory) {
      setRows([]);
      setMessage("Open a workspace to view its PR ledger");
      return;
    }
    try {
      const output = await readLedger(props.command, props.root, directory);
      if (disposed) return;
      const items = parseLedgerList(output, directory);
      setRows(items);
      setMessage(items.length === 0 ? "No active PR work in this PWD scope" : "");
    } catch {
      if (!disposed) setMessage("Ledger unavailable; showing the last successful read");
    }
  }

  onMount(() => {
    void refresh();
    refreshTimer = setInterval(() => void refresh(), REFRESH_INTERVAL_MS);
  });
  onCleanup(() => {
    disposed = true;
    if (refreshTimer) clearInterval(refreshTimer);
  });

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

export default Plugin.define({
  id: "sy-pr-ledger-sidebar",
  setup(context) {
    const location = context.location ?? context.data.location.default();
    const command = context.options.ledgerCommand;
    const root = context.options.ledgerRoot;
    return context.ui.slot({
      append: "sidebar.content",
      render: () => <LedgerSection command={command} root={root} location={location} />,
    });
  },
});

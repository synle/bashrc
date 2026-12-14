#!/usr/bin/env node
/** Installed launcher for the shared PR ledger CLI. */

const path = require("path");
const { pathToFileURL } = require("url");

/** Loads the sibling ESM implementation and forwards the CLI arguments. */
async function main() {
  try {
    const source = path.join(__dirname, "pr-ledger.mjs");
    const ledger = await import(pathToFileURL(source).href);
    ledger.main(process.argv.slice(2));
  } catch {
    process.stderr.write(
      `${JSON.stringify({ error: { code: "ledger_load_failed", message: "Could not load the PR ledger CLI", retryable: false } })}\n`,
    );
    process.exitCode = 2;
  }
}

main();

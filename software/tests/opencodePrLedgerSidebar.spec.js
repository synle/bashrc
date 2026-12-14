import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseLedgerList } from "../scripts/advanced/llm/opencode/pr-ledger-sidebar/model.mjs";

const temporaryFolders = [];

function makeScope() {
  const scope = fs.mkdtempSync(path.join(os.tmpdir(), "pr-ledger-sidebar-"));
  temporaryFolders.push(scope);
  return scope;
}

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
});

function row(overrides = {}) {
  return {
    scope: "/workspace/project",
    workflow: "review",
    runId: "run-1",
    url: "https://github.com/acme/widget-store/pull/42",
    title: "Example PR",
    author: "alice",
    repo: "acme/widget-store",
    number: 42,
    status: "reviewing",
    rank: 1,
    rankReason: "Review requested",
    updatedAt: "2026-12-14T20:00:00.000Z",
    ...overrides,
  };
}

describe("OpenCode PR ledger sidebar model", () => {
  it("keeps only active rows for the current canonical PWD scope", () => {
    const scope = makeScope();
    const second = makeScope();
    const canonicalScope = fs.realpathSync(scope);
    const payload = {
      schemaVersion: 1,
      items: [
        row({ scope: canonicalScope, number: 43, rank: 2, url: "https://github.com/acme/widget-store/pull/43" }),
        row({ scope: canonicalScope, number: 46, status: "ranked", url: "https://github.com/acme/widget-store/pull/46" }),
        row({ scope: fs.realpathSync(second), number: 44, url: "https://github.com/acme/widget-store/pull/44" }),
        row({ scope: canonicalScope, number: 45, status: "complete", url: "https://github.com/acme/widget-store/pull/45" }),
      ],
    };
    const actual = parseLedgerList(JSON.stringify(payload), scope);
    expect(actual.map(({ number, status }) => ({ number, status }))).toMatchInlineSnapshot(`
      [
        {
          "number": 43,
          "status": "reviewing",
        },
      ]
    `);
  });

  it("rejects malformed JSON and links that do not match a GitHub PR identity", () => {
    const scope = makeScope();
    const canonicalScope = fs.realpathSync(scope);
    expect(() => parseLedgerList("not-json", scope)).toThrow("valid JSON");
    const externalLink = { schemaVersion: 1, items: [row({ scope: canonicalScope, url: "javascript:alert(1)" })] };
    expect(() => parseLedgerList(JSON.stringify(externalLink), scope)).toThrow("allowed GitHub link");
    const mismatchedPr = {
      schemaVersion: 1,
      items: [row({ scope: canonicalScope, url: "https://github.com/acme/widget-store/pull/43" })],
    };
    expect(() => parseLedgerList(JSON.stringify(mismatchedPr), scope)).toThrow("allowed GitHub PR link");
  });
});

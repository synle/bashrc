import { describe, expect, it } from "vitest";
import { parseGithubRepoRemote, parseLedgerList } from "../scripts/advanced/llm/opencode/pr-ledger-sidebar/model.mjs";

function row(overrides = {}) {
  return {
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
  it("keeps active rows for the exact repository and ignores other repositories", () => {
    const payload = {
      schemaVersion: 2,
      items: [
        row({ number: 43, rank: 2, url: "https://github.com/acme/widget-store/pull/43" }),
        row({ number: 46, status: "ranked", url: "https://github.com/acme/widget-store/pull/46" }),
        row({ repo: "acme/other-store", number: 44, url: "https://github.com/acme/other-store/pull/44" }),
        row({ number: 45, status: "complete", url: "https://github.com/acme/widget-store/pull/45" }),
      ],
    };
    const actual = parseLedgerList(JSON.stringify(payload), "ACME/WIDGET-STORE");
    expect(actual.map(({ number, status }) => ({ number, status }))).toMatchInlineSnapshot(`
      [
        {
          "number": 43,
          "status": "reviewing",
        },
      ]
    `);
  });

  it("parses supported GitHub remotes into full repository identities", () => {
    expect([
      parseGithubRepoRemote("https://github.com/Acme/Widget-Store.git"),
      parseGithubRepoRemote("git@github.com:acme/widget-store.git"),
      parseGithubRepoRemote("ssh://git@github.com/acme/widget-store.git"),
      parseGithubRepoRemote("ssh://org-127256988@github.com:linkedin-multiproduct/tde-insights.git"),
      parseGithubRepoRemote("https://example.com/acme/widget-store.git"),
    ]).toMatchInlineSnapshot(`
      [
        "acme/widget-store",
        "acme/widget-store",
        "acme/widget-store",
        "linkedin-multiproduct/tde-insights",
        undefined,
      ]
    `);
  });

  it("rejects malformed JSON and links that do not match a GitHub PR identity", () => {
    const repo = "acme/widget-store";
    expect(() => parseLedgerList("not-json", repo)).toThrow("valid JSON");
    const externalLink = { schemaVersion: 2, items: [row({ url: "javascript:alert(1)" })] };
    expect(() => parseLedgerList(JSON.stringify(externalLink), repo)).toThrow("allowed GitHub link");
    const mismatchedPr = { schemaVersion: 2, items: [row({ url: "https://github.com/acme/widget-store/pull/43" })] };
    expect(() => parseLedgerList(JSON.stringify(mismatchedPr), repo)).toThrow("allowed GitHub PR link");
  });
});

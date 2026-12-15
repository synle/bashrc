import { describe, expect, it } from "vitest";
import {
  getLedgerRepos,
  parseGithubRepoRemote,
  parseLedgerList,
  parseLedgerLists,
} from "../scripts/advanced/llm/opencode/pr-ledger-sidebar/model.mjs";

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

  it("uses the explicit TDE repository scope only for TDE checkouts", () => {
    expect([getLedgerRepos("LINKEDIN-CONTEXT/TDE-TOOL"), getLedgerRepos("acme/widget-store")]).toMatchInlineSnapshot(`
      [
        [
          "linkedin-context/tde-tool",
          "linkedin-multiproduct/tde-tool-docs",
          "linkedin-multiproduct/tde-tool-ui",
          "linkedin-multiproduct/tde-tool-backend",
          "linkedin-multiproduct/tde-agent",
          "linkedin-multiproduct/tde-grpc-proto-api",
        ],
        [
          "acme/widget-store",
        ],
      ]
    `);
    expect(getLedgerRepos("linkedin-multiproduct/tde-tool-backend")).toEqual(getLedgerRepos("linkedin-context/tde-tool"));
  });

  it("combines active rows from scoped repository results by full identity", () => {
    const tdeToolRepo = "linkedin-context/tde-tool";
    const backendRepo = "linkedin-multiproduct/tde-tool-backend";
    const tdeToolRow = row({
      repo: tdeToolRepo,
      number: 98,
      rank: 2,
      url: "https://github.com/linkedin-context/tde-tool/pull/98",
    });
    const backendRow = row({
      repo: backendRepo,
      number: 4023,
      rank: 1,
      url: "https://github.com/linkedin-multiproduct/tde-tool-backend/pull/4023",
    });
    const actual = parseLedgerLists([
      { repo: tdeToolRepo, raw: JSON.stringify({ schemaVersion: 2, items: [tdeToolRow, backendRow] }) },
      { repo: backendRepo, raw: JSON.stringify({ schemaVersion: 2, items: [backendRow] }) },
    ]);
    expect(actual.map(({ repo, number }) => ({ repo, number }))).toMatchInlineSnapshot(`
      [
        {
          "number": 4023,
          "repo": "linkedin-multiproduct/tde-tool-backend",
        },
        {
          "number": 98,
          "repo": "linkedin-context/tde-tool",
        },
      ]
    `);
  });

  it("rejects malformed multi-repository response bundles", () => {
    expect(() => parseLedgerLists(null)).toThrow("must be an array");
    expect(() => parseLedgerLists([null])).toThrow("repo and raw JSON");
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

import { describe, expect, it } from "vitest";
import {
  formatHomePath,
  getRepositoryPullsUrl,
  parseActivitySessions,
  parseGithubRepoRemote,
  parseRepoFolders,
  parsePrTitleTokens,
  parseWorktreeRepos,
  splitPrListing,
} from "../scripts/advanced/llm/opencode/pr-ledger-sidebar/model.mjs";

describe("OpenCode PR ledger sidebar model", () => {
  it("splits CLI-rendered output into pull-request entries without changing their text", () => {
    const actual = splitPrListing("first PR\nstatus line\n\nsecond PR\r\nstatus line\r\n");
    expect(actual).toEqual(["first PR\nstatus line", "second PR\r\nstatus line"]);
  });

  it("returns no entries for empty output and rejects non-string input", () => {
    expect(splitPrListing(" \n ")).toEqual([]);
    expect(() => splitPrListing(null)).toThrow("must be a string");
  });

  it("leaves titles without a leading reason icon unchanged", () => {
    expect(parsePrTitleTokens("Plain [draft]")).toEqual([{ type: "text", value: "Plain [draft]" }]);
    expect(parsePrTitleTokens("")).toEqual([]);
  });

  it("marks leading status tags by severity and leaves later title tags unchanged", () => {
    const title = String.fromCodePoint(0x1f680) + " [ci_failed] [pr_approved] [ci_wip] [automerged] [feature] Work [draft]";
    const tokens = parsePrTitleTokens(title);
    expect(
      tokens
        .slice(1)
        .filter((token) => token.type === "tag")
        .map(({ value, tone }) => ({ value, tone })),
    ).toMatchInlineSnapshot(`
        [
          {
            "tone": "error",
            "value": "[ci_failed]",
          },
          {
            "tone": "success",
            "value": "[pr_approved]",
          },
          {
            "tone": "warning",
            "value": "[ci_wip]",
          },
          {
            "tone": "warning",
            "value": "[automerged]",
          },
        ]
      `);
    expect(tokens.find((token) => token.type === "tag").displayValue).toBe("[CI_FAILED]\u00b7");
    expect(tokens.at(-1).value).toBe(" [feature] Work [draft]");
    expect(() => parsePrTitleTokens(null)).toThrow("must be a string");
  });

  it("formats paths under home with a tilde and leaves other paths unchanged", () => {
    expect([
      formatHomePath("/Users/example/git/project", "/Users/example"),
      formatHomePath("/Users/example", "/Users/example"),
      formatHomePath("/Users/other/project", "/Users/example"),
      formatHomePath("relative", "/Users/example"),
    ]).toMatchInlineSnapshot(`
      [
        "~/git/project",
        "~",
        "/Users/other/project",
        "relative",
      ]
    `);
  });

  it("builds pull-request list URLs from valid repository identities", () => {
    expect(getRepositoryPullsUrl("acme/widget-store")).toBe("https://github.com/acme/widget-store/pulls");
    expect(() => getRepositoryPullsUrl("invalid/repo/name")).toThrow("OWNER/REPO");
  });

  it("parses supported GitHub remotes into normalized repository identities", () => {
    expect([
      parseGithubRepoRemote("https://github.com/Acme/Widget-Store.git"),
      parseGithubRepoRemote("git@github.com:acme/widget-store.git"),
      parseGithubRepoRemote("ssh://git@github.com/acme/widget-store.git"),
      parseGithubRepoRemote("ssh://org-127256988@github.com:acme/widget-store.git"),
      parseGithubRepoRemote("https://example.com/acme/widget-store.git"),
    ]).toMatchInlineSnapshot(`
      [
        "acme/widget-store",
        "acme/widget-store",
        "acme/widget-store",
        "acme/widget-store",
        undefined,
      ]
    `);
  });

  it("parses activity sessions with fixed PR targets and watch timing", () => {
    const actual = parseActivitySessions(
      JSON.stringify({
        schemaVersion: 4,
        items: [
          {
            sessionId: "session-1",
            workflow: "review",
            status: "parked",
            passNumber: 2,
            dryRun: false,
            reason: "Waiting for user input",
            startedAt: "2026-01-02T03:04:05.000Z",
            updatedAt: "2026-01-02T03:20:00.000Z",
            nextPollAt: "2026-01-02T03:40:00.000Z",
            deadlineAt: "2026-01-02T11:04:05.000Z",
            completedAt: null,
            targets: [{ url: "https://github.com/acme/widget-store/pull/52", repo: "acme/widget-store", number: 52, rank: 1 }],
          },
        ],
      }),
    );

    expect(actual).toMatchInlineSnapshot(`
      [
        {
          "completedAt": null,
          "deadlineAt": "2026-01-02T11:04:05.000Z",
          "dryRun": false,
          "nextPollAt": "2026-01-02T03:40:00.000Z",
          "passNumber": 2,
          "reason": "Waiting for user input",
          "sessionId": "session-1",
          "startedAt": "2026-01-02T03:04:05.000Z",
          "status": "parked",
          "targets": [
            {
              "number": 52,
              "rank": 1,
              "repo": "acme/widget-store",
              "url": "https://github.com/acme/widget-store/pull/52",
            },
          ],
          "updatedAt": "2026-01-02T03:20:00.000Z",
          "workflow": "review",
        },
      ]
    `);
  });

  it("rejects malformed activity sessions and target links", () => {
    const row = {
      sessionId: "session-2",
      workflow: "babysit",
      status: "running",
      passNumber: 1,
      dryRun: false,
      reason: "",
      startedAt: "2026-01-02T03:04:05.000Z",
      updatedAt: "2026-01-02T03:04:05.000Z",
      nextPollAt: null,
      deadlineAt: "2026-01-02T11:04:05.000Z",
      completedAt: null,
      targets: [{ url: "https://github.com/acme/widget-store/pull/53", repo: "acme/widget-store", number: 53, rank: 1 }],
    };
    expect(() => parseActivitySessions(JSON.stringify({ schemaVersion: 3, items: [row] }))).toThrow("schemaVersion 4");
    expect(() => parseActivitySessions(JSON.stringify({ schemaVersion: 4, items: [{ ...row, targets: [{ ...row.targets[0], url: "https://example.com" }] }] }))).toThrow("session target is invalid");
  });

  it("normalizes repository registrations from the local ledger", () => {
    const actual = parseRepoFolders(
      JSON.stringify({
        schemaVersion: 4,
        items: [{ path: "/workspace/widget-store", repo: "Acme/Widget-Store" }],
      }),
    );
    expect(actual).toMatchInlineSnapshot(`
      [
        {
          "path": "/workspace/widget-store",
          "repo": "acme/widget-store",
        },
      ]
    `);
  });

  it("rejects malformed repository registrations", () => {
    expect(() => parseRepoFolders("not-json")).toThrow("valid JSON");
    expect(() => parseRepoFolders(JSON.stringify({ schemaVersion: 3, items: [] }))).toThrow("schemaVersion 4");
    expect(() =>
      parseRepoFolders(JSON.stringify({ schemaVersion: 4, items: [{ path: "../widget-store", repo: "acme/widget-store" }] })),
    ).toThrow("invalid path or repository identity");
  });

  it("finds unique worktree repositories inside the active workspace", () => {
    const actual = parseWorktreeRepos(
      JSON.stringify([
        { worktree_path: "/workspace/zeta", org: "Acme", repo: "Zeta" },
        { worktree_path: "/outside/store", org: "acme", repo: "outside" },
        { worktree_path: "/workspace/alpha", org: "Acme", repo: "Alpha" },
        { worktree_path: "/workspace/alpha", org: "Acme", repo: "Alpha" },
        { worktree_path: "/workspace/ignored", org: "invalid org", repo: "store" },
      ]),
      "/workspace",
    );
    expect(actual).toMatchInlineSnapshot(`
      [
        {
          "path": "/workspace/alpha",
          "repo": "acme/alpha",
        },
        {
          "path": "/workspace/zeta",
          "repo": "acme/zeta",
        },
      ]
    `);
  });

  it("rejects malformed worktree inventories and relative workspace paths", () => {
    expect(() => parseWorktreeRepos("not-json", "/workspace")).toThrow("valid JSON");
    expect(() => parseWorktreeRepos("{}", "/workspace")).toThrow("must be an array");
    expect(() => parseWorktreeRepos("[]", "workspace")).toThrow("must be absolute");
    expect(() => parseWorktreeRepos(JSON.stringify([{ worktree_path: "relative" }]), "/workspace")).toThrow("invalid worktree_path");
  });
});

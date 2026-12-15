import { describe, expect, it } from "vitest";
import {
  formatHomePath,
  getRepositoryPullsUrl,
  parseGithubRepoRemote,
  parseRepoFolders,
  parseWorktreeRepos,
  splitPrListing,
} from "../scripts/advanced/llm/opencode/pr-ledger-sidebar/model.mjs";

describe("OpenCode PR ledger sidebar model", () => {
  it("splits CLI-rendered output into pull-request entries without changing their text", () => {
    const actual = splitPrListing("first PR\nstatus line\n\nsecond PR\r\nstatus line\r\n");
    expect(actual).toMatchInlineSnapshot(`
      [
        "first PR\\nstatus line",
        "second PR\\r\\nstatus line",
      ]
    `);
  });

  it("returns no entries for empty output and rejects non-string input", () => {
    expect(splitPrListing(" \n ")).toEqual([]);
    expect(() => splitPrListing(null)).toThrow("must be a string");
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

  it("normalizes repository registrations from the local ledger", () => {
    const actual = parseRepoFolders(
      JSON.stringify({
        schemaVersion: 3,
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
    expect(() => parseRepoFolders(JSON.stringify({ schemaVersion: 2, items: [] }))).toThrow("schemaVersion 3");
    expect(() =>
      parseRepoFolders(JSON.stringify({ schemaVersion: 3, items: [{ path: "../widget-store", repo: "acme/widget-store" }] })),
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
    expect(() => parseWorktreeRepos(JSON.stringify([{ worktree_path: "relative" }]), "/workspace")).toThrow(
      "invalid worktree_path",
    );
  });
});

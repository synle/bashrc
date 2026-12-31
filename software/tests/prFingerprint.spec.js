/** Offline fixtures for the public PR fingerprint command. */
import { describe, expect, it, vi } from "vitest";
import { runCli } from "../scripts/advanced/llm/pr-ledger.mjs";

/** Synthetic GitHub identity and revisions. */
const REPO = "repos/acme/widgets";
const PULL = `${REPO}/pulls/7`;
const URL = "https://github.com/acme/widgets/pull/7";
const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const TREE = "c".repeat(40);

/** Makes a GitHub GraphQL connection page. @param {object[]} nodes Page members. @param {number} totalCount Connection size. @param {boolean} hasNextPage Whether this page is terminal. @returns {object} Connection page. */
function connection(nodes, totalCount = nodes.length, hasNextPage = false) {
  return { nodes, totalCount, pageInfo: { hasNextPage, endCursor: hasNextPage ? "next" : null } };
}

/** Builds a synthetic PR reply. @param {number} id Numeric ID. @param {string} body Reply text. @returns {object} REST reply. */
function reply(id, body) {
  return {
    id,
    node_id: `comment-${id}`,
    user: { login: "bob" },
    body,
    updated_at: "2026-01-02T00:00:00Z",
    html_url: `${URL}#discussion_r${id}`,
    reactions: { total_count: id === 1 ? 1 : 0 },
    commit_id: HEAD,
    path: "widgets.js",
    line: 5,
  };
}

/** Calls the real command against a synthetic GitHub reader. @param {object} [options] Evidence deltas and failures. @returns {{result:object, read:Function}} Output and recorded invocations. */
function collect(options = {}) {
  let views = 0;
  const read = vi.fn((args) => {
    if (args[0] === "pr") {
      views += 1;
      expect(args.slice(0, 6)).toMatchInlineSnapshot(`
        [
          "pr",
          "view",
          "7",
          "--repo",
          "github.com/acme/widgets",
          "--json",
        ]
      `);
      return {
        number: 7,
        url: URL,
        author: { login: "alice" },
        body: "Intent",
        title: options.title ?? "Add widget",
        state: "OPEN",
        isDraft: false,
        headRefName: "feature",
        headRefOid: views === 2 && options.drift ? TREE : HEAD,
        baseRefName: options.stacked ? "release/parent" : "main",
        baseRefOid: BASE,
        mergeable: "MERGEABLE",
        mergeStateStatus: "BLOCKED",
        reviewDecision: "CHANGES_REQUESTED",
        autoMergeRequest: null,
        changedFiles: 1,
      };
    }
    expect(args).toContain("--hostname");
    expect(args).toContain("github.com");
    if (args[1] === "graphql") {
      const query = args.find((arg) => arg.startsWith("query="));
      if (query.includes("latestOpinionatedReviews")) {
        return [
          {
            data: {
              repository: { pullRequest: { latestOpinionatedReviews: connection([{ id: "review-9", state: "CHANGES_REQUESTED" }]) } },
            },
          },
        ];
      }
      if (query.includes("reviewThreads")) {
        return [
          {
            data: {
              repository: {
                pullRequest: {
                  reviewThreads: connection([
                    {
                      id: "thread-1",
                      isResolved: false,
                      isOutdated: false,
                      path: "widgets.js",
                      line: 5,
                      comments: connection([{ id: "comment-1" }], 2, true),
                    },
                  ]),
                },
              },
            },
          },
        ];
      }
      const first = { data: { node: { comments: connection([{ id: "comment-1" }], 2, true) } } };
      const second = { data: { node: { comments: connection([{ id: "comment-2" }], 2) } } };
      return options.incomplete ? [first] : [first, second];
    }
    const request = args.at(-1);
    const endpoint = request.replace(/[?&]per_page=100$/, "");
    const file = options.migration ? "migrations/versions/002.py" : "widgets.js";
    const results = {
      [REPO]: { default_branch: "main" },
      [`${REPO}/branches/main`]: {
        protected: true,
        protection: { enabled: false },
        commit: { sha: BASE, commit: { tree: { sha: TREE } } },
      },
      [`${REPO}/rules/branches/main`]: [
        [
          {
            type: "required_status_checks",
            parameters: { required_status_checks: [{ context: "build", integration_id: 8 }, { context: "missing" }] },
          },
        ],
      ],
      [`${REPO}/rules/branches/release%2Fparent`]: [[]],
      [`${REPO}/branches/release%2Fparent`]: { protected: false, commit: { sha: BASE } },
      [`${REPO}/pulls?state=open&head=acme%3Arelease%2Fparent`]: [
        [
          {
            number: 8,
            html_url: "https://github.com/acme/widgets/pull/8",
            head: { ref: "release/parent", sha: BASE, repo: { full_name: "acme/widgets" } },
            base: { ref: "main" },
          },
        ],
      ],
      [`${PULL}/reviews`]: [
        [
          {
            id: 9,
            node_id: "review-9",
            user: { login: "bob" },
            state: "CHANGES_REQUESTED",
            commit_id: HEAD,
            submitted_at: "2026-01-02T00:00:00Z",
            body: "Fix the widget",
            html_url: `${URL}#pullrequestreview-9`,
          },
        ],
      ],
      [`${PULL}/requested_reviewers`]: { users: [], teams: [{ id: 10, slug: "owners" }] },
      [`${REPO}/issues/7/comments`]: [[]],
      [`${PULL}/comments`]: [
        [reply(1, "Original"), reply(2, options.reply ?? "Reply")].sort((a, b) => (options.reverse ? b.id - a.id : a.id - b.id)),
      ],
      [`${REPO}/pulls/comments/1/reactions`]: [[{ id: 20, user: { login: options.actor ?? "alice" }, content: "+1" }]],
      [`${REPO}/actions/runs?head_sha=${HEAD}`]: [
        {
          total_count: 1,
          workflow_runs: [
            {
              id: 30,
              head_sha: HEAD,
              name: "CI",
              run_attempt: options.attempt ?? 1,
              status: "completed",
              conclusion: "success",
              html_url: "https://github.com/acme/widgets/actions/runs/30",
            },
          ],
        },
      ],
      [`${REPO}/actions/runs/30/attempts/${options.attempt ?? 1}/jobs`]: [
        {
          total_count: 1,
          jobs: [
            {
              id: 55,
              name: "build",
              status: "completed",
              conclusion: "success",
              check_run_url: "https://api.github.com/repos/acme/widgets/check-runs/31",
            },
          ],
        },
      ],
      [`${REPO}/commits/${HEAD}/check-runs?filter=latest`]: [
        {
          total_count: 1,
          check_runs: [
            {
              id: 31,
              head_sha: HEAD,
              name: "build",
              app: { id: 8 },
              status: "completed",
              conclusion: "success",
              details_url: "https://github.com/acme/widgets/actions/runs/30/job/55",
            },
          ],
        },
      ],
      [`${REPO}/commits/${HEAD}/statuses`]: [
        options.unknownSource ? [{ id: 44, context: "build", creator: { login: "bot" }, state: "success", target_url: null }] : [],
      ],
      [`${PULL}/files`]: [[{ filename: file, status: "added" }]],
      [PULL]: { head: { sha: HEAD, repo: { full_name: "acme/widgets" } } },
      [`${REPO}/git/trees/${TREE}?recursive=1`]: { truncated: false, tree: [{ path: "migrations/versions/001.py", type: "blob" }] },
      [`${REPO}/contents/migrations/versions/001.py?ref=${BASE}`]: {
        type: "file",
        encoding: "base64",
        content: Buffer.from("revision = '001'\ndown_revision = None\n").toString("base64"),
      },
      [`${REPO}/contents/migrations/versions/002.py?ref=${HEAD}`]: {
        type: "file",
        encoding: "base64",
        content: Buffer.from("revision: str = '002'\ndown_revision: str = '001'\n").toString("base64"),
      },
      [`${REPO}/pulls?state=open`]: [[{ id: 7, number: 7 }]],
    };
    if (!Object.hasOwn(results, endpoint) || request.includes(options.fail ?? "does-not-match"))
      throw Object.assign(new Error("untrusted body"), { status: 1 });
    return results[endpoint];
  });
  return { result: runCli(["fingerprint", URL], { readFingerprintGitHub: read }), read };
}

/** Projects category digests for comparison. @param {object} result Fingerprint result. @returns {object} Category digests. */
function digests(result) {
  return Object.fromEntries(Object.entries(result.categories).map(([name, value]) => [name, value.digest]));
}

/** Compares two fixture outputs without coupling to digest implementation. @param {object} options Changed evidence. @returns {string[]} Changed categories. */
function changes(options) {
  const before = digests(collect().result);
  return Object.entries(digests(collect(options).result))
    .filter(([name, digest]) => before[name] !== digest)
    .map(([name]) => name);
}

describe("PR fingerprint evidence", () => {
  it("joins every reply to its thread and reports specific blockers and required checks", () => {
    const { result, read } = collect();
    expect(result.issues).toMatchInlineSnapshot(`[]`);
    expect(result.comparisonIncomplete).toMatchInlineSnapshot(`false`);
    expect(result.categories.threads.evidence.threads[0].commentIds).toMatchInlineSnapshot(`
      [
        "comment-1",
        "comment-2",
      ]
    `);
    expect(result.categories.blockers.evidence.changesRequested[0].reviewer).toMatchInlineSnapshot(`"bob"`);
    expect(result.categories.ci.evidence.required.find(({ context }) => context === "missing").missingOnHead).toMatchInlineSnapshot(`true`);
    expect(result.categories.ci.evidence.checks[0].required).toMatchInlineSnapshot(`true`);
    expect(result.categories.ci.evidence.attempts[0].jobs[0].check_run_url).toMatchInlineSnapshot(
      `"https://api.github.com/repos/acme/widgets/check-runs/31"`,
    );
    expect(read.mock.calls.some(([args]) => args.includes("-f") && args.includes("id=thread-1"))).toBe(true);
  });

  it("scopes a green-to-green rerun to CI", () => {
    expect(changes({ attempt: 2 })).toMatchInlineSnapshot(`
      [
        "ci",
      ]
    `);
  });

  it("scopes an exact title edit to metadata", () => {
    expect(changes({ title: "WIP: Add widget" })).toMatchInlineSnapshot(`
      [
        "metadata",
      ]
    `);
  });

  it("detects a reply edit without changes to counts", () => {
    expect(changes({ reply: "Edited reply" })).toMatchInlineSnapshot(`
      [
        "threads",
      ]
    `);
  });

  it("detects a reaction actor change without changes to counts", () => {
    expect(changes({ actor: "carol" })).toMatchInlineSnapshot(`
      [
        "threads",
      ]
    `);
  });

  it("ignores reordered evidence rows", () => {
    expect(changes({ reverse: true })).toMatchInlineSnapshot(`[]`);
  });

  it("rejects an incomplete nested page without claiming thread equality", () => {
    const { result } = collect({ incomplete: true });
    expect(result.comparisonIncomplete).toMatchInlineSnapshot(`true`);
    expect(result.categories).not.toHaveProperty("threads");
    expect(result.issues).toMatchInlineSnapshot(`
      [
        {
          "category": "threads",
          "code": "incomplete_evidence",
        },
      ]
    `);
  });

  it("marks an unresolved check source incomplete", () => {
    const { result } = collect({ unknownSource: true });
    expect(result.comparisonIncomplete).toMatchInlineSnapshot(`true`);
    expect(result.issues[0].code).toMatchInlineSnapshot(`"required_check_source_unverified"`);
  });

  it("reports failed reads without leaking raw stderr or treating them as empty", () => {
    const { result } = collect({ fail: "/reviews" });
    expect(result.comparisonIncomplete).toMatchInlineSnapshot(`true`);
    expect(result.categories).not.toHaveProperty("reviews");
    expect(JSON.stringify(result)).not.toContain("untrusted body");
    expect(result.issues[0].code).toMatchInlineSnapshot(`"github_read_failed"`);
  });

  it("discards all digests after head drift", () => {
    const { result } = collect({ drift: true });
    expect(result.comparisonIncomplete).toMatchInlineSnapshot(`true`);
    expect(result.categories).toMatchInlineSnapshot(`{}`);
    expect(result.issues[0].code).toMatchInlineSnapshot(`"pr_changed_during_collection"`);
  });

  it("tracks the live floor and ancestor revision on a stacked branch", () => {
    const { result } = collect({ stacked: true });
    expect(result.issues).toMatchInlineSnapshot(`[]`);
    expect(result.categories.ancestry.evidence.floor.branch).toMatchInlineSnapshot(`"main"`);
    expect(result.categories.ancestry.evidence.ancestors[0].headSha).toBe(BASE);
  });

  it("derives migration heads and parent evidence from pinned revisions", () => {
    const { result } = collect({ migration: true });
    expect(result.issues).toMatchInlineSnapshot(`[]`);
    expect(result.categories.migrations.evidence).toMatchInlineSnapshot(`
      {
        "applicable": true,
        "competing": [],
        "defaultBranch": "main",
        "heads": [
          {
            "folder": "migrations/versions",
            "heads": [
              "001",
            ],
          },
        ],
        "revisions": [
          {
            "filename": "migrations/versions/002.py",
            "parents": [
              "001",
            ],
            "revision": "002",
          },
        ],
      }
    `);
  });
});

import { describe, it, expect } from "vitest";
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

/** Repository root used to launch the standalone CLI under test. */
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** Production PR-list CLI path. */
const CLI_PATH = path.join(ROOT_DIR, "software/scripts/git.pr_list.cjs");
/** Fake GitHub CLI that records requests and serves deterministic fixture data. */
const GH_STUB = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_GH_LOG"
case "$1" in
  --version) printf '%s\\n' 'gh version test'; exit 0 ;;
  api)
    if [ "$2" = user ]; then printf '%s\\n' "$FAKE_GH_LOGIN"; exit 0; fi
    if [ "$FAKE_GH_RATE_LIMIT" = graphql ]; then
      printf '%s\\n' 'API rate limit exceeded' >&2
      exit 1
    fi
    _number=""
    for _arg in "$@"; do case "$_arg" in number=*) _number=$(printf '%s' "$_arg" | command cut -d= -f2-) ;; esac; done
    command cat "$FAKE_GH_PR_DIR/$_number.json"
    exit $?
    ;;
  search)
    if [ "$FAKE_GH_RATE_LIMIT" = 1 ]; then
      printf '%s\\n' 'GraphQL: API rate limit already exceeded' >&2
      exit 1
    fi
    command cat "$FAKE_GH_SEARCH_JSON"
    exit $?
    ;;
esac
exit 2
`;

/** Build one valid GraphQL pull-request envelope for the fake GitHub CLI.
 * @returns {object} GraphQL response fixture.
 */
function pullRequest() {
  return {
    data: {
      repository: {
        pullRequest: {
          url: "https://github.com/acme/api/pull/42",
          number: 42,
          title: "Retry token refresh",
          isDraft: false,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-02T00:00:00Z",
          mergeable: "MERGEABLE",
          mergeStateStatus: "CLEAN",
          headRefName: "alice/retry-token-refresh",
          baseRefName: "main",
          author: { login: "alice" },
          repository: { nameWithOwner: "acme/api" },
          reviewDecision: "REVIEW_REQUIRED",
          reviewThreads: { nodes: [] },
          commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS", contexts: { nodes: [] } } } }] },
        },
      },
    },
  };
}

/** Run the CLI with reusable fixture files and an isolated result cache.
 * @param {string} work Temporary fixture folder.
 * @param {{env?:Record<string,string>}} [options] Environment overrides for the fake GitHub CLI.
 * @returns {{status:number,stdout:string,stderr:string,calls:string[]}} Process result and captured GitHub calls.
 */
function runCli(work, options = {}) {
  const bin = path.join(work, "bin");
  const prFolder = path.join(work, "prs");
  const searchFile = path.join(work, "search.json");
  const logFile = path.join(work, "gh.log");
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(prFolder, { recursive: true });
  fs.writeFileSync(path.join(bin, "gh"), GH_STUB, { mode: 0o755 });
  fs.writeFileSync(path.join(prFolder, "42.json"), JSON.stringify(pullRequest()));
  fs.writeFileSync(
    searchFile,
    JSON.stringify([{ number: 42, repository: { nameWithOwner: "acme/api" }, url: "https://github.com/acme/api/pull/42" }]),
  );
  if (!fs.existsSync(logFile)) fs.writeFileSync(logFile, "");

  let status = 0;
  let stdout = "";
  const stderrFile = path.join(work, "stderr.log");
  const stderrFd = fs.openSync(stderrFile, "w");
  try {
    stdout = execFileSync(process.execPath, [CLI_PATH, "--me=1", "--json", "acme/api"], {
      encoding: "utf8",
      cwd: work,
      env: {
        ...process.env,
        NO_COLOR: "1",
        PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        BASHRC_PR_LIST_CACHE_DIR: path.join(work, "cache"),
        FAKE_GH_LOGIN: "viewer",
        FAKE_GH_LOG: logFile,
        FAKE_GH_PR_DIR: prFolder,
        FAKE_GH_SEARCH_JSON: searchFile,
        ...options.env,
      },
      stdio: ["ignore", "pipe", stderrFd],
    });
  } catch (error) {
    status = error.status ?? 1;
    stdout = error.stdout?.toString() ?? "";
  } finally {
    fs.closeSync(stderrFd);
  }
  const stderr = fs.readFileSync(stderrFile, "utf8");
  return { status, stdout, stderr, calls: fs.readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean) };
}

describe("list_prs local cache", () => {
  it("reuses a fresh result without repeating search or GraphQL requests", () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "list-prs-cache-"));
    try {
      const first = runCli(work);
      const firstCalls = first.calls.length;
      const second = runCli(work);
      expect(first.status).toBe(0);
      expect(second.status).toBe(0);
      expect(second.stdout).toBe(first.stdout);
      expect(second.calls.slice(firstCalls)).toEqual(["--version", "api user --jq .login"]);
      expect(second.stderr).toContain("using PR cache");
      const cacheDir = path.join(work, "cache");
      const cacheFile = path.join(cacheDir, fs.readdirSync(cacheDir)[0]);
      expect(fs.statSync(cacheDir).mode & 0o777).toBe(0o700);
      expect(fs.statSync(cacheFile).mode & 0o777).toBe(0o600);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  });

  it("does not reuse cached private PR data after the active account changes", () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "list-prs-cache-"));
    try {
      const first = runCli(work);
      const second = runCli(work, { env: { FAKE_GH_LOGIN: "another-viewer" } });
      expect(second.status).toBe(0);
      expect(second.stderr).not.toContain("using PR cache");
      expect(second.calls.slice(first.calls.length)).toContain(
        "search prs --author=@me --state=open --limit=1000 --repo acme/api --json number,repository,url",
      );
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  });

  it("uses an expired cached result when GitHub reports a rate limit", () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "list-prs-cache-"));
    try {
      const first = runCli(work);
      const cacheDir = path.join(work, "cache");
      const cacheFile = path.join(cacheDir, fs.readdirSync(cacheDir)[0]);
      const entry = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
      entry.fetchedAt = Date.now() - 61_000;
      fs.writeFileSync(cacheFile, JSON.stringify(entry));

      const fallback = runCli(work, { env: { FAKE_GH_RATE_LIMIT: "1" } });
      expect(fallback.status).toBe(0);
      expect(fallback.stdout).toBe(first.stdout);
      expect(fallback.stderr).toContain("GitHub rate limit reached; using cached PR data");
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  });

  it("uses the cached result when GraphQL hits a rate limit", () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "list-prs-cache-"));
    try {
      const first = runCli(work);
      const cacheDir = path.join(work, "cache");
      const cacheFile = path.join(cacheDir, fs.readdirSync(cacheDir)[0]);
      const entry = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
      entry.fetchedAt = Date.now() - 61_000;
      fs.writeFileSync(cacheFile, JSON.stringify(entry));

      const fallback = runCli(work, { env: { FAKE_GH_RATE_LIMIT: "graphql" } });
      expect(fallback.status).toBe(0);
      expect(fallback.stdout).toBe(first.stdout);
      expect(fallback.stderr).toContain("GitHub rate limit reached; using cached PR data");
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  });

  it("fails clearly when a rate limit occurs before any cache exists", () => {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "list-prs-cache-"));
    try {
      const result = runCli(work, { env: { FAKE_GH_RATE_LIMIT: "1" } });
      expect(result.status).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain("GitHub search failed");
      expect(result.stderr).toContain("API rate limit already exceeded");
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  });
});

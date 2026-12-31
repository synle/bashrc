/** Exercise snapshot automation's patch and publication contracts with private Git fixtures. */
import { afterEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { spawnSync, execFileSync } from "child_process";
import { parse } from "yaml";

/** All-test snapshot workflow shares the stable-branch publication contract. */
const TEST_SNAPSHOT_WORKFLOW = parse(fs.readFileSync(".github/workflows/reset-test-snapshots-pr.yml", "utf8"));
/** Scheduled host-mapping workflow shares the automated PR title contract. */
const HOST_MAPPINGS_WORKFLOW = parse(fs.readFileSync(".github/workflows/format-and-build-host-mappings-pr.yml", "utf8"));
/** Small generated mapping fixture used to verify publish filtering. */
const HOST_MAPPING_BASELINE = [
  "// AUTO-GENERATED - DO NOT EDIT [2026-12-29]",
  "// Generated host mappings.",
  "host-a.example",
  "host-b.example",
  "host-c.example",
  "host-d.example",
  "host-e.example",
].join("\n");
/** Private fixture roots owned by this spec. @type {string[]} */
const roots = [];
/** Real Git commands use no host configuration or hooks. */
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: "1", BASH_ENV: os.devNull };
/** Publication shell records GitHub CLI arguments and returns a fixture PR URL. */
const GH_STUB = `function date() { printf '%s\\n' '2026-12-23 12:21 PST'; }
function gh() {
  printf '%s\\n' "$@" >> "$RUNNER_TEMP/gh-args"
  if [ "$1" = api ] && [ "$2" = --paginate ]; then
    case "$3" in
      */.github/workflows/*) printf '%s\\n' 'gh: Not Found (HTTP 404)' >&2; return 1 ;;
    esac
    return 0
  fi
  if [ "$1" = pr ] && [ "$2" = list ]; then
    printf '%s' "\${CLEANUP_PR_NUMBERS:-\${EXISTING_PR_URL:-}}"
    return 0
  fi
  if [ "\${FAIL_PR:-0}" = 1 ]; then return 1; fi
  if [ "$1" = pr ] && [ "$2" = edit ]; then return 0; fi
  printf '%s\\n' 'https://example.invalid/pull/1'
}
`;

/**
 * Execute native Git against one isolated repository.
 * @param {string} folder - Fixture repository.
 * @param {...string} args - Git arguments.
 * @returns {string} Trimmed stdout; throws on command failure or timeout.
 */
function git(folder, ...args) {
  return execFileSync("git", args, { cwd: folder, env: GIT_ENV, encoding: "utf8", timeout: 5000 }).trim();
}

/**
 * Create a private repository and bare push destination with root and nested specs.
 * @param {string} base - Default branch name.
 * @returns {{folder: string, remote: string, env: object}} Fixture paths and workflow environment.
 * @throws {Error} When fixture Git setup fails.
 */
function fixture(base = "main") {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "snapshot-workflow-"));
  roots.push(folder);
  const remote = path.join(folder, "remote.git");
  git(folder, "init", "-q", "-b", base);
  git(folder, "config", "user.name", "Fixture");
  git(folder, "config", "user.email", "fixture@example.invalid");
  fs.mkdirSync(path.join(folder, "software/tests/integration"), { recursive: true });
  fs.writeFileSync(path.join(folder, "software/tests/root.spec.js"), "old root\n");
  fs.writeFileSync(path.join(folder, "software/tests/integration/nested.spec.js"), "old nested\n");
  fs.writeFileSync(path.join(folder, "README.md"), "unchanged\n");
  fs.mkdirSync(path.join(folder, "software/metadata"), { recursive: true });
  fs.writeFileSync(path.join(folder, "software/metadata/hosts-blocked-manual.config.generated"), `${HOST_MAPPING_BASELINE}\n`);
  git(folder, "add", "software", "README.md");
  git(folder, "commit", "-qm", "Base");
  git(folder, "init", "-q", "--bare", remote);
  git(folder, "remote", "add", "origin", remote);
  git(folder, "push", "-u", "origin", base);
  fs.writeFileSync(path.join(folder, "summary"), "");
  return {
    folder,
    remote,
    env: {
      ...GIT_ENV,
      RUNNER_TEMP: folder,
      GITHUB_OUTPUT: path.join(folder, "outputs"),
      GITHUB_STEP_SUMMARY: path.join(folder, "summary"),
      GITHUB_RUN_ID: "123",
      GITHUB_RUN_ATTEMPT: "2",
      DEFAULT_BRANCH: base,
      GH_REPO: "acme/widget-store",
    },
  };
}

/**
 * Run a workflow step with GitHub Actions' fail-fast shell semantics.
 * @param {object} data - Private fixture.
 * @param {string} script - Parsed workflow command.
 * @returns {import("child_process").SpawnSyncReturns<string>} Status and captured output.
 */
function run(data, script) {
  return spawnSync("/bin/bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", GH_STUB + script], {
    cwd: data.folder,
    env: data.env,
    encoding: "utf8",
    timeout: 20000,
  });
}

afterEach(() => {
  roots.splice(0).forEach((folder) => fs.rmSync(folder, { recursive: true, force: true }));
});

describe("snapshot refresh automation", () => {
  it("runs snapshot refresh on schedule or dispatch and publishes changed specs", () => {
    expect(TEST_SNAPSHOT_WORKFLOW.on.workflow_dispatch).toBeNull();
    expect(TEST_SNAPSHOT_WORKFLOW.on.schedule.map(({ cron }) => cron)).toMatchInlineSnapshot(`
      [
        "0 19 * * *",
        "0 2 * * *",
      ]
    `);
    expect(TEST_SNAPSHOT_WORKFLOW.concurrency.group).toContain("'scheduled-manual'");
    expect(TEST_SNAPSHOT_WORKFLOW.concurrency.group).toContain("github.run_id");
    expect(TEST_SNAPSHOT_WORKFLOW.concurrency["cancel-in-progress"]).toBe(true);
    expect(TEST_SNAPSHOT_WORKFLOW.jobs.refresh.if.replace(/\s+/g, " ")).toBe(
      "github.ref == format('refs/heads/{0}', github.event.repository.default_branch)",
    );
    expect(TEST_SNAPSHOT_WORKFLOW.permissions).toMatchInlineSnapshot(`
      {
        "contents": "read",
      }
    `);
    expect(TEST_SNAPSHOT_WORKFLOW.jobs.publish.permissions).toMatchInlineSnapshot(`
      {
        "contents": "write",
        "pull-requests": "write",
      }
    `);
    expect(TEST_SNAPSHOT_WORKFLOW.jobs.publish.needs).toMatchInlineSnapshot(`"refresh"`);
    expect(TEST_SNAPSHOT_WORKFLOW.jobs.publish.if).toMatchInlineSnapshot(`"needs.refresh.outputs.changed == 'true'"`);
    expect(TEST_SNAPSHOT_WORKFLOW.jobs.refresh.steps.find((step) => step.name === "Reset all test snapshots").run).toMatchInlineSnapshot(
      `"make resetTestSnapshots"`,
    );
    expect(TEST_SNAPSHOT_WORKFLOW.jobs.publish.steps.at(-1).run).toContain("branch='automation/test-snapshots'");
    expect(TEST_SNAPSHOT_WORKFLOW.jobs.publish.steps.at(-1).run).toContain("gh pr edit");
  });

  it("cleans only each workflow's own generated branch and open PRs", () => {
    const cleanups = [
      [TEST_SNAPSHOT_WORKFLOW, "automation/test-snapshots"],
      [HOST_MAPPINGS_WORKFLOW, "automation/format-host-mappings"],
    ];

    cleanups.forEach(([workflow, branch]) => {
      const data = fixture();
      git(data.folder, "push", "origin", `main:refs/heads/${branch}`);
      git(data.folder, "push", "origin", "main:refs/heads/automation/unrelated");
      data.env.CLEANUP_PR_NUMBERS = "42\n43";
      const cleanup = workflow.jobs.cleanup.steps.find((step) => step.name.startsWith("Close previous"));
      const result = run(data, cleanup.run);

      expect(result.status).toBe(0);
      expect(git(data.folder, "ls-remote", "--heads", "origin", `refs/heads/${branch}`)).toBe("");
      expect(git(data.folder, "ls-remote", "--heads", "origin", "refs/heads/automation/unrelated")).not.toBe("");
      const ghArgs = fs.readFileSync(path.join(data.folder, "gh-args"), "utf8");
      expect(ghArgs).toContain(`--head\nacme/widget-store:${branch}`);
      expect(ghArgs).toContain("close\n42");
      expect(ghArgs).toContain("close\n43");
    });
  });

  it.each([
    ["test-snapshot", TEST_SNAPSHOT_WORKFLOW, "reset-test-snapshots-pr.yml", "automation/test-snapshots"],
    ["host-mapping", HOST_MAPPINGS_WORKFLOW, "format-and-build-host-mappings-pr.yml", "automation/format-host-mappings"],
  ])("continues $name cleanup when no previous runs, PRs, or branch exist", (_name, workflow, workflowFile, branch) => {
    const data = fixture();
    const cancel = workflow.jobs.cleanup.steps.find((step) => step.name.startsWith("Cancel previous"));
    data.env.WORKFLOW_FILE = cancel.env.WORKFLOW_FILE;
    const close = workflow.jobs.cleanup.steps.find((step) => step.name.startsWith("Close previous"));
    const result = run(data, `${cancel.run}\n${close.run}`);

    expect(result.status, result.stderr).toBe(0);
    const ghArgs = fs.readFileSync(path.join(data.folder, "gh-args"), "utf8");
    expect(ghArgs).toContain(`repos/acme/widget-store/actions/workflows/${workflowFile}/runs?per_page=100&status=queued`);
    expect(ghArgs).toContain(`repos/acme/widget-store/actions/workflows/${workflowFile}/runs?per_page=100&status=in_progress`);
    expect(ghArgs).toContain("pr\nlist");
    expect(git(data.folder, "ls-remote", "--heads", "origin", `refs/heads/${branch}`)).toBe("");
  });

  it("parses every workflow shell step under the oldest supported Bash", () => {
    const workflows = [TEST_SNAPSHOT_WORKFLOW, HOST_MAPPINGS_WORKFLOW];
    const scripts = workflows.flatMap((workflow) =>
      Object.values(workflow.jobs).flatMap((job) => job.steps.filter((step) => step.run).map((step) => step.run)),
    );
    scripts.forEach((script) => {
      const result = spawnSync("/bin/bash", ["-n"], { input: script, encoding: "utf8", env: GIT_ENV });
      expect({ status: result.status, stderr: result.stderr }).toMatchInlineSnapshot(`
        {
          "status": 0,
          "stderr": "",
        }
      `);
    });
  });

  it("publishes host-mapping updates with the automated PST title", () => {
    const data = fixture();
    fs.writeFileSync(path.join(data.folder, "README.md"), "generated mapping\n");
    const patch = git(data.folder, "diff", "--binary");
    fs.writeFileSync(path.join(data.folder, "format-host-mappings.patch"), `${patch}\n`);
    git(data.folder, "restore", "README.md");

    const result = run(data, HOST_MAPPINGS_WORKFLOW.jobs.publish.steps.at(-1).run);

    expect(result.status).toBe(0);
    expect(fs.readFileSync(path.join(data.folder, "gh-args"), "utf8")).toContain(
      "[automated] Refresh formatting and host mappings [2026-12-23 12:21 PST]",
    );
  });

  it("omits below-threshold host-file changes but keeps unrelated generated updates", () => {
    const data = fixture();
    const hostPath = "software/metadata/hosts-blocked-manual.config.generated";
    fs.writeFileSync(path.join(data.folder, hostPath), `${HOST_MAPPING_BASELINE.replace("2026-12-29", "2026-12-31")}\n`);
    fs.writeFileSync(path.join(data.folder, "software/tests/root.spec.js"), "small snapshot update\n");
    const patch = git(data.folder, "diff", "--binary");
    fs.writeFileSync(path.join(data.folder, "format-host-mappings.patch"), `${patch}\n`);
    git(data.folder, "restore", "software");

    const result = run(data, HOST_MAPPINGS_WORKFLOW.jobs.publish.steps.at(-1).run);

    expect(result.status, result.stderr).toBe(0);
    expect(git(data.remote, "show", `automation/format-host-mappings:${hostPath}`)).toContain("2026-12-29");
    expect(git(data.remote, "show", "automation/format-host-mappings:software/tests/root.spec.js")).toBe("small snapshot update");
    expect(fs.readFileSync(path.join(data.folder, "summary"), "utf8")).toContain("hosts-blocked-manual.config.generated");
  });

  it("keeps host-file changes at the five-line threshold", () => {
    const data = fixture();
    const hostPath = "software/metadata/hosts-blocked-manual.config.generated";
    fs.writeFileSync(
      path.join(data.folder, hostPath),
      `${HOST_MAPPING_BASELINE.replace("host-c.example\nhost-d.example", "host-new-1.example\nhost-new-2.example\nhost-new-3.example")}\n`,
    );
    const changedLines = git(data.folder, "diff", "--numstat", "--", hostPath);
    expect(changedLines).toBe(`3\t2\t${hostPath}`);
    const patch = git(data.folder, "diff", "--binary", "--", hostPath);
    fs.writeFileSync(path.join(data.folder, "format-host-mappings.patch"), `${patch}\n`);
    git(data.folder, "restore", "software");

    const result = run(data, HOST_MAPPINGS_WORKFLOW.jobs.publish.steps.at(-1).run);

    expect(result.status, result.stderr).toBe(0);
    expect(git(data.remote, "show", `automation/format-host-mappings:${hostPath}`)).toContain("host-new-3.example");
  });

  it("does not publish when only below-threshold host-file changes remain", () => {
    const data = fixture();
    const hostPath = "software/metadata/hosts-blocked-manual.config.generated";
    fs.writeFileSync(path.join(data.folder, hostPath), `${HOST_MAPPING_BASELINE.replace("2026-12-29", "2026-12-31")}\n`);
    const patch = git(data.folder, "diff", "--binary", "--", hostPath);
    fs.writeFileSync(path.join(data.folder, "format-host-mappings.patch"), `${patch}\n`);
    git(data.folder, "restore", "software");

    const result = run(data, HOST_MAPPINGS_WORKFLOW.jobs.publish.steps.at(-1).run);

    expect(result.status, result.stderr).toBe(0);
    expect(git(data.remote, "for-each-ref", "--format=%(refname)", "refs/heads/automation/")).toBe("");
    expect(fs.existsSync(path.join(data.folder, "gh-args"))).toBe(false);
    expect(fs.readFileSync(path.join(data.folder, "summary"), "utf8")).toContain("No generated changes");
  });

  it.each(["main", "master"])("publishes root and nested test snapshot changes against %s without unrelated files", (base) => {
    const data = fixture(base);
    fs.writeFileSync(path.join(data.folder, "software/tests/root.spec.js"), "new root\n");
    fs.writeFileSync(path.join(data.folder, "software/tests/integration/nested.spec.js"), "new nested\n");
    fs.writeFileSync(path.join(data.folder, "README.md"), "unrelated\n");
    const patchStep = TEST_SNAPSHOT_WORKFLOW.jobs.refresh.steps.find((step) => step.id === "patch");
    expect(run(data, patchStep.run).status).toMatchInlineSnapshot(`0`);
    expect(fs.readFileSync(path.join(data.folder, "outputs"), "utf8")).toContain("changed=true\n");
    git(data.folder, "restore", "software", "README.md");
    const publish = TEST_SNAPSHOT_WORKFLOW.jobs.publish.steps.at(-1).run;
    const result = run(data, publish);
    expect({ status: result.status, stderr: result.stderr.includes("fatal:") }).toMatchInlineSnapshot(`
      {
        "status": 0,
        "stderr": false,
      }
    `);
    expect(git(data.remote, "show", "automation/test-snapshots:software/tests/root.spec.js")).toMatchInlineSnapshot(`"new root"`);
    expect(git(data.remote, "show", "automation/test-snapshots:software/tests/integration/nested.spec.js")).toMatchInlineSnapshot(
      `"new nested"`,
    );
    expect(git(data.remote, "show", "automation/test-snapshots:README.md")).toMatchInlineSnapshot(`"unchanged"`);
    const ghArgs = fs.readFileSync(path.join(data.folder, "gh-args"), "utf8");
    expect(ghArgs).toContain(`--base\n${base}\n--head\nautomation/test-snapshots\n`);
    expect(ghArgs).toContain("[automated] Refresh test snapshots [2026-12-23 12:21 PST]");
    expect(fs.readFileSync(path.join(data.folder, "summary"), "utf8")).toBe("Pull request: https://example.invalid/pull/1\n");
  });

  it("publishes on the test-snapshot branch and updates its open pull request", () => {
    const data = fixture();
    fs.writeFileSync(path.join(data.folder, "software/tests/root.spec.js"), "new root\n");
    const patch = git(data.folder, "diff", "--binary", "--", "software/tests/root.spec.js");
    fs.writeFileSync(path.join(data.folder, "test-snapshots.patch"), `${patch}\n`);
    git(data.folder, "restore", "software");
    data.env.RESET_OUTCOME = "success";
    data.env.VERIFY_OUTCOME = "success";

    const publish = TEST_SNAPSHOT_WORKFLOW.jobs.publish.steps.at(-1).run;
    expect(run(data, publish).status).toMatchInlineSnapshot(`0`);
    expect(fs.readFileSync(path.join(data.folder, "gh-args"), "utf8")).toContain(
      "[automated] Refresh test snapshots [2026-12-23 12:21 PST]",
    );
    fs.writeFileSync(path.join(data.folder, "gh-args"), "");
    data.env.EXISTING_PR_URL = "https://example.invalid/pull/42";
    expect(run(data, publish).status).toMatchInlineSnapshot(`0`);

    expect(git(data.remote, "for-each-ref", "--format=%(refname)", "refs/heads/automation/")).toMatchInlineSnapshot(
      `"refs/heads/automation/test-snapshots"`,
    );
    const ghArgs = fs.readFileSync(path.join(data.folder, "gh-args"), "utf8");
    expect(ghArgs).toContain("edit");
    expect(ghArgs).not.toContain("create");
    expect(ghArgs).toContain("[automated] Refresh test snapshots [2026-12-23 12:21 PST]");
    expect(fs.readFileSync(path.join(data.folder, "summary"), "utf8")).toContain("Pull request: https://example.invalid/pull/42");
  });

  it("marks no changes without a publication artifact", () => {
    const data = fixture();
    const patchStep = TEST_SNAPSHOT_WORKFLOW.jobs.refresh.steps.find((step) => step.id === "patch");
    const result = run(data, patchStep.run);
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(fs.readFileSync(path.join(data.folder, "outputs"), "utf8")).toContain("changed=false\n");
    expect(fs.readFileSync(path.join(data.folder, "test-snapshots.patch"), "utf8")).toMatchInlineSnapshot(`""`);
    expect(git(data.remote, "for-each-ref", "--format=%(refname)", "refs/heads/automation/")).toMatchInlineSnapshot(`""`);
    expect(fs.existsSync(path.join(data.folder, "gh-args"))).toMatchInlineSnapshot(`false`);
  });

  it("stops before push or PR creation when the patch cannot apply", () => {
    const data = fixture();
    fs.writeFileSync(path.join(data.folder, "test-snapshots.patch"), "invalid patch\n");
    const publish = TEST_SNAPSHOT_WORKFLOW.jobs.publish.steps.at(-1).run;
    const result = run(data, publish);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("No valid patches in input");
    expect(git(data.remote, "for-each-ref", "--format=%(refname)", "refs/heads/automation/")).toMatchInlineSnapshot(`""`);
    expect(fs.existsSync(path.join(data.folder, "gh-args"))).toMatchInlineSnapshot(`false`);
    expect(fs.readFileSync(path.join(data.folder, "summary"), "utf8")).toMatchInlineSnapshot(`""`);
  });

  it("reports PR failure while retaining the pushed repair branch", () => {
    const data = fixture();
    fs.writeFileSync(path.join(data.folder, "software/tests/root.spec.js"), "new root\n");
    const patchStep = TEST_SNAPSHOT_WORKFLOW.jobs.refresh.steps.find((step) => step.id === "patch");
    expect(run(data, patchStep.run).status).toMatchInlineSnapshot(`0`);
    git(data.folder, "restore", "software");
    data.env.FAIL_PR = "1";
    const publish = TEST_SNAPSHOT_WORKFLOW.jobs.publish.steps.at(-1).run;
    const result = run(data, publish);
    expect(result.status).toMatchInlineSnapshot(`1`);
    expect(git(data.remote, "show", "automation/test-snapshots:software/tests/root.spec.js")).toMatchInlineSnapshot(`"new root"`);
    expect(fs.readFileSync(path.join(data.folder, "summary"), "utf8")).toMatchInlineSnapshot(`""`);
    expect(fs.existsSync(path.join(data.folder, "test-snapshots-pr.md"))).toMatchInlineSnapshot(`false`);
  });

  it.each([
    ["test-snapshot", TEST_SNAPSHOT_WORKFLOW, "test-snapshots.patch", "automation/test-snapshots"],
    ["host-mapping", HOST_MAPPINGS_WORKFLOW, "format-host-mappings.patch", "automation/format-host-mappings"],
  ])("commits $name updates without co-author trailers", (_name, workflow, patchFile, branch) => {
    const data = fixture();
    fs.writeFileSync(path.join(data.folder, "README.md"), "generated mapping\n");
    const patch = git(data.folder, "diff", "--binary");
    fs.writeFileSync(path.join(data.folder, patchFile), `${patch}\n`);
    git(data.folder, "restore", "README.md");

    const result = run(data, workflow.jobs.publish.steps.at(-1).run);

    expect(result.status, result.stderr).toBe(0);
    expect(git(data.remote, "log", "-1", "--format=%B", branch)).not.toContain("Co-authored-by:");
  });
});

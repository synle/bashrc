/** Regression checks for explicit builds, CI coverage reporting, and doctor marker diagnostics. */
import { afterEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { spawnSync } from "child_process";
import { parse } from "yaml";

/** Repository root used to read the actual tooling sources. */
const REPO_ROOT = path.resolve(__dirname, "../..");
/** Parsed main workflow; tests execute its summary script without GitHub access. */
const workflow = parse(fs.readFileSync(path.join(REPO_ROOT, ".github/workflows/build-main.yml"), "utf8"));
/** Private fixture folders owned by this spec. */
const fixtureFolders = [];

afterEach(() => {
  for (const folder of fixtureFolders.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
});

/** Create an isolated fixture folder; returns its path and registers cleanup. */
function createFixture() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "bashrc-tooling-"));
  fixtureFolders.push(folder);
  return folder;
}

/** Execute a tooling shell fragment in a fixture; returns process status and captured output. */
function runShell(script, folder, env = {}) {
  return spawnSync("/bin/bash", ["--noprofile", "--norc", "-c", script], {
    cwd: folder,
    env: { PATH: process.env.PATH, HOME: folder, BASH_ENV: "/dev/null", ...env },
    encoding: "utf8",
    timeout: 5000,
  });
}

describe("explicit build and CI unit scheduling", () => {
  it("keeps formatting explicit rather than rewriting sources before every build", () => {
    const { scripts } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
    expect(scripts.prebuild).toBeUndefined();
    expect(scripts.build).toMatchInlineSnapshot(`"vite build"`);
    expect(scripts.format).toMatchInlineSnapshot(`"oxfmt --write ."`);
  });

  it("runs the unit suite once with coverage and keeps the other suites", () => {
    const step = workflow.jobs.test.steps.find((entry) => entry.name === "Run Tests and Generate Summary");
    const targets = [...step.run.matchAll(/^\s*run_test_suite "[^"]+" "([^"]+)"/gm)].map((match) => match[1]);
    expect(targets).toMatchInlineSnapshot(`
      [
        "ci_test_coverage",
        "ci_test_profile",
        "ci_test_shellcheck",
        "ci_test_integration",
        "ci_test_buildconfig",
      ]
    `);
    expect(workflow.jobs.test.steps.find((entry) => entry.name === "Upload coverage report").with.path).toMatchInlineSnapshot(
      `"coverage/"`,
    );
  });
});

describe("optional macOS build", () => {
  it("reports cancellation without blocking publish or tests", () => {
    const macBuild = workflow.jobs["build-mac"];
    expect(macBuild["continue-on-error"]).toBe(true);
    expect(macBuild.outputs["job-status"]).toContain("steps.job-status.outputs.status");
    expect(workflow.jobs.publish.if).toContain("!cancelled()");
    expect(workflow.jobs.publish.if).not.toContain("needs.build-mac.result");
    expect(workflow.jobs.publish.if).toContain("needs.prep.result == 'success'");
    expect(workflow.jobs.test.if).toContain("!cancelled()");
    expect(workflow.jobs.test.if).not.toContain("needs.build-mac.result");
    expect(workflow.jobs.test.if).toContain("needs.publish.result == 'success'");

    const folder = createFixture();
    const summaryFile = path.join(folder, "summary.md");
    const warning = workflow.jobs["report-allowed-failures"].steps.find((step) => step.name === "Flag allowed-to-fail build failures");
    const result = runShell(warning.run, folder, {
      ARCH_STATUS: "success",
      DEBIAN_STATUS: "success",
      MAC_STATUS: "cancelled",
      GITHUB_STEP_SUMMARY: summaryFile,
    });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("::warning title=macOS build cancelled::");
    expect(fs.readFileSync(summaryFile, "utf8")).toContain("| macOS | `build-mac` | cancelled |");
  });
});

describe("optional macOS build", () => {
  it("reports cancellation without blocking publish or tests", () => {
    const macBuild = workflow.jobs["build-mac"];
    expect(macBuild["continue-on-error"]).toBe(true);
    expect(macBuild.outputs["job-status"]).toContain("steps.job-status.outputs.status");
    expect(workflow.jobs.publish.if).toContain("!cancelled()");
    expect(workflow.jobs.publish.if).not.toContain("needs.build-mac.result");
    expect(workflow.jobs.publish.if).toContain("needs.prep.result == 'success'");
    expect(workflow.jobs.test.if).toContain("!cancelled()");
    expect(workflow.jobs.test.if).not.toContain("needs.build-mac.result");
    expect(workflow.jobs.test.if).toContain("needs.publish.result == 'success'");

    const folder = createFixture();
    const summaryFile = path.join(folder, "summary.md");
    const warning = workflow.jobs["report-allowed-failures"].steps.find((step) => step.name === "Flag allowed-to-fail build failures");
    const result = runShell(warning.run, folder, {
      ARCH_STATUS: "success",
      DEBIAN_STATUS: "success",
      MAC_STATUS: "cancelled",
      GITHUB_STEP_SUMMARY: summaryFile,
    });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("::warning title=macOS build cancelled::");
    expect(fs.readFileSync(summaryFile, "utf8")).toContain("| macOS | `build-mac` | cancelled |");
  });
});

describe("informational coverage summary", () => {
  it("reports coverage totals without a second threshold gate", () => {
    const folder = createFixture();
    fs.mkdirSync(path.join(folder, "coverage"));
    fs.writeFileSync(
      path.join(folder, "coverage/coverage-summary.json"),
      JSON.stringify({
        total: {
          lines: { pct: 50, covered: 5, total: 10 },
          statements: { pct: 60, covered: 6, total: 10 },
          branches: { pct: 70, covered: 7, total: 10 },
          functions: { pct: 80, covered: 8, total: 10 },
        },
      }),
    );
    const step = workflow.jobs.test.steps.find((entry) => entry.name === "Coverage Summary");
    const summaryFile = path.join(folder, "summary.md");
    const result = runShell(step.run, folder, { GITHUB_STEP_SUMMARY: summaryFile });
    expect(result.status, result.stderr).toMatchInlineSnapshot(`0`);
    const summary = fs.readFileSync(summaryFile, "utf8");
    expect(summary).toContain("| lines | 50.00% (5/10) |");
    expect(summary).toContain("| functions | 80.00% (8/10) |");
    expect(summary).not.toMatch(/Threshold|pass|fail/);
    expect(step.env).toBeUndefined();
  });

  it("reports a missing coverage artifact without claiming coverage passed", () => {
    const folder = createFixture();
    const summaryFile = path.join(folder, "summary.md");
    const step = workflow.jobs.test.steps.find((entry) => entry.name === "Coverage Summary");
    const result = runShell(step.run, folder, { GITHUB_STEP_SUMMARY: summaryFile });
    expect(result.status, result.stderr).toMatchInlineSnapshot(`0`);
    expect(fs.readFileSync(summaryFile, "utf8")).toContain("Coverage report not generated");
  });
});

describe("doctor build-include diagnostics", () => {
  it.each([
    {
      label: "paired",
      content: "# BEGIN software/example.sh\n# END software/example.sh\n",
      status: 0,
      output: "[PASS] run.sh has 1 build-include marker pair(s)",
    },
    {
      label: "unpaired",
      content: "# BEGIN software/example.sh\n",
      status: 1,
      output: "[FAIL] run.sh has mismatched build-include markers (BEGIN=1, END=0)",
    },
    { label: "absent", content: "#!/usr/bin/env bash\n", status: 0, output: "PASS: 0 FAIL: 0" },
  ])("reports $label markers through the real diagnostic block", ({ content, status, output }) => {
    const folder = createFixture();
    fs.writeFileSync(path.join(folder, "run.sh"), content);
    const source = fs.readFileSync(path.join(REPO_ROOT, "software/tools/doctor.sh"), "utf8");
    const helpers = source.slice(source.indexOf("  _pass=0"), source.indexOf("  printf '%s\\n' \"Running diagnostics...\""));
    const start = source.indexOf("  for target_file in run.sh;");
    const end = source.indexOf("  printf '%s\\n' \"\"", start);
    const script = `${helpers}\n${source.slice(start, end)}\nprintf 'PASS: %s FAIL: %s\\n' "$_pass" "$_fail"\n[ "$_fail" -eq 0 ]`;
    const result = runShell(script, folder);
    expect(result.status, result.stderr).toBe(status);
    expect(result.stdout).toContain(output);
    expect(result.stderr).toMatchInlineSnapshot(`""`);
  });

  it("names supported setup commands and the actual formatter", () => {
    const source = fs.readFileSync(path.join(REPO_ROOT, "software/tools/doctor.sh"), "utf8");
    expect(source).not.toMatch(/make setup_local(?:'| --setup)|prettier/i);
    expect(source).toContain("make setup_local_full");
    expect(source).toContain("make setup_local_profile");
    expect(source).toContain("oxfmt");
  });
});

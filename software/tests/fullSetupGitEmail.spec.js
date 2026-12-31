/** Verify common setup does not wait for an optional Git email answer. */
import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

/** Repository root for the real common setup script. */
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** Path to the production common setup script. */
const SETUP_SCRIPT = path.join(ROOT_DIR, "software/scripts/_full-setup.sh");
/** Fixture folders owned by this suite. */
const roots = [];

/** Remove fixture folders created by this suite. */
afterAll(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

/**
 * Extracts the Git-email block from the production setup script.
 * @returns {string} Shell block that checks and reports the configured email.
 */
function extractGitEmailBlock() {
  const source = fs.readFileSync(SETUP_SCRIPT, "utf8");
  const startMarker = '  git_email="$(git config --global user.email 2> /dev/null || true)"';
  const endMarker = "  ################################################################################\n  # ---- SSH Key Setup ----";
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  if (start === -1 || end === -1) throw new Error("could not locate the Git-email setup block");
  return source.slice(start, end);
}

/**
 * Creates a private fake Git executable and isolated call log.
 * @param {{ email?: string }} [options] - Optional email returned by the fake Git command.
 * @returns {{ root: string, log: string, env: NodeJS.ProcessEnv }} Fixture paths and environment.
 */
function createFixture({ email = "" } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "full-setup-git-email-"));
  roots.push(root);
  const bin = path.join(root, "bin");
  const log = path.join(root, "git-calls.log");
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(bin, "git"),
    [
      "#!/bin/sh",
      'printf \'%s\\n\' "$*" >> "$GIT_CALL_LOG"',
      'if [ -n "${FAKE_GIT_EMAIL:-}" ]; then',
      "  printf '%s\\n' \"$FAKE_GIT_EMAIL\"",
      "  exit 0",
      "fi",
      "exit 1",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  return {
    root,
    log,
    env: {
      ...process.env,
      HOME: root,
      PATH: `${bin}:/usr/bin:/bin`,
      BASH_ENV: "",
      ENV: "",
      GIT_CALL_LOG: log,
      FAKE_GIT_EMAIL: email,
    },
  };
}

/**
 * Runs the production Git-email block with isolated Git and no controlling terminal.
 * @param {{ root: string, log: string, env: NodeJS.ProcessEnv }} fixture - Fake Git fixture.
 * @returns {import("child_process").SpawnSyncReturns<string>} The Bash result.
 */
function runGitEmailBlock(fixture) {
  return spawnSync("/bin/bash", ["-c", extractGitEmailBlock()], {
    cwd: fixture.root,
    encoding: "utf8",
    timeout: 10000,
    env: fixture.env,
  });
}

describe("common setup Git email", () => {
  it("continues without prompting when no global email exists", () => {
    const fixture = createFixture();
    const result = runGitEmailBlock(fixture);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe(">> Git email not configured; set it later with git config --global user.email <email>\n");
    expect(fs.readFileSync(fixture.log, "utf8")).toBe("config --global user.email\n");
  });

  it("stays quiet when global email is already configured", () => {
    const fixture = createFixture({ email: "developer@example.invalid" });
    const result = runGitEmailBlock(fixture);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe("");
    expect(fs.readFileSync(fixture.log, "utf8")).toBe("config --global user.email\n");
  });
});

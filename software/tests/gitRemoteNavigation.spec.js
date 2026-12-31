/** Caller-facing checks for GitHub repository navigation helpers. */
import { describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

/** Profile containing GitHub navigation functions. */
const PROFILE = path.resolve("software/scripts/bash-git-helpers.profile.bash");

/**
 * Run a navigation command in an isolated repository with a stubbed browser opener.
 * @param {string} remoteUrl Git origin URL to configure.
 * @param {string} operation Shell command to run after setup.
 * @returns {import("child_process").SpawnSyncReturns<string>} Exit status and captured output.
 * @throws {Error} If fixture setup fails; always removes the owned temporary folder.
 */
function navigate(remoteUrl, operation) {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "git-remote-navigation-")));
  try {
    return spawnSync(
      "/bin/bash",
      [
        "--noprofile",
        "--norc",
        "-c",
        `
      function is_help_arg() { [ "\${1:-}" = --help ]; }
      function open() { printf 'OPEN:%s\\n' "$1"; }
      . "$PROFILE"
      git init -q
      git remote add origin "$REMOTE_URL"
      ${operation}
    `,
      ],
      {
        cwd: folder,
        encoding: "utf8",
        timeout: 5000,
        env: {
          ...process.env,
          HOME: folder,
          PROFILE,
          REMOTE_URL: remoteUrl,
          BASH_ENV: "/dev/null",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_CONFIG_NOSYSTEM: "1",
        },
      },
    );
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

describe("GitHub repository navigation", () => {
  it.each([
    ["git@github.com:acme/api.git", "https://github.com/acme/api"],
    ["ssh://git@github.com/acme/api.git", "https://github.com/acme/api"],
    ["https://github.com/acme/api.git", "https://github.com/acme/api"],
  ])("normalizes %s into the HTTPS repository URL", (remoteUrl, expectedUrl) => {
    const result = navigate(remoteUrl, "repo_remote_url");
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe(`${expectedUrl}\n`);
  });

  it("opens the normalized repository page", () => {
    const result = navigate("git@github.com:acme/api.git", "repo");
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe("https://github.com/acme/api\nOPEN:https://github.com/acme/api\n");
  });

  it("opens the repository pull requests page", () => {
    const result = navigate("git@github.com:acme/api.git", "prs");
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe("https://github.com/acme/api/pulls\nOPEN:https://github.com/acme/api/pulls\n");
  });

  it("opens the branch comparison when gh is unavailable", () => {
    const result = navigate("git@github.com:acme/api.git", "function type() { return 1; }; git checkout -qb feature; pr");
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe(
      "https://github.com/acme/api/compare/feature?expand=1\nOPEN:https://github.com/acme/api/compare/feature?expand=1\n",
    );
  });

  it("fails when no origin remote exists", () => {
    const result = navigate("git@github.com:acme/api.git", "git remote remove origin && repo_remote_url");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Error: no git remote found");
    expect(result.stdout).toBe("");
  });
});

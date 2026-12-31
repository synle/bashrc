/** Exercise the Bash gaming-system guards through real non-interactive shells. */
import { describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import path from "path";
import { fileURLToPath } from "url";

/** Repository root for the shared Bash functions. */
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** Shared Bash functions used by shell installer entrypoints. */
const COMMON_FUNCTIONS = path.join(ROOT_DIR, "software/bootstrap/common-functions.bash");

/**
 * Runs one real Bash guard before a visible continuation marker.
 * @param {"exit_if_game_system"|"exit_if_not_game_system"} guard - Guard to invoke.
 * @param {boolean} isGaming - Gaming-system flag exported to Bash.
 * @returns {import("child_process").SpawnSyncReturns<string>} The Bash result.
 */
function runGuard(guard, isGaming) {
  return spawnSync("/bin/bash", ["-c", `${guard}\nprintf '%s\\n' continued`], {
    cwd: ROOT_DIR,
    encoding: "utf8",
    timeout: 10000,
    env: {
      ...process.env,
      BASH_ENV: COMMON_FUNCTIONS,
      is_system_gaming: isGaming ? "1" : "0",
    },
  });
}

describe("Bash gaming-system guards", () => {
  it("skips general-purpose shell setup on gaming systems", () => {
    const result = runGuard("exit_if_game_system", true);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Skipped: not applicable on gaming systems");
  });

  it("continues general-purpose shell setup on other systems", () => {
    const result = runGuard("exit_if_game_system", false);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe("continued\n");
  });

  it("continues gaming-only shell setup on gaming systems", () => {
    const result = runGuard("exit_if_not_game_system", true);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe("continued\n");
  });

  it("skips gaming-only shell setup on other systems", () => {
    const result = runGuard("exit_if_not_game_system", false);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Skipped: requires a gaming system");
  });
});

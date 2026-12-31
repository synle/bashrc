/** Verifies shared helper behavior in runner and Codespaces startup outputs. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { extractCommonEnvFunction } from "./commonEnvFunction.helpers.js";

/** Checkout root containing the runner, installer, and canonical helper source. */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** Generated runner used to verify persistent helper registration. */
const RUN_SH = readFileSync(path.join(ROOT, "run.sh"), "utf8");
/** Codespaces entry point whose helper extraction is exercised directly. */
const INSTALL_SH = readFileSync(path.join(ROOT, "install.sh"), "utf8");
/** Canonical helper order shared by runner and Codespaces serialization. */
const HELPER_NAMES = ["is_help_arg", "is_truthy", "prompt_yes_no"];
/** Production definitions extracted without running environment detection. */
const DEFINITIONS = HELPER_NAMES.map(extractCommonEnvFunction).join("\n");
/** Exact runner command that writes helper definitions into the common profile. */
const PERSIST_COMMAND = RUN_SH.match(/^declare -f is_help_arg is_truthy prompt_yes_no >> "\$BASH_SYLE_COMMON_PATH"$/m)?.[0];
/** Private HOME fixture used by persistence and Codespaces tests. */
let sandbox;

beforeEach(() => {
  sandbox = mkdtempSync(path.join(os.tmpdir(), "common-env-helpers-"));
});

afterEach(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

/**
 * Invoke prompt_yes_no in the canonical source or serialized profile environment.
 * @param {string} surface - Either source or persisted runner functions.
 * @param {string[]} args - Prompt arguments passed without shell interpolation.
 * @returns {import("child_process").SpawnSyncReturns<string>} Process status and output.
 */
function runPrompt(surface, args) {
  const commonPath = path.join(sandbox, ".bash_syle_common");
  writeFileSync(commonPath, "");
  const command =
    surface === "source"
      ? 'prompt_yes_no "$@"'
      : `${PERSIST_COMMAND}\nBASH_ENV="$BASH_SYLE_COMMON_PATH" /bin/bash --noprofile --norc -c 'prompt_yes_no "$@"' prompt "$@"`;
  return spawnSync("/bin/bash", ["--noprofile", "--norc", "-s", "--", ...args], {
    encoding: "utf8",
    timeout: 5000,
    env: {
      ...process.env,
      BASH_ENV: "/dev/null",
      BASH_SYLE_COMMON_PATH: commonPath,
      HOME: sandbox,
    },
    input: `${DEFINITIONS}\n${command}\n`,
  });
}

/**
 * Invoke prompt_yes_no through a controlling terminal and capture its rendered prompt.
 * @param {string} defaultChoice - Default response used to render the option hint.
 * @param {boolean} [noColor=false] - Whether the child shell disables ANSI styling.
 * @param {string} [reply="y"] - Input sent through the controlling terminal.
 * @returns {{status: number, output: string}} Shell status and terminal output.
 */
function runPromptWithTty(defaultChoice, noColor = false, reply = "y") {
  const driver = String.raw`import errno, json, os, pty, select, signal, sys, time
pid, terminal = pty.fork()
if pid == 0:
    os.execv("/bin/bash", ["bash", "-c", sys.argv[1]])
output = b""
sent = False
deadline = time.monotonic() + 3
try:
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0 or not select.select([terminal], [], [], remaining)[0]:
            os.kill(pid, signal.SIGKILL)
            raise RuntimeError("prompt timed out")
        try:
            chunk = os.read(terminal, 4096)
        except OSError as error:
            if error.errno != errno.EIO:
                raise
            break
        if not chunk:
            break
        output += chunk
        if not sent and b"Continue?" in output:
            os.write(terminal, sys.argv[2].encode() + b"\n")
            sent = True
finally:
    os.close(terminal)
    _, status = os.waitpid(pid, 0)
print(json.dumps({"status": os.waitstatus_to_exitcode(status), "output": output.decode().replace("\r\n", "\n")}))
`;
  const noColorSetup = noColor ? "export NO_COLOR=1\n" : "unset NO_COLOR\n";
  const script = `${noColorSetup}${DEFINITIONS}\nprompt_yes_no "Continue?" "${defaultChoice}"`;
  const result = spawnSync("python3", ["-c", driver, script, reply], { encoding: "utf8", timeout: 5000 });
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout);
}

describe("prompt_yes_no helper delivery", () => {
  it("serializes all three helpers from the canonical helper source", () => {
    expect(PERSIST_COMMAND).toBeDefined();
    expect(RUN_SH.match(/^function (?:is_help_arg|is_truthy|prompt_yes_no)\(\) \{/gm)).toHaveLength(3);
  });

  it.each([
    ["Y", "\u001b[0;90m[\u001b[0;31mY\u001b[0;90m/n]\u001b[0m"],
    ["1", "\u001b[0;90m[\u001b[0;31mY\u001b[0;90m/n]\u001b[0m"],
    ["N", "\u001b[0;90m[y/\u001b[0;31mN\u001b[0;90m]\u001b[0m"],
    ["0", "\u001b[0;90m[y/\u001b[0;31mN\u001b[0;90m]\u001b[0m"],
  ])("colors the question blue, the hint gray, and the default red for %s", (defaultChoice, hint) => {
    const result = runPromptWithTty(defaultChoice);

    expect(result.status).toBe(0);
    expect(result.output).toContain(`\u001b[0;34mContinue?\u001b[0m ${hint} `);
  });

  it.each([
    ["1", 0],
    ["0", 1],
  ])("uses numeric default %s when the reply is empty", (defaultChoice, status) => {
    const result = runPromptWithTty(defaultChoice, false, "");

    expect(result.status).toBe(status);
  });

  it("leaves the question and options plain when NO_COLOR is set", () => {
    const result = runPromptWithTty("Y", true);

    expect(result.status).toBe(0);
    expect(result.output).toContain("Continue? [Y/n] ");
    expect(result.output).not.toContain("\u001b[");
  });

  for (const surface of ["source", "persisted"]) {
    it(`${surface} helper prints usage for --help`, () => {
      const result = runPrompt(surface, ["--help"]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("prompt_yes_no: prompt the user with a yes/no question");
      expect(result.stderr).toBe("");
    });

    it(`${surface} helper declines when no controlling terminal exists`, () => {
      const result = runPrompt(surface, ["Continue?"]);
      expect(result.status).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).toBe("");
    });
  }
});

describe("Codespaces helper extraction", () => {
  it("appends only shared function definitions before profile sources", () => {
    const start = INSTALL_SH.indexOf("# Emit only shared helpers without running host probes in each new shell.");
    const end = INSTALL_SH.indexOf('cat "$CODESPACE_DOTFILES_DIR/software/bootstrap/profile-core.sh"', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const extraction = INSTALL_SH.slice(start, end);
    const result = spawnSync("/bin/bash", ["--noprofile", "--norc", "-c", extraction], {
      encoding: "utf8",
      timeout: 10000,
      env: {
        ...process.env,
        BASH_ENV: "/dev/null",
        CODESPACE_DOTFILES_DIR: ROOT,
        HOME: sandbox,
      },
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
    const bashrc = readFileSync(path.join(sandbox, ".bashrc"), "utf8");
    const declaredFunctions = bashrc.match(/^([a-z_][a-z0-9_]*) \(\) *$/gm)?.map((line) => line.split(" ")[0]) || [];
    expect(declaredFunctions).toMatchInlineSnapshot(`
      [
        "is_help_arg",
        "is_truthy",
        "prompt_yes_no",
      ]
    `);
    expect(bashrc).not.toContain("export TZ=");
  });
});

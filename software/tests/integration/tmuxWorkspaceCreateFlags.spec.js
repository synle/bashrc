/** Native tmux checks for workspace_create's existing-session force flags. */
import { describe, it, expect, onTestFinished } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { spawnSync } from "child_process";

/** Canonical helper loaded by the isolated shell. @type {string} */
const helper = path.resolve("software/scripts/bash-tmux-workspace.profile.bash");

/** Yes aliases that rebuild an existing session. @type {string[]} */
const yesFlags = ["-f", "-fy", "--force", "--force-yes"];

/** No aliases that preserve an existing session. @type {string[]} */
const noFlags = ["-fn", "--force-no"];

/**
 * Create an isolated tmux server and shell fixture.
 * @returns {{folder: string, create: (config: object, args?: string[]) => object, tmux: (args: string[]) => object, exists: () => boolean}}
 * @throws {Error} When the private tmux server cannot start.
 * @sideEffects Creates temporary files and a server; registers cleanup before starting it.
 */
function fixture() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ws-force-"));
  const env = { ...process.env, HOME: folder, TMUX_TMPDIR: folder, TMUX: "", TMUX_PANE: "", BASH_ENV: "", SY_ROOT_FOLDER: folder };
  fs.writeFileSync(
    path.join(folder, ".bashrc"),
    `function is_help_arg() { [ "\${1:-}" = --help ]; }
function is_truthy() { [ "$1" = true ]; }
function prompt_yes_no() { printf '%s\\n' "$1" >> "$HOME/prompt.log"; return 1; }
. '${helper}'
`,
  );
  const tmux = (args) => spawnSync("tmux", args, { env, encoding: "utf8", timeout: 5000 });
  onTestFinished(() => {
    tmux(["kill-server"]);
    fs.rmSync(folder, { recursive: true, force: true });
  });
  const started = tmux(["-f", "/dev/null", "new-session", "-d", "-s", "sentinel"]);
  if (started.status !== 0) throw new Error(started.stderr);
  return {
    folder,
    tmux,
    exists: () => tmux(["has-session", "-t", "=test"]).status === 0,
    create(config, args = ["--detach"]) {
      const configFile = path.join(folder, "workspace.json");
      fs.writeFileSync(configFile, JSON.stringify({ session: "test", ...config }));
      return spawnSync(
        "/bin/bash",
        ["--noprofile", "--norc", "-c", '. "$HOME/.bashrc"; workspace_create "$@"', "fixture", configFile, ...args],
        { env, encoding: "utf8", timeout: 10000 },
      );
    },
  };
}

describe("workspace_create force flags (native tmux integration)", () => {
  it.each(yesFlags)("rebuilds the existing session without prompting for %s", (flag) => {
    const f = fixture();
    expect(f.create({ windows: [{ name: "old" }] }).status).toBe(0);

    const result = f.create({ windows: [{ name: "replacement" }] }, [flag, "--detach"]);
    expect(result.status).toBe(0);
    expect(f.tmux(["list-windows", "-t", "=test", "-F", "#{window_name}"]).stdout.trim()).toBe("replacement");
    expect(fs.existsSync(path.join(f.folder, "prompt.log"))).toBe(false);
  });

  it.each(noFlags)("keeps the existing session without prompting for %s", (flag) => {
    const f = fixture();
    expect(f.create({ windows: [{ name: "original" }] }).status).toBe(0);

    const result = f.create({ windows: [{ name: "replacement" }] }, [flag, "--detach"]);
    expect(result.status).toBe(0);
    expect(f.tmux(["list-windows", "-t", "=test", "-F", "#{window_name}"]).stdout.trim()).toBe("original");
    expect(fs.existsSync(path.join(f.folder, "prompt.log"))).toBe(false);
  });

  it("keeps the existing prompt behavior when no force flag is given", () => {
    const f = fixture();
    expect(f.create({ windows: [{ name: "original" }] }).status).toBe(0);

    const result = f.create({ windows: [{ name: "replacement" }] });
    expect(result.status).toBe(0);
    expect(f.tmux(["list-windows", "-t", "=test", "-F", "#{window_name}"]).stdout.trim()).toBe("original");
    expect(fs.readFileSync(path.join(f.folder, "prompt.log"), "utf8")).toContain("Kill it and rebuild?");
  });

  it.each([...yesFlags, ...noFlags])("builds a missing session with %s", (flag) => {
    const f = fixture();

    const result = f.create({ windows: [{ name: "created" }] }, [flag, "--detach"]);
    expect(result.status).toBe(0);
    expect(f.tmux(["list-windows", "-t", "=test", "-F", "#{window_name}"]).stdout.trim()).toBe("created");
    expect(fs.existsSync(path.join(f.folder, "prompt.log"))).toBe(false);
  });

  it.each([
    ["--force", "--force-no"],
    ["-fy", "-fn"],
  ])("rejects conflicting flags %j without changing the session", (yesFlag, noFlag) => {
    const f = fixture();
    expect(f.create({ windows: [{ name: "original" }] }).status).toBe(0);

    const result = f.create({ windows: [{ name: "replacement" }] }, [yesFlag, noFlag, "--detach"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("yes and no force options cannot be used together");
    expect(f.tmux(["list-windows", "-t", "=test", "-F", "#{window_name}"]).stdout.trim()).toBe("original");
  });
});

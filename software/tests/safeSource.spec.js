/** Verify source-once behavior through the public Bash helper. */
import fs from "fs";
import os from "os";
import path from "path";
import { spawnSync } from "child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/** Real bootstrap library; no user configuration is sourced by these fixtures. */
const COMMON = path.resolve("software/bootstrap/common-functions.bash");
/** Each case owns a separate home and script files. */
let home;

beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "safe-source-")));
});
afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

/**
 * Run the real helper in a clean system Bash with isolated files.
 * @param {string} command - Caller commands after bootstrap definitions.
 * @returns {import("child_process").SpawnSyncReturns<string>} Exit status and exact output.
 */
function run(command) {
  return spawnSync("/bin/bash", ["--noprofile", "--norc", "-c", `. "$COMMON"\n${command}`], {
    cwd: home,
    env: { ...process.env, HOME: home, COMMON, BASH_ENV: "" },
    encoding: "utf8",
    timeout: 5000,
  });
}

describe("safe_source", () => {
  it("sources a successful script only once", () => {
    fs.writeFileSync(path.join(home, "script.bash"), "printf 'loaded\\n'\n");
    const result = run('safe_source "$HOME/script.bash"; safe_source "$HOME/script.bash"');
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "loaded
      "
    `);
    expect(result.stderr).toBe(`[Warning] safe_source skipped already loaded script: ${home}/script.bash\n`);
  });

  it("deduplicates relative paths and symlink aliases", () => {
    fs.writeFileSync(path.join(home, "script.bash"), "printf 'loaded\\n'\n");
    fs.symlinkSync("script.bash", path.join(home, "alias.bash"));
    const result = run('safe_source ./script.bash; safe_source "$HOME/alias.bash"');
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "loaded
      "
    `);
    expect(result.stderr).toContain("skipped already loaded script:");
  });

  it("preserves source-once state when helper definitions are read again", () => {
    fs.writeFileSync(path.join(home, "script.bash"), "printf 'loaded\\n'\n");
    const result = run('safe_source ./script.bash; . "$COMMON"; safe_source ./script.bash');
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "loaded
      "
    `);
    expect(result.stderr).toContain("skipped already loaded script:");
  });

  it("permits an explicit reload", () => {
    fs.writeFileSync(path.join(home, "script.bash"), "printf 'loaded\\n'\n");
    const result = run("safe_source ./script.bash; safe_source --reload ./script.bash");
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "loaded
      loaded
      "
    `);
    expect(result.stderr).toMatchInlineSnapshot(`""`);
  });

  it("retries runtime failures and preserves their original status", () => {
    fs.writeFileSync(path.join(home, "script.bash"), "printf 'attempt\\n'\nreturn 7\n");
    const result = run("safe_source ./script.bash; printf 'status:%s\\n' \"$?\"; safe_source ./script.bash");
    expect(result.status).toMatchInlineSnapshot(`7`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "attempt
      status:7
      attempt
      "
    `);
    expect(result.stderr).toMatchInlineSnapshot(`""`);
  });

  it("retries after invalid syntax is repaired without printing script contents", () => {
    fs.writeFileSync(path.join(home, "script.bash"), "if then\n");
    const result = run(
      "safe_source ./script.bash; printf 'status:%s\\n' \"$?\"; printf '%s\\n' \"printf 'repaired\\\\n'\" > script.bash; safe_source ./script.bash",
    );
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "status:1
      repaired
      "
    `);
    expect(result.stderr).toMatchInlineSnapshot(`
      "[Warning] safe_source syntax validation failed
      "
    `);
  });

  it("retries a missing file after creation", () => {
    const result = run("safe_source ./later.bash; printf '%s\\n' \"printf 'later\\\\n'\" > later.bash; safe_source ./later.bash");
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "later
      "
    `);
    expect(result.stderr).toMatchInlineSnapshot(`
      "[Warning] safe_source file not found
      "
    `);
  });

  it("terminates recursive source cycles and keeps successful outer loads cached", () => {
    fs.writeFileSync(path.join(home, "script.bash"), "safe_source ./script.bash\nprintf 'loaded\\n'\n");
    const result = run("safe_source ./script.bash; safe_source ./script.bash");
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "loaded
      "
    `);
    expect(result.stderr).toContain("skipped a recursive source");
    expect(result.stderr).toContain("skipped already loaded script:");
  });

  it("prevents recursive reloads without blocking later explicit reloads", () => {
    fs.writeFileSync(path.join(home, "script.bash"), "safe_source --reload ./script.bash\nprintf 'loaded\\n'\n");
    const result = run("safe_source ./script.bash; safe_source --reload ./script.bash");
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "loaded
      loaded
      "
    `);
    expect(result.stderr).toMatchInlineSnapshot(`
      "[Warning] safe_source skipped a recursive source
      [Warning] safe_source skipped a recursive source
      "
    `);
  });

  it("retains variable and folder changes in the caller's shell", () => {
    fs.mkdirSync(path.join(home, "next"));
    fs.writeFileSync(path.join(home, "script.bash"), 'LOADED_VALUE=ready\ncd "$HOME/next"\n');
    const result = run('safe_source ./script.bash; printf "%s:%s\\n" "$LOADED_VALUE" "$PWD"');
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toBe(`ready:${home}/next\n`);
    expect(result.stderr).toMatchInlineSnapshot(`""`);
  });

  it("does not export source-once state to a fresh Bash process", () => {
    fs.writeFileSync(path.join(home, "script.bash"), "printf 'loaded\\n'\n");
    const result = run("safe_source ./script.bash; /bin/bash --noprofile --norc -c '. \"$COMMON\"; safe_source ./script.bash'");
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "loaded
      loaded
      "
    `);
    expect(result.stderr).toMatchInlineSnapshot(`""`);
  });

  it("supports nounset in a fresh shell and after loading", () => {
    fs.writeFileSync(path.join(home, "script.bash"), "printf 'loaded\\n'\n");
    const result = run("set -u; safe_source ./script.bash; safe_source ./script.bash");
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "loaded
      "
    `);
    expect(result.stderr).toContain("skipped already loaded script:");
    expect(result.stderr).not.toContain("unbound variable");
  });

  it("rejects missing arguments without executing a script", () => {
    const result = run("safe_source ");
    expect(result.status).toMatchInlineSnapshot(`2`);
    expect(result.stdout).toMatchInlineSnapshot(`""`);
    expect(result.stderr).toMatchInlineSnapshot(`
      "[Warning] safe_source expects [--reload] <source> [dest]
      "
    `);
  });

  it("rejects reload without a script path without executing a script", () => {
    const result = run("safe_source --reload");
    expect(result.status).toMatchInlineSnapshot(`2`);
    expect(result.stdout).toMatchInlineSnapshot(`""`);
    expect(result.stderr).toMatchInlineSnapshot(`
      "[Warning] safe_source expects [--reload] <source> [dest]
      "
    `);
  });

  it("rejects extra arguments without executing a script", () => {
    const result = run("safe_source one two three");
    expect(result.status).toMatchInlineSnapshot(`2`);
    expect(result.stdout).toMatchInlineSnapshot(`""`);
    expect(result.stderr).toMatchInlineSnapshot(`
      "[Warning] safe_source expects [--reload] <source> [dest]
      "
    `);
  });

  it("prints inline help without reading files", () => {
    const result = run("safe_source --help");
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "safe_source: source a syntax-checked script once per Bash process.
      Usage: safe_source [--reload] <source> [dest]
      Use --reload for intentional repeat execution, such as virtual-environment activation.
      Protected .secret. paths are never sourced. Failed sources can be retried.
      "
    `);
    expect(result.stderr).toMatchInlineSnapshot(`""`);
  });

  it("copies to the optional destination and deduplicates by source", () => {
    fs.writeFileSync(path.join(home, "script.bash"), "printf 'copied\\n'\n");
    const result = run("safe_source ./script.bash ./copy.bash; safe_source ./script.bash ./other.bash");
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "copied
      "
    `);
    expect(fs.readFileSync(path.join(home, "copy.bash"), "utf8")).toMatchInlineSnapshot(`
      "printf 'copied\\n'
      "
    `);
    expect(fs.existsSync(path.join(home, "other.bash"))).toMatchInlineSnapshot(`false`);
    expect(result.stderr).toContain("skipped already loaded script:");
  });

  it("does not source a stale destination when copying fails", () => {
    fs.writeFileSync(path.join(home, "script.bash"), "printf 'new\\n'\n");
    fs.writeFileSync(path.join(home, "copy.bash"), "printf 'stale\\n'\n");
    fs.mkdirSync(path.join(home, "bin"));
    fs.writeFileSync(path.join(home, "bin/cp"), "#!/bin/bash\nexit 8\n", { mode: 0o755 });
    const result = run('PATH="$HOME/bin:$PATH"; safe_source ./script.bash ./copy.bash');
    expect(result.status).toMatchInlineSnapshot(`1`);
    expect(result.stdout).toMatchInlineSnapshot(`""`);
    expect(result.stderr).toMatchInlineSnapshot(`
      "[Warning] safe_source copy failed
      "
    `);
    expect(fs.readFileSync(path.join(home, "copy.bash"), "utf8")).toMatchInlineSnapshot(`
      "printf 'stale\\n'
      "
    `);
  });

  it("downloads a URL once and preserves explicit destination support", () => {
    const result = run(
      "function curl() { printf 'download\\n'; printf '%s\\n' \"printf 'remote\\\\n'\" > \"$3\"; }\nsafe_source https://example.com/script.bash ./remote.bash; safe_source https://example.com/script.bash ./remote.bash",
    );
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "download
      remote
      "
    `);
    expect(result.stderr).toMatchInlineSnapshot(`
      "[Warning] safe_source skipped an already loaded URL
      "
    `);
    expect(fs.readFileSync(path.join(home, "remote.bash"), "utf8")).toMatchInlineSnapshot(`
      "printf 'remote\\n'
      "
    `);
  });

  it("does not confuse different URLs sharing the default download destination", () => {
    const result = run(
      'TMPDIR="$HOME"; function curl() { printf \'%s\\n\' "printf \'remote\\\\n\'" > "$3"; }\nsafe_source https://example.com/one; safe_source https://example.com/two',
    );
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "remote
      remote
      "
    `);
    expect(result.stderr).toMatchInlineSnapshot(`""`);
  });

  it("retries download failures without caching or exposing the URL", () => {
    const result = run(
      "function curl() { return 9; }\nsafe_source https://example.com/script.bash ./remote.bash; safe_source https://example.com/script.bash ./remote.bash",
    );
    expect(result.status).toMatchInlineSnapshot(`1`);
    expect(result.stdout).toMatchInlineSnapshot(`""`);
    expect(result.stderr).toMatchInlineSnapshot(`
      "[Warning] safe_source download failed
      [Warning] safe_source download failed
      "
    `);
    expect(fs.existsSync(path.join(home, "remote.bash"))).toMatchInlineSnapshot(`false`);
  });

  it.each(["./missing.secret.bash", "https://example.com/script.bash ./private.secret.bash"])(
    "rejects protected paths before reading or downloading: %s",
    (args) => {
      const result = run(`function curl() { printf 'unexpected download\\n'; }\nsafe_source ${args}`);
      expect(result.status).toMatchInlineSnapshot(`1`);
      expect(result.stdout).toMatchInlineSnapshot(`""`);
      expect(result.stderr).toMatchInlineSnapshot(`
        "[Warning] safe_source refused a protected path
        "
      `);
    },
  );

  it("rejects an unresolvable optional destination before copying", () => {
    fs.writeFileSync(path.join(home, "script.bash"), "printf 'loaded\\n'\n");
    const result = run("safe_source ./script.bash ./absent/copy.bash");
    expect(result.status).toMatchInlineSnapshot(`1`);
    expect(result.stdout).toMatchInlineSnapshot(`""`);
    expect(result.stderr).toMatchInlineSnapshot(`
      "[Warning] safe_source cannot resolve an eligible destination
      "
    `);
    expect(fs.existsSync(path.join(home, "absent"))).toMatchInlineSnapshot(`false`);
  });

  it("rejects a protected default download destination before fetching", () => {
    const result = run(
      "TMPDIR=\"$HOME/private.secret.folder\"; function curl() { printf 'unexpected download\\n'; }\nsafe_source https://example.com/script.bash",
    );
    expect(result.status).toMatchInlineSnapshot(`1`);
    expect(result.stdout).toMatchInlineSnapshot(`""`);
    expect(result.stderr).toMatchInlineSnapshot(`
      "[Warning] safe_source cannot resolve an eligible download destination
      "
    `);
  });

  it("supports using the source itself as the optional destination", () => {
    fs.writeFileSync(path.join(home, "script.bash"), "printf 'loaded\\n'\n");
    const result = run("safe_source ./script.bash ./script.bash");
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "loaded
      "
    `);
    expect(result.stderr).toMatchInlineSnapshot(`""`);
  });

  it("does not grow the registry for explicit reloads of an existing source", () => {
    fs.writeFileSync(path.join(home, "script.bash"), "printf 'loaded\\n'\n");
    const result = run(
      'safe_source ./script.bash; safe_source --reload ./script.bash; printf "keys:%s\\n" "${#_SY_SAFE_SOURCE_LOADED[@]}"',
    );
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "loaded
      loaded
      keys:1
      "
    `);
    expect(result.stderr).toMatchInlineSnapshot(`""`);
  });

  it("allows the existing Python activation caller to reactivate an environment", () => {
    const activation = fs
      .readFileSync("software/scripts/bash-command-wrappers.profile.bash", "utf8")
      .match(/function activate_py\(\) \{[\s\S]*?\n\}/)[0];
    fs.writeFileSync(path.join(home, "activate.bash"), "printf 'active\\n'\nVIRTUAL_ENV=fixture\n");
    const result = run(
      `${activation}\nfunction type() { [ "$2" != python ] && builtin type "$@"; }\nfunction find_path() { printf '%s\\n' "$HOME/activate.bash"; }\nVIRTUAL_ENV=''; activate_py; VIRTUAL_ENV=''; activate_py`,
    );
    expect(result.status).toMatchInlineSnapshot(`0`);
    expect(result.stdout).toMatchInlineSnapshot(`
      "active
      active
      "
    `);
    expect(result.stderr).toMatchInlineSnapshot(`""`);
  });

  it("rejects symlink cycles without executing a script", () => {
    fs.symlinkSync("two.bash", path.join(home, "one.bash"));
    fs.symlinkSync("one.bash", path.join(home, "two.bash"));
    const result = run("safe_source ./one.bash");
    expect(result.status).toMatchInlineSnapshot(`1`);
    expect(result.stdout).toMatchInlineSnapshot(`""`);
    expect(result.stderr).toMatchInlineSnapshot(`
      "[Warning] safe_source cannot resolve an eligible local file
      "
    `);
  });
});

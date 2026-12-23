/** Guards the fzf case-mode wrapper and its generated doubled-prefix variants. */
import { describe, it, expect } from "vitest";
import { execFileSync, spawnSync } from "child_process";
import { existsSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// The generated profile loads common-functions.bash before these partials, so
// source the canonical help predicate before profile-core.sh in this fixture.
// Keep the remaining partials in profile-advanced.sh order. The generator call
// used to be bash-fzf's last statement; it now lives in cached
// bash-dynamic-aliases.profile.bash. That cache partial writes to the real
// ~/.bash_syle_cache, so tests call fzf_register_case_variants directly instead.
const PARTIALS = [
  "software/bootstrap/help-arg.bash",
  "software/bootstrap/profile-core.sh",
  "software/scripts/bash-history.profile.bash",
  "software/scripts/bash-fzf.profile.bash",
];

// The generator, invoked explicitly after the partials load — the same call the
// cache partial makes, minus the caching so each test stays hermetic.
const GENERATOR_CALL = "fzf_register_case_variants > /dev/null 2>&1";

const HAS_FZF = (() => {
  try {
    execFileSync("fzf", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

/**
 * Sources the picker partials in a clean bash and runs `script` after them.
 * @param {string} script - Bash snippet evaluated once the partials are loaded
 * @returns {string} Trimmed stdout of the snippet
 */
function runInProfile(script) {
  const preamble = PARTIALS.map((p) => `source "${path.join(ROOT_DIR, p)}" > /dev/null 2>&1`).join("\n");
  const result = spawnSync("bash", ["-c", `${preamble}\n${GENERATOR_CALL}\n${script}`], {
    encoding: "utf8",
    env: { ...process.env, FZF_DEFAULT_OPTS: "" },
  });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
  expect(result.stderr).toBe("");
  return result.stdout.trim();
}

describe("fzf case-mode wrapper", () => {
  it("every partial it depends on exists", () => {
    for (const p of PARTIALS) {
      expect(existsSync(path.join(ROOT_DIR, p)), p).toMatchInlineSnapshot(`true`);
    }
  });

  it("defines fzf_run and the variant generator", () => {
    expect(runInProfile("type -t fzf_run; type -t fzf_register_case_variants")).toMatchInlineSnapshot(`
      "function
      function"
    `);
  });

  it("registers variants without missing help-helper diagnostics", () => {
    expect(runInProfile("fzf_register_case_variants; printf '%s\\n' READY")).toMatchInlineSnapshot(`"READY"`);
  });

  // The `i` prefix (`fuzzy_cd` -> `ifuzzy_cd`, `fcd` -> `ifcd`, `glog` ->
  // `iglog`) reuses fzf's own case-insensitive flag as the mnemonic. Both
  // sources are covered: fuzzy_* functions, and aliases expanding to one.
  // `ifuzzy_history` additionally proves the generator sees pickers defined in
  // a DIFFERENT partial, i.e. that the source ordering holds.
  it.each([
    ["ifuzzy_cd", "fuzzy_* function"],
    ["ifuzzy_edit", "fuzzy_* function"],
    ["ifuzzy_git_show", "fuzzy_* function"],
    ["ifuzzy_history", "fuzzy_* function from another partial"],
    ["ifcd", "alias -> fuzzy_cd"],
    ["ifcat", "alias -> fuzzy_edit cat"],
    ["ifcopy", "alias -> fuzzy_edit copy"],
    ["iglog", "alias -> fuzzy_git_show"],
  ])("generates %s (%s)", (name) => {
    expect(runInProfile(`type -t ${name} || echo MISSING`)).toMatchInlineSnapshot(`"function"`);
  });

  it("variants request the insensitive mode and pass arguments through", () => {
    expect(runInProfile("declare -f ifcd")).toContain('FZF_CASE_MODE=insensitive fuzzy_cd "$@"');
  });

  it("never clobbers a name that already exists", () => {
    // A generated name must never eat a command that already exists — `if`,
    // `id`, and a user's own helper all live in the same `i*` space.
    // Pre-defining the target name proves the skip.
    const out = runInProfile("function ifcd() { echo PRESERVED; }; fzf_register_case_variants; ifcd");
    expect(out).toMatchInlineSnapshot(`"PRESERVED"`);
  });

  it.skipIf(!HAS_FZF)("maps FZF_CASE_MODE onto the right fzf flag", () => {
    // -i is case-INsensitive and +i is case-SENSITIVE; unset means smart-case,
    // which turns case-sensitive on its own once the query has an uppercase
    // char. Asserted against real fzf --filter output, not the flag string.
    const filter = (mode, query) => runInProfile(`printf 'ABC\\nabc\\n' | ${mode} fzf_run --filter=${query} | tr '\\n' ' '`);

    expect(filter("", "ABC")).toMatchInlineSnapshot(`"ABC"`);
    expect(filter("FZF_CASE_MODE=insensitive", "ABC")).toMatchInlineSnapshot(`"ABC abc"`);
    expect(filter("FZF_CASE_MODE=sensitive", "abc")).toMatchInlineSnapshot(`"abc"`);
  });

  it.skipIf(!HAS_FZF)("leaves FZF_CASE_MODE unset in the calling shell", () => {
    expect(runInProfile('FZF_CASE_MODE=insensitive fzf_run --filter=x < /dev/null > /dev/null; echo "[${FZF_CASE_MODE:-unset}]"')).toBe(
      "[unset]",
    );
  });

  it("routes every picker through fzf_run rather than bare fzf", () => {
    // A picker calling `fzf` directly would silently ignore FZF_CASE_MODE.
    const out = runInProfile(
      `for fn in $(declare -F | command awk '{print $3}' | command grep '^fuzzy_'); do
         declare -f "$fn" | command grep -nE '(\\| *fzf |=\\$\\(fzf |^ *fzf )' && echo "BARE_FZF_IN:$fn"
       done; echo DONE`,
    );
    expect(out).toMatchInlineSnapshot(`"DONE"`);
  });
});

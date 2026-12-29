/** Tests the canonical help predicate and its generated runner copy. */
import { describe, expect, it } from "vitest";
import { execSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { extractCommonEnvFunction } from "./commonEnvFunction.helpers.js";

/** Checkout root containing the production helper and generated runner. */
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** Generated runner that should mirror common-env.sh helper definitions. */
const RUN_SH = fs.readFileSync(path.join(ROOT_DIR, "run.sh"), "utf8");
/** Bootstrap source that must not retain another help predicate definition. */
const COMMON_FUNCTIONS = fs.readFileSync(path.join(ROOT_DIR, "software/bootstrap/common-functions.bash"), "utf8");
/** Interactive profile that must not retain another help predicate definition. */
const PROFILE_ADVANCED = fs.readFileSync(path.join(ROOT_DIR, "software/bootstrap/profile-advanced.sh"), "utf8");
/** Canonical help predicate extracted without running environment setup. */
const HELP_ARG_BODY = extractCommonEnvFunction("is_help_arg");
/** Generated runner copy checked against the canonical definition. */
const RUN_HELP_ARG_BODY = extractFunction(RUN_SH, "is_help_arg");

/**
 * Extract one top-level Bash function from generated runner text.
 * @param {string} source - Shell source containing the function.
 * @param {string} name - Function name to extract.
 * @returns {string} Complete function definition.
 * @throws {Error} When the function is absent.
 */
function extractFunction(source, name) {
  const match = source.match(new RegExp(`^function ${name}\\(\\) \\{[\\s\\S]*?^\\}`, "m"));
  if (!match) throw new Error(`could not locate function ${name}`);
  return match[0];
}

/**
 * Call the predicate in Bash and return whether it recognized the argument.
 * @param {string} body - Function definition to execute.
 * @param {string} arg - Argument passed without shell interpolation.
 * @returns {boolean} True when the predicate returned success.
 */
function callIsHelpArg(body, arg) {
  return runBashScript(`${body}\nis_help_arg ${JSON.stringify(arg)}`);
}

/**
 * Run a Bash snippet through stdin and return its exit status as a boolean.
 * @param {string} script - Bash program to execute.
 * @returns {boolean} True when Bash exits successfully.
 */
function runBashScript(script) {
  try {
    execSync("bash", { input: script, stdio: ["pipe", "ignore", "ignore"] });
    return true;
  } catch {
    return false;
  }
}

describe("is_help_arg", () => {
  it("keeps common-env.sh as the only authored definition", () => {
    expect(RUN_HELP_ARG_BODY).toBe(HELP_ARG_BODY);
    expect(COMMON_FUNCTIONS).not.toMatch(/^function is_help_arg\(\) \{/m);
    expect(PROFILE_ADVANCED).not.toMatch(/^function is_help_arg\(\) \{/m);
  });

  for (const [label, body] of [
    ["common-env.sh", HELP_ARG_BODY],
    ["run.sh generated copy", RUN_HELP_ARG_BODY],
  ]) {
    describe(label, () => {
      describe("recognized triggers", () => {
        for (const arg of ["help", "--help", "-help", "/help", "-h", "?", "-?", "/?"]) {
          it(`matches ${JSON.stringify(arg)}`, () => {
            expect(callIsHelpArg(body, arg)).toMatchInlineSnapshot(`true`);
          });
        }
      });

      describe("case-insensitive triggers", () => {
        for (const arg of ["HELP", "Help", "--HELP", "--Help", "-HELP", "/HELP", "-H"]) {
          it(`matches ${JSON.stringify(arg)}`, () => {
            expect(callIsHelpArg(body, arg)).toMatchInlineSnapshot(`true`);
          });
        }
      });

      describe("non-help arguments", () => {
        for (const arg of ["", "foo", "helpme", "--helpme", "-help-me", "h", "?h", "-h?", "//?", "-", "--", "/", "help me"]) {
          it(`does not match ${JSON.stringify(arg)}`, () => {
            expect(callIsHelpArg(body, arg)).toMatchInlineSnapshot(`false`);
          });
        }
      });

      it("matches under the C locale", () => {
        expect(runBashScript(`LC_ALL=C\n${body}\nis_help_arg "-h"`)).toMatchInlineSnapshot(`true`);
      });

      it("rejects a missing argument", () => {
        expect(runBashScript(`${body}\nis_help_arg`)).toMatchInlineSnapshot(`false`);
      });
    });
  }
});

/** Tests byte-identical architecture helpers and centralized prompt ownership. */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PROFILE_CORE = path.join(ROOT_DIR, "software/bootstrap/profile-core.sh");
const PROFILE_ADVANCED = path.join(ROOT_DIR, "software/bootstrap/profile-advanced.sh");
const COMMON_FUNCTIONS = path.join(ROOT_DIR, "software/bootstrap/common-functions.bash");
const COMMON_ENV_HELPERS = path.join(ROOT_DIR, "software/bootstrap/common-env-helpers.bash");

/**
 * Extract a function definition block by name from a bash source file.
 * Matches `^function <name>()` through the closing `}` on its own line.
 * @param {string} file - absolute path to the source file
 * @param {string} name - function name
 * @returns {string}
 */
function extractFunction(file, name) {
  const text = fs.readFileSync(file, "utf-8");
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.startsWith(`function ${name}()`));
  if (start === -1) throw new Error(`could not locate 'function ${name}()' in ${file}`);
  let close = start + 1;
  while (close < lines.length && lines[close] !== "}") close++;
  if (close === lines.length) throw new Error(`could not locate closing brace of ${name} in ${file}`);
  return lines.slice(start, close + 1).join("\n");
}

/** @type {[string, string, string, string][]} */
const PAIRS = [
  ["get_native_arch", "profile-core.sh", PROFILE_CORE, "common-functions.bash", COMMON_FUNCTIONS],
  ["is_arch_translated", "profile-core.sh", PROFILE_CORE, "common-functions.bash", COMMON_FUNCTIONS],
  ["run_native", "profile-core.sh", PROFILE_CORE, "common-functions.bash", COMMON_FUNCTIONS],
].map(([name, labelA, fileA, labelB, fileB]) => [name, labelA, extractFunction(fileA, name), labelB, extractFunction(fileB, name)]);

describe("mirrored function parity (byte-identical bodies)", () => {
  it("keeps prompt_yes_no in the side-effect-free helper source", () => {
    expect(extractFunction(COMMON_ENV_HELPERS, "prompt_yes_no")).toContain("function prompt_yes_no()");
    expect(fs.readFileSync(PROFILE_ADVANCED, "utf8")).not.toMatch(/^function prompt_yes_no\(\) \{/m);
    expect(fs.readFileSync(COMMON_FUNCTIONS, "utf8")).not.toMatch(/^function prompt_yes_no\(\) \{/m);
  });

  for (const [name, labelA, bodyA, labelB, bodyB] of PAIRS) {
    it(`${name}: ${labelA} <-> ${labelB} identical`, () => {
      expect(bodyA).toBe(bodyB);
    });
  }
});

/** Shared extraction for production shell helpers authored in common-env-helpers.bash. */
import { readFileSync } from "fs";

/** Canonical side-effect-free helper source used by focused subprocess tests. */
const COMMON_ENV_HELPERS = readFileSync(new URL("../bootstrap/common-env-helpers.bash", import.meta.url), "utf8");

/**
 * Extract one top-level Bash function without evaluating environment setup code.
 * @param {string} name - Bash function name to extract.
 * @returns {string} Complete function definition.
 * @throws {Error} When the requested function is absent from the canonical source.
 */
export function extractCommonEnvFunction(name) {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Invalid Bash function name: ${name}`);
  const definition = COMMON_ENV_HELPERS.match(new RegExp(`^function ${name}\\(\\) \\{[\\s\\S]*?^\\}`, "m"));
  if (!definition) throw new Error(`Missing common-env-helpers.bash function: ${name}`);
  return definition[0];
}

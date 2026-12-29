/** Shared extraction for production shell helpers authored in common-env.sh. */
import { readFileSync } from "fs";

/** Canonical bootstrap environment source used by helper-focused subprocess tests. */
const COMMON_ENV = readFileSync(new URL("../bootstrap/common-env.sh", import.meta.url), "utf8");

/**
 * Extract one top-level Bash function without evaluating common-env.sh setup code.
 * @param {string} name - Bash function name to extract.
 * @returns {string} Complete function definition.
 * @throws {Error} When the requested function is absent from the canonical source.
 */
export function extractCommonEnvFunction(name) {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Invalid Bash function name: ${name}`);
  const definition = COMMON_ENV.match(new RegExp(`^function ${name}\\(\\) \\{[\\s\\S]*?^\\}`, "m"));
  if (!definition) throw new Error(`Missing common-env.sh function: ${name}`);
  return definition[0];
}

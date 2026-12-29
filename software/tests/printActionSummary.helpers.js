/** Share the complete native action-summary dependency set across subprocess specs. */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { extractCommonEnvFunction } from "./commonEnvFunction.helpers.js";

/** Native profile text read once without sourcing the user's shell configuration. */
const profileSource = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../bootstrap/profile-core.sh"), "utf8");

/** Canonical help predicate used by action-summary commands. */
const helpSource = extractCommonEnvFunction("is_help_arg");

/**
 * Real function definitions required by both action-summary specs, including help dispatch.
 * Reading this module performs source-file IO and throws if a required definition is absent.
 * @type {string}
 */
export const HELPER_SOURCE = [
  helpSource,
  ...["to_windows_path", "print_action_summary"].map((name) => {
    const definition = profileSource.match(new RegExp(`^function ${name}\\(\\) \\{[\\s\\S]*?^\\}`, "m"));
    if (!definition) throw new Error(`Missing action-summary fixture function: ${name}`);
    return definition[0];
  }),
].join("\n\n");

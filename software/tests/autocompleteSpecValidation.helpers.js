/** Deterministic Bash setup for autocomplete tests without host probes. */
import { extractCommonEnvFunction } from "./commonEnvFunction.helpers.js";

/** Minimal shell environment used by the real bash-fzf profile. */
export const AUTOCOMPLETE_TEST_ENV = [
  extractCommonEnvFunction("is_help_arg"),
  "export TZ=UTC",
  'export SY_ROOT_FOLDER="$HOME/_extra"',
  'LINE_BREAK_HASH="${LINE_BREAK_HASH:-}"',
  "function h1() { printf '%s\\n' \"$@\"; }",
  "function hr() { printf '%s\\n' \"$LINE_BREAK_HASH\"; }",
].join("\n");

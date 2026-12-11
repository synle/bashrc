/** Verify Bash host readers retain tags before trailing comments. */
import { describe, expect, it } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";

/** Synthetic host list includes comment rows and one tagged row with a trailing comment. */
const HOST_ROW = [
  "###### SERVERS #####",
  "# This section comment must not become a host.",
  "192.0.2.45: my-desktop | WINDOWS_REMOTE | OLLAMA_REMOTE | OLLAMA_DEFAULT_SERVER | LM_STUDIO_REMOTE | LM_STUDIO_DEFAULT_SERVER | CODE_SERVER_REMOTE # CA-98-60",
].join("\n");
/** Bootstrap source containing the host readers under test. */
const RUN_SH = fs.readFileSync("run.sh", "utf8");

/**
 * Extract one top-level function from the non-sourceable bootstrap entry point.
 * @param {string} name - Bash function name.
 * @returns {string} Complete function declaration.
 * @throws {Error} When the requested function is absent.
 */
function extractFunction(name) {
  const start = RUN_SH.indexOf(`${name}() {`);
  if (start < 0) throw new Error(`Missing function in run.sh: ${name}`);
  const end = RUN_SH.indexOf("\n}\n", start);
  if (end < 0) throw new Error(`Could not find function end in run.sh: ${name}`);
  return RUN_SH.slice(start, end + 2);
}

/**
 * Run the selected readers with deterministic curl responses.
 * @returns {import("child_process").SpawnSyncReturns<string>} Bash status and output.
 */
function runHostReaders() {
  const source = [
    `function curl() {
  case "$*" in
    *'/v1/models'*) printf '%s\\n' '{"id":"fixture-model"}' ;;
    *) printf '%s\\n' "$HOST_ROW" ;;
  esac
}`,
    extractFunction("get_home_ip_address"),
    extractFunction("get_ollama_default_server_ip"),
    extractFunction("get_code_server_hosts"),
    `printf 'hostname=%s\\n' "$(get_home_ip_address my-desktop)"`,
    `printf 'ollama=%s\\n' "$(get_ollama_default_server_ip)"`,
    `printf 'code-server=%s\\n' "$(get_code_server_hosts)"`,
  ].join("\n\n");

  return spawnSync("/bin/bash", ["--noprofile", "--norc", "-c", source], {
    encoding: "utf8",
    env: { ...process.env, HOST_ROW },
    timeout: 5000,
  });
}

describe("Bash host-list parsers", () => {
  it("recognizes hostname and service tags before a trailing comment", () => {
    const result = runHostReaders();

    expect({ status: result.status, stdout: result.stdout.trim() }).toEqual({
      status: 0,
      stdout: "hostname=192.0.2.45\nollama=192.0.2.45\ncode-server=192.0.2.45:9998",
    });
  });
});

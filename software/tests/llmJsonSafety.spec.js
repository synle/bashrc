/** Regressions for data-only JSONC and fail-closed MCP registry reconciliation. */
import { beforeEach, describe, expect, it } from "vitest";
import { fetchResponses, fileSystem, getIndexFunction, loadScriptHelpers, setSandboxGlobal } from "./setup.js";

/** Registry path consumed by the real deployment boundary. */
const REGISTRY = "software/scripts/advanced/llm/_common/mcp-servers.jsonc";

beforeEach(() => {
  loadScriptHelpers("software/scripts/advanced/llm/llm-common.js");
  setSandboxGlobal("jsonExecuted", false);
});

describe("data-only JSONC", () => {
  it("rejects expressions without executing them", () => {
    expect(() => getIndexFunction("parseJsonWithComments")('({"value": (global.jsonExecuted = true)})')).toThrow();
    expect(getIndexFunction("jsonExecuted")).toMatchInlineSnapshot(`false`);
  });

  it("preserves comment markers and comma-like text inside strings", () => {
    expect(getIndexFunction("parseJsonWithComments")('{"url":"https://example.com/a", "text":",} /*literal*/",}')).toEqual({
      url: "https://example.com/a",
      text: ",} /*literal*/",
    });
  });

  it.each(['{"a":1} /* unfinished', '{"a":1/**/2}', '{"a":true/**/false}', '{"a":1,,}', '{"a":1, ,}', "[,]", "{,}"])(
    "rejects malformed JSONC %s",
    (input) => {
      expect(() => getIndexFunction("parseJsonWithComments")(input)).toThrow("failed to parse input");
    },
  );

  it.each([",}", ",]", "https://example.com/a/*literal*/", '\\"quoted\\"', "\\u2603", "\\\\"])(
    "round-trips string content %s without rewriting it",
    (value) => {
      expect(getIndexFunction("parseJsonWithComments")(JSON.stringify({ value }))).toMatchInlineSnapshot();
    },
  );

  it("accepts CR-only comment line endings", () => {
    expect(getIndexFunction("parseJsonWithComments")('{// comment\r"a":1}')).toMatchInlineSnapshot(`
      {
        "a": 1,
      }
    `);
  });

  it.each([0, false, [], {}])("rejects non-string input %j", (value) => {
    expect(() => getIndexFunction("parseJsonWithComments")(value)).toThrow("input must be a string");
  });

  it("does not disclose malformed input in errors", () => {
    expect(() => getIndexFunction("parseJsonWithComments")('{"private":"not-for-errors",broken}')).toThrow(
      /^parseJsonWithComments: failed to parse input$/,
    );
  });
});

describe("invalid registry preservation", () => {
  it.each(["", "{broken", "null", "[]", "{}", '{"mcpServers":[]}', '{"mcpServers":null}', '{"mcpServers":{"bad":null}}'])(
    "preserves managed servers and backups for registry %s",
    async (registry) => {
      fetchResponses[REGISTRY] = registry;
      const original = '{"mcpServers":{"sy-mcp-existing":{"command":"keep"},"personal":{"command":"mine"}}}';
      fileSystem["/mock/mcp.json"] = original;
      await expect(getIndexFunction("deploySharedMcpServers")("/mock/mcp.json")).rejects.toThrow();
      expect(fileSystem["/mock/mcp.json"]).toBe(original);
      expect(fileSystem["/mock/mcp.json.bak_original"]).toBeUndefined();
      expect(fileSystem["/mock/mcp.json.bak_latest"]).toBeUndefined();
    },
  );

  it.each([
    { bad: { command: "" } },
    { bad: { command: "server", args: "not-array" } },
    { bad: { command: "server", args: [1] } },
    { bad: { command: "server", env: { KEY: 1 } } },
    { bad: { command: "server", argsOnMac: "not-array" } },
    { bad: { command: "server", url: "https://example.com" } },
    { bad: { url: "file:///private" } },
    { bad: { url: "https://example.com", type: "sse" } },
    { bad: { url: "https://example.com", headers: [] } },
    { A: { command: "one", excludeClients: ["pi"] }, a: { command: "two" } },
  ])("rejects invalid entries before client filtering: %j", async (mcpServers) => {
    fetchResponses[REGISTRY] = JSON.stringify({ mcpServers });
    await expect(getIndexFunction("deploySharedMcpServers")("/mock/mcp.json", {}, "standard", "pi")).rejects.toThrow();
    expect(fileSystem["/mock/mcp.json"]).toBeUndefined();
  });
});

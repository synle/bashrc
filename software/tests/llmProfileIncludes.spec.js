/** Keep installer-only helpers out of interactive LLM profile partials. */
import fs from "fs";
import { describe, expect, it } from "vitest";
import { fileSystem, getIndexFunction } from "./setup.js";

/** SOURCE directive that would inline the full installer helper library. */
const COMMON_FUNCTIONS_SOURCE = "# SOURCE | software/bootstrap/common-functions.bash";
/** LLM profile partials that previously duplicated the installer helper library. */
const PROFILE_PARTIALS = [
  "software/scripts/advanced/llm/opencode/opencode.profile.bash",
  "software/scripts/advanced/llm/pi/pi.profile.bash",
  "software/scripts/advanced/llm/ollama.profile.bash",
];

describe("LLM profile source dependencies", () => {
  it("expands a single copy of each bootstrap helper in the assembled profile", async () => {
    const core = "software/bootstrap/profile-core.sh";
    const advanced = "software/bootstrap/profile-advanced.sh";
    for (const source of [core, advanced, "software/bootstrap/common-functions.bash", PROFILE_PARTIALS[0]]) {
      fileSystem[source] = fs.readFileSync(source, "utf8");
    }
    const expand = getIndexFunction("_resolveSourceIncludes");
    const assembled = `${await expand(core, fileSystem[core])}\n${await expand(advanced, fileSystem[advanced])}`;
    expect(assembled.includes("function opencode() {")).toBe(true);
    expect(assembled).not.toContain("function is_help_arg() {");
    for (const helper of ["safe-source"]) {
      const marker = `# BEGIN software/bootstrap/${helper}.bash`;
      expect(assembled.split("\n").filter((line) => line === marker)).toHaveLength(1);
    }
  });

  it.each(PROFILE_PARTIALS)("keeps installer helpers out of %s", (profilePath) => {
    expect(fs.readFileSync(profilePath, "utf8")).not.toContain(COMMON_FUNCTIONS_SOURCE);
  });
});

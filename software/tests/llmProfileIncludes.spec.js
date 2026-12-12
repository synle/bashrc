/** Keep installer-only helpers out of interactive LLM profile partials. */
import fs from "fs";
import { describe, expect, it } from "vitest";

/** SOURCE directive that would inline the full installer helper library. */
const COMMON_FUNCTIONS_SOURCE = "# SOURCE | software/bootstrap/common-functions.bash";
/** LLM profile partials that previously duplicated the installer helper library. */
const PROFILE_PARTIALS = [
  "software/scripts/advanced/llm/opencode/opencode.profile.bash",
  "software/scripts/advanced/llm/pi/pi.profile.bash",
  "software/scripts/advanced/llm/ollama.profile.bash",
];

describe("LLM profile source dependencies", () => {
  it.each(PROFILE_PARTIALS)("keeps installer helpers out of %s", (profilePath) => {
    expect(fs.readFileSync(profilePath, "utf8")).not.toContain(COMMON_FUNCTIONS_SOURCE);
  });
});

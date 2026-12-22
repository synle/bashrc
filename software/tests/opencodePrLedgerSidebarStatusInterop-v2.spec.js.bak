import { describe, expect, it, vi } from "vitest";

vi.mock("../scripts/advanced/llm/opencode/pr-ledger-sidebar/status.cjs", () => ({
  default: undefined,
  REASON_ICONS: { UNKNOWN: "?" },
  getStatusTagTone: (tag) => (tag === "[draft]" ? "warning" : undefined),
}));

const { parsePrTitleTokens } = await import("../scripts/advanced/llm/opencode/pr-ledger-sidebar/model.mjs");

describe("OpenCode PR ledger sidebar status module interop", () => {
  it("parses status titles when the loader exposes named exports without a default", () => {
    expect(parsePrTitleTokens("? [draft] Waiting")).toEqual([
      { type: "text", value: "?" },
      { type: "text", value: " " },
      { type: "tag", value: "[draft]", displayValue: "[DRAFT]\u00b7", tone: "warning" },
      { type: "text", value: " Waiting" },
    ]);
  });
});

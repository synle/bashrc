/** Verifies the plain-text normalizer used by Markdown guidance assertions. */
import { describe, expect, it } from "vitest";
import { stripMarkdown } from "./markdown.helpers.js";

describe("stripMarkdown", () => {
  it("keeps visible prose without headings, emphasis, links, or list markers", () => {
    const markdown = "## Rules\n\n- **Read `AGENTS.md`**\n- [Use _the workflow_](./workflow.md)\n- [x] ~~Done~~\n<!-- hidden -->";

    expect(stripMarkdown(markdown)).toBe("Rules\n\nRead AGENTS.md\nUse the workflow\nDone");
  });

  it("preserves literal identifiers, placeholders and code", () => {
    const markdown = "Keep `needs_user`, `<<ROOT>>`, `@<pr-author-login> Fixed in <SHA>`.\n\n```sh\n# keep this comment\n- literal\n```";

    expect(stripMarkdown(markdown)).toBe("Keep needs_user, <<ROOT>>, @<pr-author-login> Fixed in <SHA>.\n\n# keep this comment\n- literal");
  });
});

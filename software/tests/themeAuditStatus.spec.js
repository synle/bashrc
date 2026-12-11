/** Verifies that current closure and retained historical evidence cannot be confused. */
import { describe, expect, it } from "vitest";
import fs from "fs";
import crypto from "crypto";
import ts from "typescript";

const raw = fs.readFileSync("theme/audit.jsonc", "utf8");
const audit = ts.parseConfigFileTextToJson("theme/audit.jsonc", raw).config;

describe("current theme audit ledger", () => {
  it("retains the original 436-pair historical snapshot without changing its values", () => {
    const historical = Object.fromEntries(audit.historicalEvidence.retainedLegacyFields.map((key) => [key, audit[key]]));
    const digest = crypto.createHash("sha256").update(JSON.stringify(historical)).digest("hex");
    expect(digest).toMatchInlineSnapshot();
    expect(audit.historicalEvidence.semanticSha256).toBe(digest);
    expect((audit.measurements).length).toMatchInlineSnapshot();
    expect(audit.purpose).toContain("historical only");
  });
  it("marks the requested code fixes closed without claiming native appearance or a whole-build pass", () => {
    expect(audit.currentIssues.find((issue) => issue.id === "windows_all_profile_content").status).toMatchInlineSnapshot();
    expect(audit.currentIssues.find((issue) => issue.id === "termux_shared_optout").status).toMatchInlineSnapshot();
    expect(audit.currentIssues.find((issue) => issue.id === "opacity_and_dimming").status).toMatchInlineSnapshot();
    expect(audit.currentIssues.find((issue) => issue.id === "native_token_consumption").status).toMatchInlineSnapshot();
    expect(audit.currentIssues.find((issue) => issue.id === "vim_full_plugin_inheritance").status).toMatchInlineSnapshot();
    expect(audit.currentIssues.find((issue) => issue.id === "main_release_gate").status).toMatchInlineSnapshot();
    expect(audit.currentIssues.find((issue) => issue.id === "copilot_custom_import").status).toMatchInlineSnapshot();
  });
  it("uses unique IDs and documented status values", () => {
    expect(new Set(audit.currentIssues.map((issue) => issue.id)).size).toBe(audit.currentIssues.length);
    expect(audit.currentIssues.every((issue) => Object.hasOwn(audit.statusDefinitions, issue.status))).toMatchInlineSnapshot();
  });
  it.each(audit.currentIssues)("keeps $id synchronized with the checklist and existing evidence paths", (issue) => {
    const markdown = fs.readFileSync("theme/AUDIT.md", "utf8");
    expect(markdown).toContain(`\`${issue.id}\``);
    expect(markdown).toContain(issue.title);
    expect(issue.evidence.length).toBeGreaterThan(0);
    expect(issue.evidence.every((file) => fs.existsSync(file))).toMatchInlineSnapshot();
  });
});

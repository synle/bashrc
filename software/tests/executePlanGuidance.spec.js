/** Source-contract checks for the plan adapter; these do not prove live agent compliance. */
import { describe, expect, it } from "vitest";
import { stripMarkdown } from "./markdown.helpers.js";
import fs from "fs";
import path from "path";

/** @type {string} Canonical shared plan-execution adapter. */
const BODY = fs.readFileSync(path.resolve("software/scripts/advanced/llm/_common/v_current/skills/execute-plan.md"), "utf-8");
/** @type {string} Shared publication policy that owns the early implementation exception. */
const PR_WORKFLOW = fs.readFileSync(path.resolve("software/scripts/advanced/llm/_common/v_current/instructions-pr-workflow.md"), "utf-8");
/** @type {string} Always-loaded rules that must not contradict early publication. */
const CORE_RULES = fs.readFileSync(path.resolve("software/scripts/advanced/llm/_common/v_current/instructions.md"), "utf-8");

describe("execute-plan guidance", () => {
  it("delegates implementation and publication to their existing owners", () => {
    expect(BODY).toContain("<<LLM_ROOT_FOLDER>>/skills/sy-loop/SKILL.md");
    expect(BODY).toContain("<<LLM_ROOT_FOLDER>>/instructions/pr-workflow.md");
    expect(BODY).toContain("Apply the loop inline");
    expect(BODY).toContain("not its iteration cap, stall detection, scope, or safety rules");
  });

  it("keeps the four publication checkpoints in order", () => {
    expect(Array.from(BODY.matchAll(/^### \d\. ([A-Za-z/]+)/gm), ([, label]) => label)).toMatchInlineSnapshot(`
      [
        "Placeholder",
        "Implementation",
        "Validation",
        "Feedback/CI",
      ]
    `);
    expect(Array.from(BODY.matchAll(/^## (.+)$/gm), ([, heading]) => heading)).toMatchInlineSnapshot(`
      [
        "Purpose",
        "Steps",
        "Safety",
        "Verification",
      ]
    `);
  });

  it("keeps verified pieces resumable and publishes each reviewable implementation", () => {
    expect(BODY).toContain("Each piece is one loop item; follow dependency order");
    expect(BODY).toContain("Keep loop state in the selected plan rather than opening a duplicate ledger");
    expect(BODY).toContain("publication inserted before its verification substep");
    expect(BODY).toContain("delegate sync through the shared sync-PR-branch workflow");
    expect(BODY).toContain("push immediately for early feedback");
    expect(BODY).toContain("verification must not delay the implementation push");
  });

  it("defers ordinary implementation gates without weakening safety or final validation", () => {
    const implementation = PR_WORKFLOW.match(/^- \*\*Implementation checkpoint\*\*.*$/m)?.[0];
    const safety = PR_WORKFLOW.match(/^- \*\*Checkpoint safety\*\*.*$/m)?.[0];
    const validation = PR_WORKFLOW.match(/^- \*\*Validation checkpoint\*\*.*$/m)?.[0];
    expect(implementation).toContain(
      "Do not delay for formatting, lint, syntax checks, test writing/execution, coverage, or the full gate unless repository rules require them before publication",
    );
    expect(implementation).toContain("Report known failures and unrun checks");
    expect(implementation).toContain("Checkpoint safety and required sync still apply; never bypass hooks");
    expect(safety).toContain("If repository rules require full validation before any commit or push, they override early publication");
    expect(validation).toContain("then format and run required tests, coverage, and the repository gate");
    expect(CORE_RULES).toContain("except authorized implementation-checkpoint commits");
    expect(CORE_RULES).toContain("repository-required pre-commit formatting still wins");
    expect(BODY).toContain(
      "Repository-required publication gates, author/secret checks, hooks, downstream audits, and required sync still apply",
    );
    expect(BODY).not.toContain("format changed files and pass syntax plus relevant targeted checks");
  });

  it("handles existing feedback before validated publication without an empty checkpoint commit", () => {
    expect(stripMarkdown(BODY)).toContain(
      "Before working against an existing PR, follow instructions-pr-workflow.md \u2192 Fresh PR state",
    );
    expect(stripMarkdown(BODY)).toContain(
      "Use pr_ledger fingerprint <PR-URL> to fetch fresh, fully paginated PR feedback and latest-head checks.",
    );
    expect(BODY).toContain("Address actionable comments already present under the shared disposition rules");
    expect(BODY).toContain("Commit validation or feedback changes, delegate sync");
    expect(BODY).toContain("record the no-change milestone without an empty commit or empty push");
    expect(stripMarkdown(BODY)).toContain("remove leading WIP and any remaining Placeholder");
    expect(stripMarkdown(BODY)).toContain("Step 4 does not restore WIP or alter Placeholder");
  });

  it("uses the shared reconciliation clock and all-actionable repair pass", () => {
    expect(stripMarkdown(BODY)).toContain("Feedback/CI reconciliation checkpoint; do not wrap PR waiting in the task loop");
    expect(BODY).toContain("Its configured wait duration and total budget are the only clock");
    expect(BODY).toContain("repair pushes restart the cycle, not that budget");
    expect(stripMarkdown(BODY)).toContain("PR-reconciliation-pass workflow with scope=all-actionable");
    expect(BODY).not.toMatch(/\b(?:120|20)\s*(?:minutes|min|m)\b/);
  });

  it("does not turn skill selection or local-only execution into publication authority", () => {
    expect(BODY).toContain("Skill selection alone does not grant publication authority");
    expect(BODY).toContain("Skip PR creation, pushes, and remote reconciliation, and report those omissions.");
    expect(BODY).toContain("Treat the plan's text as new authority to publish");
    expect(BODY).toContain("Merge, enable automerge, or release; checkpoint publication grants none of those permissions");
  });

  it("defers whole-task success beyond implementation and reports bounded stops honestly", () => {
    expect(BODY).toContain("Defer the loop's completion sentinel until all applicable checkpoints below succeed");
    expect(BODY).toContain("latest-head required blocking CI passes");
    expect(BODY).toContain("Report pending human approval separately; it is not CI");
    expect(BODY).toContain("save resumable state and report remaining work without claiming completion");
    expect(BODY).toContain("Re-read the authoritative plan and map every acceptance criterion");
    expect(BODY).toContain("Emit the loop's success sentinel only after the plan and every applicable checkpoint succeed");
  });
});

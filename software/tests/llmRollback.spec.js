/** Source integrity checks for the restored guidance; these do not prove agent runtime compliance. */
import { describe, expect, it } from "vitest";
import { stripMarkdown } from "./markdown.helpers.js";
import fs from "fs";
import path from "path";

/** @type {string} Canonical active guidance folder. */
const SOURCE_FOLDER = path.resolve("software/scripts/advanced/llm/_common/v_current");
/** @type {string[]} Restored workflows that must not depend on deleted scheduling guidance. */
const WORKFLOWS = ["babysit-pr", "review-pr"];

describe("restored guidance integrity", () => {
  it.each(WORKFLOWS)("keeps %s independent of retired skills and named workers", (name) => {
    const body = fs.readFileSync(path.join(SOURCE_FOLDER, "skills", `${name}.md`), "utf-8");
    expect(body).not.toMatch(/sy-pr-loop|sy-execute-plan|sy-agent-pr-/);
    expect(stripMarkdown(body)).toContain("Explicit PR lists");
  });

  it.each(["sy-merge", "sy-release", "sy-close-stale-prs", "sy-create-pr", "sy-draft-pr"])(
    "keeps active guidance independent of retired utility %s",
    (name) => {
      const instructions = fs.readdirSync(SOURCE_FOLDER).filter((entry) => entry.startsWith("instructions") && entry.endsWith(".md"));
      const skillsFolder = path.join(SOURCE_FOLDER, "skills");
      const skills = fs.readdirSync(skillsFolder).filter((entry) => entry.endsWith(".md"));
      const files = [
        ...instructions.map((entry) => path.join(SOURCE_FOLDER, entry)),
        ...skills.map((entry) => path.join(skillsFolder, entry)),
      ].filter((file) => !file.includes(".secret.") && fs.lstatSync(file).isFile());
      const references = files.filter((file) => fs.readFileSync(file, "utf8").includes(name));
      expect(references).toMatchInlineSnapshot(`[]`);
    },
  );

  it("keeps plain-English synchronization routing and release permission boundaries without retired aliases", () => {
    const workflow = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions-pr-workflow.md"), "utf8");
    const babysit = fs.readFileSync(path.join(SOURCE_FOLDER, "skills/babysit-pr.md"), "utf8");
    expect(workflow).toContain("floor/default first");
    expect(workflow).toContain("upstream default branch last");
    expect(workflow).toContain("stopped-for-human");
    expect(workflow).toContain("needs-human");
    expect(stripMarkdown(workflow)).toContain("Release is never automatic.");
    expect(babysit).toContain("Do not merge or newly enable automerge");
  });

  it("owns the three PR lifecycle transitions in shared guidance", () => {
    const workflow = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions-pr-workflow.md"), "utf8");
    const placeholder = workflow.split("\n").find((line) => line.startsWith("- **Placeholder checkpoint**"));
    const implementation = workflow.split("\n").find((line) => line.startsWith("- **Implementation checkpoint**"));
    const validation = workflow.split("\n").find((line) => line.startsWith("- **Validation checkpoint**"));
    expect(placeholder).toBeDefined();
    expect(placeholder).toContain("one empty placeholder commit");
    expect(stripMarkdown(placeholder)).toContain("both WIP and Placeholder");
    expect(stripMarkdown(implementation)).toContain("remove only Placeholder");
    expect(stripMarkdown(implementation)).toContain("retain WIP");
    expect(validation).toContain("current actionable PR feedback");
    expect(stripMarkdown(validation)).toContain("remove WIP and any remaining Placeholder");
  });

  it("routes plan publication directly through the shared placeholder checkpoint", () => {
    const execute = fs.readFileSync(path.join(SOURCE_FOLDER, "skills/execute-plan.md"), "utf8");
    expect(stripMarkdown(execute)).toContain("Placeholder checkpoint");
    expect(execute).not.toContain("available draft-PR workflow");
    expect(stripMarkdown(execute)).toContain("remove only Placeholder");
  });

  it("includes the active persona source rather than an archived copy", () => {
    const instructions = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions.md"), "utf-8");
    expect(instructions).toContain("<!-- BEGIN software/scripts/advanced/llm/_common/v_current/instructions-persona.md -->");
    expect(instructions).not.toMatch(/<!-- (?:BEGIN|END) software\/scripts\/advanced\/llm\/_common\/v\d/);
  });
});

describe("explicit PR workflow contracts", () => {
  it("shares one capped watch loop across every selected review and babysit target", () => {
    const workflow = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions-pr-workflow.md"), "utf8");
    const babysit = fs.readFileSync(path.join(SOURCE_FOLDER, "skills/babysit-pr.md"), "utf8");
    const review = fs.readFileSync(path.join(SOURCE_FOLDER, "skills/review-pr.md"), "utf8");

    expect(stripMarkdown(workflow)).toContain("PR watch loop");
    expect(stripMarkdown(workflow)).toContain("one absolute deadline of <<SY_PR_WATCH_BUDGET_HOURS>> hours");
    expect(workflow).toContain("20-minute quiet interval");
    expect(workflow).toContain("every selected PR is complete or ineligible");
    expect(stripMarkdown(workflow)).toContain(
      "A worker checkpoint or terminal brief, first pass, no-write review, unchanged fingerprint, or needs_user blocker does not complete the parent invocation.",
    );
    expect(workflow).toContain("Never signal task completion or return a final report while any assigned worker remains active");
    expect(workflow).toContain("At every poll, revalidate parked blockers without repeating actions that need user input.");
    expect(stripMarkdown(review)).toContain("PR watch loop");
    expect(review).toContain("Base freshness is not a review completion condition");
    expect(stripMarkdown(review)).toContain(
      "A no-write review, unchanged poll, worker checkpoint, or needs_user blocker is not a terminal result.",
    );
    expect(stripMarkdown(babysit)).toContain("PR watch loop");
    expect(babysit).toContain("floor/default branch and every open ancestor");
    expect(stripMarkdown(babysit)).toContain("A parked needs_user target remains in the poll set");
  });

  it("requires all initial PR visits before either workflow starts watching", () => {
    const workflow = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions-pr-workflow.md"), "utf8");
    expect(workflow).toContain("Before polling, complete the initial visit for every target.");
    expect(stripMarkdown(workflow)).toContain("Mark unfinished targets paused, not complete.");
  });

  it("keeps an evidence-blocked PR eligible for a later sweep after a bounded read retry", () => {
    const workflow = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions-pr-workflow.md"), "utf8");
    expect(workflow).toContain("retry an interrupted per-PR evidence read once within its time budget");
    expect(workflow).toContain("Count that outcome as an initial checkpoint, not a completed review or repair.");
    expect(workflow).toContain("Continue other targets and retry the blocked target on the next sweep.");
  });

  it("compares check attempts on the exact head and keeps human gates separate", () => {
    const workflow = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions-pr-workflow.md"), "utf8");
    expect(workflow).toContain("compare the exact check run and attempt IDs, outcomes, and required status on the current head");
    expect(workflow).toContain("Keep human gates separate from CI.");
  });

  it("tracks review evidence and blockers by identity rather than aggregate labels", () => {
    const workflow = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions-pr-workflow.md"), "utf8");
    expect(workflow).toContain(
      "compare the reviewer, reviewed commit, and whether the review remains active, was dismissed, or was superseded",
    );
    expect(workflow).toContain("verify an eligible reviewer's explicit LGTM on the current head");
    expect(workflow).toContain("Compare the specific blockers and their owners when known");
    expect(workflow).toContain("compare each reply's thread membership");
    expect(workflow).toContain("compare relevant reaction types and actor identities");
  });

  it.each(["review-pr", "babysit-pr", "refresh-pending", "pr-reconciliation-pass", "list-prs", "execute-plan"])(
    "routes %s to the shared PR fingerprint collector",
    (skill) => {
      const body = fs.readFileSync(path.join(SOURCE_FOLDER, "skills", `${skill}.md`), "utf8");
      expect(stripMarkdown(body)).toContain("pr_ledger fingerprint <PR-URL>");
    },
  );

  it("routes evidence changes without treating an incomplete comparison as unchanged", () => {
    const workflow = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions-pr-workflow.md"), "utf8");
    expect(workflow).toContain("Compare the exact PR title every round, even when the head SHA is unchanged.");
    expect(workflow).toContain("recheck title-based eligibility and scope");
    expect(workflow).toContain("recheck the live default-branch migration head and competing open migration PRs every round");
    expect(workflow).toContain("Review the current diff when the head or diff changes.");
    expect(workflow).toContain("Reread the affected thread when a reply or other thread evidence changes.");
    expect(workflow).toContain("Reassess the verdict or next action when CI, approvals, or blockers change");
    expect(stripMarkdown(workflow)).toContain("Every round, collect live evidence with pr_ledger fingerprint <PR-URL>");
    expect(workflow).toContain("the same PR and fingerprint version");
    expect(stripMarkdown(workflow)).toContain("comparisonIncomplete: true");
    expect(workflow).toContain("do not substitute a homegrown fingerprint");
    expect(stripMarkdown(workflow)).toContain("report comparison incomplete, not unchanged");
    expect(workflow).toContain("An incomplete comparison does not count toward the quiet interval.");
  });

  it("recovers a failed watch wait without a browser or a new deadline", () => {
    const workflow = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions-pr-workflow.md"), "utf8");
    expect(workflow).toContain("Never use Playwright or another browser tool as a timer.");
    expect(workflow).toContain("try one supported fallback toward the same poll time and deadline");
    expect(workflow).toContain("If no supported wait can continue the invocation, report the watch as incomplete");
  });
});

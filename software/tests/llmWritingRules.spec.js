/** Verifies shared prose limits and meaning-preserving guidance authoring checks. */
import { beforeEach, describe, expect, it } from "vitest";
import { stripMarkdown } from "./markdown.helpers.js";
import { getIndexConstant, getIndexFunction, loadScriptHelpers, setSandboxGlobal } from "./setup.js";
import fs from "fs";
import path from "path";

/** @type {string} Active shared guidance source folder. */
const SOURCE_FOLDER = "software/scripts/advanced/llm/_common/v_current";
/** @type {string} Shared tuning token used by both authoring surfaces. */
const SENTENCE_LIMIT_TOKEN = "<<SY_PROSE_SENTENCE_MAX_WORDS>>";
/** @type {string} Canonical short labels repeated verbatim at each writing-rule entry point. */
const WRITING_CHECKLIST = [
  "Apply Writing Rules from instructions.md.",
  "One idea per sentence.",
  "ASD-STE100-inspired sentence limit.",
  "Meaning never dropped.",
  "No theater.",
  "Trim restatement, never a rule.",
  "Preserve named-rule names verbatim.",
  "Meaning has one home.",
  "The environment is a source of truth.",
  "Never invent a rule while cleaning.",
].join("\n");
/** @type {string} Light cleanup skill source, including its generated writing fragment. */
const cleanup = fs.readFileSync(path.join(SOURCE_FOLDER, "skills/clean-instructions.md"), "utf-8");
/** @type {string} Full cleanup skill source, including its generated writing fragment. */
const cleanupFull = fs.readFileSync(path.join(SOURCE_FOLDER, "skills/clean-instructions-full.md"), "utf-8");
/** @type {string} Canonical source shared by both cleanup skills. */
const cleanupWriting = fs.readFileSync(path.join(SOURCE_FOLDER, "clean-instructions-writing.partial.md"), "utf-8");

beforeEach(() => loadScriptHelpers("software/scripts/advanced/llm/llm-common.js"));

describe("shared guidance sentence limit", () => {
  it.each(["instructions.md", "skills/clean-instructions.md", "skills/clean-instructions-full.md"])(
    "renders the existing default limit in %s",
    (sourceName) => {
      const source = fs.readFileSync(path.join(SOURCE_FOLDER, sourceName), "utf-8");
      const rendered = getIndexFunction("resolveLLMDocPlaceholders")(source);

      expect(source).toContain(SENTENCE_LIMIT_TOKEN);
      expect(rendered).toContain("at most 30 words per prose sentence");
      expect(rendered).not.toContain(SENTENCE_LIMIT_TOKEN);
    },
  );

  it.each(["instructions.md", "skills/clean-instructions.md", "skills/clean-instructions-full.md"])(
    "honors a shared limit change in %s",
    (sourceName) => {
      const tuning = getIndexConstant("LLM_DOC_TUNING_PLACEHOLDERS");
      setSandboxGlobal("LLM_DOC_TUNING_PLACEHOLDERS", { ...tuning, [SENTENCE_LIMIT_TOKEN]: "25" });
      const source = fs.readFileSync(path.join(SOURCE_FOLDER, sourceName), "utf-8");
      const rendered = getIndexFunction("resolveLLMDocPlaceholders")(source);

      expect(rendered).toContain("at most 25 words per prose sentence");
      expect(rendered).not.toContain("at most 30 words per prose sentence");
      expect(rendered).not.toContain(SENTENCE_LIMIT_TOKEN);
    },
  );
});

describe("shared milestone status guidance", () => {
  it("requires bounded, explicit progress updates from main agents and subagents", () => {
    const source = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions.md"), "utf-8");
    const rendered = getIndexFunction("resolveLLMDocPlaceholders")(source);

    expect(rendered).toContain("/instructions/progress-updates.md");
  });

  it("adds a round outcome before the step field for PR workflows", () => {
    const source = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions-progress-updates.md"), "utf8");
    const rendered = getIndexFunction("resolveLLMDocPlaceholders")(source);

    expect(rendered).toContain(
      "[<repo>] #<PR> \u00b7 <emoji> <STATUS> \u00b7 Round <N> \u00b7 <outcome> \u00b7 step <N>/<M> - <current step> \u00b7 <details>",
    );
    expect(rendered).toContain("Round 1 covers initial visits.");
    expect(rendered).not.toContain("pass <N>");
    expect(rendered).toContain("Never describe a proposed review as posted.");
  });

  it("gives PR watches one countdown line without inventing a total", () => {
    const source = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions-progress-updates.md"), "utf8");
    const workflow = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions-pr-workflow.md"), "utf8");
    const rendered = getIndexFunction("resolveLLMDocPlaceholders")(source);

    expect(rendered).toContain(
      "\u23ed\ufe0f Next: Round <N+1>[ of <TOTAL>] \u2014 <scope and task> \u2014 in <wait>, at <local time and zone> (Watch deadline: <local time and zone>)",
    );
    expect(stripMarkdown(rendered)).toContain("Omit of <TOTAL> for deadline-based watches without a fixed round count.");
    expect(rendered).toContain("Do not repeat the countdown in the status sentence or a separate next-poll line.");
    expect(stripMarkdown(workflow)).toContain("emit the line from PR watch countdown in instructions-progress-updates.md");
  });

  it("starts non-repository updates with the status emoji and no placeholder prefix", () => {
    const source = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions-progress-updates.md"), "utf8");
    const rendered = getIndexFunction("resolveLLMDocPlaceholders")(source);

    expect(rendered).toContain("omit the repository/PR prefix and its following separator; start with the status emoji");
    expect(rendered).toContain("Never invent a repository or PR.");
    expect(rendered).toContain("\ud83d\udfe1 IN PROGRESS \u00b7 step 2/3 - reviewing local notes \u00b7 notes read; next revise guidance.");
    expect(rendered).not.toMatch(/\[no repo\]/i);
    expect(rendered).not.toContain(SENTENCE_LIMIT_TOKEN);
    expect(rendered).toContain("Outside Git, omit the entire footer, including separators, metadata rows, and PR links.");
  });

  it("places verified branch and worktree context before the assignment's PR list", () => {
    const source = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions-progress-updates.md"), "utf8");
    const rendered = getIndexFunction("resolveLLMDocPlaceholders")(source);

    expect(rendered).toContain("append this block below every milestone update and its supporting explanation");
    expect(rendered).toContain("Include primary checkouts and linked worktrees.");
    expect(rendered).toContain(
      "---\nBranch: <branch name>\nWorktree: <absolute worktree root>\nPRs: <total count>\n- <verified PR URL>\n- <another verified PR URL>\n---",
    );
    expect(rendered).not.toContain("\nPR: ");
    expect(rendered).toContain(
      "Use the verified current branch and absolute root of the worktree executing this assignment, not another checkout.",
    );
  });

  it("lists all verified task PRs across repositories and worktrees with an exact deduplicated count", () => {
    const source = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions-progress-updates.md"), "utf8");
    const rendered = getIndexFunction("resolveLLMDocPlaceholders")(source);

    expect(rendered).toContain(
      "List every verified PR associated with this assignment, including PRs in other repositories or worktrees for the same task.",
    );
    expect(stripMarkdown(rendered)).toContain(
      "Place PRs: <total count> below Worktree:, followed by one complete verified URL per bullet.",
    );
    expect(rendered).toContain("Deduplicate URLs and set the count to the number of listed PRs.");
    expect(rendered).toContain("Refresh the list after creating or discovering an associated PR.");
  });

  it("omits an empty PR list without treating failed discovery as proof of absence", () => {
    const source = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions-progress-updates.md"), "utf8");
    const rendered = getIndexFunction("resolveLLMDocPlaceholders")(source);

    expect(stripMarkdown(rendered)).toContain("When no verified PR applies, omit PRs: and its bullets.");
    expect(rendered).toContain(
      "If discovery fails or remains incomplete, report that gap; do not claim the list is complete or that no PR exists.",
    );
    expect(rendered).toContain("---\nBranch: feature/snapshot-comments\nWorktree: /workspace/widget-store-snapshot-comments\n---");
  });

  it("uses muted grey where supported and plain text without terminal escapes otherwise", () => {
    const source = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions-progress-updates.md"), "utf8");
    const rendered = getIndexFunction("resolveLLMDocPlaceholders")(source);

    expect(rendered).toContain("Render the separators and metadata in muted grey when the output surface supports color");
    expect(rendered).toContain("never use red or green for this block");
    expect(rendered).toContain("Otherwise, use plain text; never add raw ANSI or OSC escapes to agent replies.");
  });
});

describe("shared context recovery", () => {
  it("recovers from task artifacts before consulting explicitly requested same-project session history", () => {
    const source = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions.md"), "utf8");
    const context = source.split("## Context Hygiene & Handoff\n", 2)[1].split("\n## ", 1)[0];

    expect(context).toContain("Recover from task artifacts first.");
    expect(context).toContain(
      "Read local agent session history only when the user explicitly requests it, and only for the selected project.",
    );
    expect(context).toContain("Preserve tool definitions and schemas verbatim; never summarize callable parameter names or types.");
    expect(context).toContain("Agent agreement is not independent proof because agents share priors.");
  });
});

describe("shared skill invocation semantics", () => {
  it("loads workflow instructions inline without treating shell launchers as prerequisites", () => {
    const source = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions.md"), "utf8");
    const skills = source.split("## Agent Skills\n", 2)[1].split("\n## ", 1)[0];
    expect(stripMarkdown(skills)).toContain("Skill invocation");
    expect(skills).toContain("host's skill tool");
    expect(stripMarkdown(skills)).toContain("canonical SKILL.md");
    expect(skills).toContain("execute inline");
    expect(skills).toContain("same-named terminal launchers as skill prerequisites");
    expect(skills).toContain("Starting another agent requires separate authority.");
    expect(skills).toContain("Native-tool checks and mandatory safety gates remain independent.");
  });

  it("preserves skill homes, discovery, portability, and ownership while tightening the section", () => {
    const source = fs.readFileSync(path.join(SOURCE_FOLDER, "instructions.md"), "utf8");
    const skills = source.split("## Agent Skills\n", 2)[1].split("\n## ", 1)[0];
    expect(skills).toContain("Repo-local skills win collisions.");
    expect(skills).toContain("<repo>/.agents/skills/<name>/SKILL.md");
    expect(skills).toContain("~/.agents/skills/<name>/SKILL.md");
    expect(skills).toContain("registry-owned sources/deployment");
    expect(skills).toContain("CLI-native and plugin locations");
    expect(skills).toContain("preserve content when consolidating");
    expect(skills).toContain("verified CLI discovery");
    expect(skills).toContain("never duplicate bodies or overwrite unrelated files");
    expect(skills).toContain("kebab-case");
    expect(stripMarkdown(skills)).toContain("name and description");
    expect(skills).toContain("what it does and when to use it");
    expect(skills).toContain(".opencode/commands");
    expect(skills).toContain("same-commit registration");
    expect(skills).toContain("per-CLI command lists");
  });

  it("executes loaded sync steps inline without a same-named shell command and retains the secret gate", () => {
    const sync = fs.readFileSync(path.join(SOURCE_FOLDER, "skills/sync-pr-branch.md"), "utf8");
    expect(sync).toContain("Once loaded, execute these steps inline");
    expect(stripMarkdown(sync)).toContain("Do not probe or invoke a shell command named sy-sync-pr-branch");
    expect(sync).toContain("argument payload, not a shell command");
    const localGate = sync.split("8. **Pre-push gate, push, and report.**\n", 2)[1];
    expect(stripMarkdown(localGate)).toContain("scan pending commits for secrets under Secret Handling");
    expect(localGate).toContain("Verify the pending range against the actual remote destination");
  });

  it("requires publication checks before the server-side branch update", () => {
    const sync = fs.readFileSync(path.join(SOURCE_FOLDER, "skills/sync-pr-branch.md"), "utf8");
    const fastPath = sync.split("4. **Fast path", 2)[1].split("\n5. **Workspace.**", 1)[0];
    expect(fastPath).toContain("Require an open PR");
    expect(fastPath).toContain("Verify authorization and every applicable gate in Steps 7 and 8 before the remote update");
    expect(fastPath).toContain("If you cannot verify the exact update against those gates, use Step 5 instead.");
    expect(fastPath).toContain("Do not push again.");
  });

  it("keeps internal sync argument examples separate from terminal commands", () => {
    const body = fs.readFileSync(path.join(SOURCE_FOLDER, "skills/babysit-pr.md"), "utf8");
    expect(body.includes("`/sy-sync-pr-branch <PR-URL>")).toMatchInlineSnapshot(`false`);
    expect(body.includes("`<PR-URL> workspace=<resolved-checkout> server-side=never report=structured`")).toMatchInlineSnapshot(`true`);
  });

  it("requires clear dispositions, direct evidence links, and verified tracking-item closure", () => {
    const workflow = fs.readFileSync(`${SOURCE_FOLDER}/instructions-pr-workflow.md`, "utf8");
    const pass = fs.readFileSync(`${SOURCE_FOLDER}/skills/pr-reconciliation-pass.md`, "utf8");
    const babysit = fs.readFileSync(`${SOURCE_FOLDER}/skills/babysit-pr.md`, "utf8");

    expect(workflow).toContain("Give addressed work a clear disposition and linked evidence.");
    expect(workflow).toContain("issue, task, ticket, or finding");
    expect(workflow).toContain("Re-fetch the item and verify both the disposition and closed state");
    expect(stripMarkdown(pass)).toContain("Fixed in <SHA>");
    expect(stripMarkdown(pass)).toContain("Addressed");
    expect(pass).toContain("with verification and a link to the updated artifact at the pushed revision");
    expect(pass).toContain("re-fetch and verify that the reply is visible and the thread is resolved");
    expect(babysit).toContain("Give addressed work a clear disposition and linked evidence");
  });

  it("routes reviewer-owned closures through post or preview without duplicate fix replies", () => {
    const workflow = fs.readFileSync(`${SOURCE_FOLDER}/instructions-pr-workflow.md`, "utf8");
    const review = fs.readFileSync(`${SOURCE_FOLDER}/skills/review-pr.md`, "utf8");

    expect(workflow).toContain("The root comment's author must match the authenticated reviewer's GitHub login.");
    expect(workflow).toContain("Never resolve a thread started by another user or a bot");
    expect(workflow).toContain("If the PR author has already made the fix clear, resolve without adding a reply.");
    expect(stripMarkdown(workflow)).toContain("@<pr-author-login> Fixed in <SHA>");
    expect(stripMarkdown(review)).toContain("Resolve only your own review threads on another author's PR");
    expect(review).toContain("Include each proposed resolution and any required reply in the preview.");
    expect(review).toContain("A thread closure alone does not justify a new review verdict.");
  });

  it("retries authorized babysit closure without a new push or duplicate reply", () => {
    const babysit = fs.readFileSync(`${SOURCE_FOLDER}/skills/babysit-pr.md`, "utf8");
    const pass = fs.readFileSync(`${SOURCE_FOLDER}/skills/pr-reconciliation-pass.md`, "utf8");

    expect(babysit).toContain("even when no new commit is needed");
    expect(stripMarkdown(pass)).toContain("Rejected because <reason>");
    expect(pass).toContain("Reuse an existing verified disposition from your account instead of posting a duplicate.");
    expect(pass).toContain("Resolve only after the final disposition is visible and no part of the thread remains pending.");
  });

  it.each([
    `${SOURCE_FOLDER}/instructions-pr-workflow.md`,
    `${SOURCE_FOLDER}/skills/pr-reconciliation-pass.md`,
    `${SOURCE_FOLDER}/skills/babysit-pr.md`,
    "software/scripts/advanced/llm/_common/upstream-adapters.common.md",
  ])("keeps the shared invocation rule explicit at composition seam %s", (sourcePath) => {
    expect(stripMarkdown(fs.readFileSync(sourcePath, "utf8"))).toContain("Skill invocation");
  });
});

describe("shared writing checklist", () => {
  it("keeps one canonical writing fragment included in both cleanup skills", () => {
    const include = `<!-- BEGIN ${SOURCE_FOLDER}/clean-instructions-writing.partial.md -->`;
    expect(stripMarkdown(cleanupWriting)).toContain(`Hard rules\n\n${WRITING_CHECKLIST}\n\nChecklist details`);
    expect(cleanup).toContain(include);
    expect(cleanupFull).toContain(include);
    expect(stripMarkdown(cleanup)).toContain("Shared editorial passes");
    expect(stripMarkdown(cleanupFull)).toContain("Shared editorial passes");
  });

  it.each([
    ["AGENTS.md", `${SOURCE_FOLDER}/skills/clean-instructions.md`],
    [".agents/skills/bashrc-refresh-llm-guidance/SKILL.md", `${SOURCE_FOLDER}/skills/clean-instructions.md`],
    [`${SOURCE_FOLDER}/instructions.md`, "<<LLM_ROOT_FOLDER>>/skills/sy-clean-instructions/SKILL.md"],
    [`${SOURCE_FOLDER}/instructions-persona.md`, "<<LLM_ROOT_FOLDER>>/skills/sy-clean-instructions/SKILL.md"],
    [`${SOURCE_FOLDER}/skills/migrate-cross-agent-skills-and-context.md`, "<<LLM_ROOT_FOLDER>>/skills/sy-clean-instructions/SKILL.md"],
  ])("lists every label verbatim and points to full details in %s", (sourceName, checklistPath) => {
    const source = fs.readFileSync(sourceName, "utf-8");

    expect(stripMarkdown(source)).toContain(WRITING_CHECKLIST);
    expect(stripMarkdown(source)).toContain(checklistPath);
  });

  it("includes the short checklist only once in the always-loaded block", () => {
    const source = fs.readFileSync(`${SOURCE_FOLDER}/instructions.md`, "utf8");

    expect(stripMarkdown(source).split(WRITING_CHECKLIST).length - 1).toBe(1);
  });

  it.each(["instructions.md", "instructions-persona.md", "skills/migrate-cross-agent-skills-and-context.md"])(
    "renders usable light and full cleanup skill paths in %s",
    (sourceName) => {
      const source = fs.readFileSync(path.join(SOURCE_FOLDER, sourceName), "utf-8");
      const rendered = getIndexFunction("resolveLLMDocPlaceholders")(source);
      const skillsFolder = getIndexConstant("LLM_SHARED_SKILLS_FOLDER");

      expect(stripMarkdown(rendered)).toContain(`${skillsFolder}/sy-clean-instructions/SKILL.md`);
      expect(stripMarkdown(rendered)).toContain(`${skillsFolder}/sy-clean-instructions-full/SKILL.md`);
      expect(rendered).not.toContain("<<LLM_ROOT_FOLDER>>");
    },
  );
});

describe("guidance cleanup writing checks", () => {
  it("uses fixed light scope without mode or path arguments", () => {
    expect(stripMarkdown(cleanup)).toContain("always cleans every eligible repository-owned .md file");
    expect(cleanup).toContain("accepts no mode, path, or glob arguments");
    expect(stripMarkdown(cleanup)).toContain("Use sy-clean-instructions-full");
    expect(cleanup).not.toContain("mode=<value>");
  });

  it("uses full repository evidence only in the separately registered full skill", () => {
    expect(cleanupFull).toContain("every readable, non-ignored, non-generated repository file as evidence");
    expect(cleanupFull).toContain("accepts no mode, path, or glob arguments");
    expect(stripMarkdown(cleanupFull)).toContain("Use sy-clean-instructions for focused routine cleanup");
    expect(cleanupFull).toContain("Review every readable, non-ignored, non-generated repository file as evidence");
  });

  it("requires an evidence-backed audit and change ledger before full cleanup", () => {
    const fullReadStep = cleanupFull.indexOf("### 1. Inventory and full read");
    const auditStep = cleanupFull.indexOf("### 2. Verify the audit");
    const planStep = cleanupFull.indexOf("### 3. Plan changes");
    const cleanupStep = cleanupFull.indexOf("### 4. Clean every eligible Markdown file");
    const verifyStep = cleanupFull.indexOf("### 6. Verify");

    expect(fullReadStep).toBeGreaterThanOrEqual(0);
    expect(auditStep).toBeGreaterThan(fullReadStep);
    expect(planStep).toBeGreaterThan(auditStep);
    expect(cleanupStep).toBeGreaterThan(planStep);
    expect(verifyStep).toBeGreaterThan(cleanupStep);
    expect(cleanupFull).toContain("Read each accessible file fully before editing Markdown");
    expect(cleanupFull).toContain("Record each file's owner, purpose, intended readers");
    expect(cleanupFull).toContain("Check factual claims, paths, headings, identifiers, versions, dates");
    expect(cleanupFull).toContain("mark each item verified, incorrect, or unverified");
    expect(cleanupFull).toContain("create a disposition ledger for each proposed change");
    expect(cleanupFull).toContain("Validate Markdown structure");
    expect(cleanupFull).toContain("Recheck internal links, anchors, and cross-references against current targets.");
  });

  it("requires controlled English without inventing actors or weakening conditions", () => {
    expect(cleanupWriting).toContain("ASD-STE100-inspired controlled English");
    expect(cleanupWriting).toContain("active voice");
    expect(cleanupWriting).toContain("one established term per concept");
    expect(cleanupWriting).toContain("Keep conditions and exceptions attached to their actions.");
    expect(cleanupWriting).toContain("Never invent an actor or certainty to force active voice.");
  });

  it("preserves negation, exact numbers and units, and safety boundaries", () => {
    expect(stripMarkdown(cleanupWriting)).toContain("Meaning never dropped.");
    expect(cleanupWriting).toContain("Optional articles may go.");
    expect(stripMarkdown(cleanupWriting)).toContain("Never drop not, never, no, or only.");
    expect(cleanupWriting).toContain("Keep numbers and units exact.");
    expect(cleanupWriting).toContain("safety gates");
  });

  it("excludes theatrical phrasing and unnecessary chatter while retaining required checkpoints", () => {
    expect(stripMarkdown(cleanupWriting)).toContain("No theater.");
    expect(cleanupWriting).toContain('No "me think", roleplay, or chatter between tool calls.');
    expect(cleanupWriting).toContain("Keep required progress checkpoints.");
    expect(cleanupWriting).toContain("If Caveman phrasing is not shorter, use plain prose.");
    expect(cleanupWriting).toContain("Write rules and skills in precise standard English.");
  });
});

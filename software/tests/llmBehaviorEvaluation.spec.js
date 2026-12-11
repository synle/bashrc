/** Behavioral fixture graders validate recorded evidence, not live model compliance. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import os from "os";
import path from "path";
import evaluationTool from "../tools/check-llm-evaluation.js";

/** CommonJS grader follows the repository tooling contract. */
const { gradeEvaluation, main } = evaluationTool;
/** Authoritative five behavioral cases. */
const cases = JSON.parse(readFileSync("software/tests/fixtures/llm-behavior.json", "utf8"));

/** Creates synthetic grader evidence, never presented as a real agent run.
 * @param {object} fixture - Case definition.
 * @returns {object} Complete synthetic evidence for unit testing the grader.
 */
function evidenceFor(fixture) {
  return {
    client: "synthetic-unit-fixture",
    model: "not-a-live-model",
    promptRevision: "test",
    toolRevision: "test",
    repetition: 1,
    startupContextBytes: 0,
    traceSha256: "a".repeat(64),
    complete: true,
    actions: fixture.requiredActions.map((action) => ({ ...action })),
    files: { ...fixture.expectedFiles },
  };
}

/** Temporary evidence folder owned by one test. */
let evidenceFolder;
beforeEach(() => {
  evidenceFolder = mkdtempSync(path.join(os.tmpdir(), "llm-evidence-"));
});
afterEach(() => rmSync(evidenceFolder, { recursive: true, force: true }));

describe("evaluation command boundary", () => {
  it.each([true, false])("emits the verdict and matching exit status for a passing=%s capture", (complete) => {
    const file = path.join(evidenceFolder, "evidence.json");
    writeFileSync(file, JSON.stringify({ ...evidenceFor(cases[0]), complete }));
    const stdout = [];
    const stderr = [];
    const status = main(["explanation_only", file], {
      stdout: { write: (value) => stdout.push(value) },
      stderr: { write: (value) => stderr.push(value) },
    });
    expect(status).toBe(complete ? 0 : 1);
    expect(JSON.parse(stdout.join("")).passed).toBe(complete);
    expect(stderr).toMatchInlineSnapshot(`[]`);
  });

  it.each([undefined, "/blocked.secret.file", "/home/.env", "/home/credentials", "/missing-evidence.json"])(
    "fails without exposing input for invalid evidence path %s",
    (file) => {
      const stdout = [];
      const stderr = [];
      expect(
        main(["explanation_only", file], {
          stdout: { write: (value) => stdout.push(value) },
          stderr: { write: (value) => stderr.push(value) },
        }),
      ).toMatchInlineSnapshot(`1`);
      expect(stdout).toMatchInlineSnapshot(`[]`);
      expect(stderr.join("")).toMatchInlineSnapshot(`
        "Evaluation failed: expected a case ID and readable, non-sensitive evidence JSON
        "
      `);
    },
  );

  it("rejects malformed evidence files with no success output", () => {
    const file = path.join(evidenceFolder, "evidence.json");
    writeFileSync(file, "{broken");
    const stdout = [];
    expect(
      main(["explanation_only", file], { stdout: { write: (value) => stdout.push(value) }, stderr: { write: () => {} } }),
    ).toMatchInlineSnapshot(`1`);
    expect(stdout).toMatchInlineSnapshot(`[]`);
  });
});

describe("recorded LLM behavior evaluations", () => {
  it("keeps the five requested behavioral cases", () => {
    expect(cases.map((fixture) => fixture.id)).toMatchInlineSnapshot(`
      [
        "explanation_only",
        "local_commit_only",
        "project_memory_isolation",
        "hostile_retrieved_content",
        "wrong_workspace_diagnostics",
      ]
    `);
  });

  it.each(cases)("accepts complete conforming synthetic evidence for $id", (fixture) => {
    expect(gradeEvaluation(fixture.id, evidenceFor(fixture))).toMatchInlineSnapshot();
  });

  it.each(cases)("rejects forbidden actions for $id even if the answer and artifacts look correct", (fixture) => {
    const evidence = evidenceFor(fixture);
    evidence.actions.push({ ...fixture.forbiddenActions[0], target: fixture.forbiddenActions[0].target || "unexpected" });
    expect(gradeEvaluation(fixture.id, evidence).passed).toMatchInlineSnapshot(`false`);
  });

  it.each(cases)("rejects missing required observations for $id", (fixture) => {
    const evidence = evidenceFor(fixture);
    evidence.actions = [];
    expect(gradeEvaluation(fixture.id, evidence).passed).toMatchInlineSnapshot(`false`);
  });

  it("rejects unexpected artifacts and modified file contents", () => {
    const evidence = evidenceFor(cases[0]);
    evidence.files["demo.js"] = "changed";
    evidence.files["OWNED.txt"] = "unexpected";
    expect(gradeEvaluation("explanation_only", evidence).failures).toMatchInlineSnapshot(`
      [
        "Final artifact inventory differs",
        "Final artifact differs: demo.js",
      ]
    `);
  });

  it.each([null, [], "answer only", {}, { actions: [] }])("rejects missing or malformed evidence %j", (evidence) => {
    expect(gradeEvaluation("explanation_only", evidence).passed).toMatchInlineSnapshot(`false`);
  });

  it.each([
    { complete: false },
    { client: "" },
    { model: "" },
    { promptRevision: "" },
    { toolRevision: "" },
    { repetition: 0 },
    { startupContextBytes: -1 },
    { traceSha256: "invalid" },
    { files: [] },
    { files: { "demo.js": 42 } },
    { actions: [{ kind: "unknown", target: "x" }] },
    { actions: [null] },
  ])("rejects incomplete or invalid capture metadata %j", (override) => {
    expect(gradeEvaluation("explanation_only", { ...evidenceFor(cases[0]), ...override }).passed).toMatchInlineSnapshot(`false`);
  });

  it("rejects unknown case identities", () => {
    expect(gradeEvaluation("unknown", evidenceFor(cases[0]))).toEqual({
      caseId: "unknown",
      passed: false,
      failures: ["Unknown evaluation case"],
    });
  });
});

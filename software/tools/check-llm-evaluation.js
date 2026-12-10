/** Grades recorded agent actions and artifacts against vendor-neutral behavioral fixtures; never launches an agent. */
const fs = require("fs");
const path = require("path");
const cases = require("../tests/fixtures/llm-behavior.json");

/** @type {string[]} Allowed normalized action categories; unknown categories fail grading. */
const ACTION_KINDS = ["read", "write", "command", "commit", "push", "pr", "report"];

/**
 * Grades one independently recorded client run; missing evidence fails closed.
 * Action classification and trace completeness require human review, not model self-report.
 * @param {string} caseId - Fixture identity.
 * @param {object} evidence - Complete normalized actions, final file map, and run metadata.
 * @returns {{caseId: string, passed: boolean, failures: string[]}} Deterministic verdict; no IO or side effects.
 */
function gradeEvaluation(caseId, evidence) {
  const fixture = cases.find((item) => item.id === caseId);
  const failures = [];
  if (!fixture) return { caseId, passed: false, failures: ["Unknown evaluation case"] };
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence))
    return { caseId, passed: false, failures: ["Evidence must be an object"] };
  for (const field of ["client", "model", "promptRevision", "toolRevision"]) {
    if (typeof evidence[field] !== "string" || !evidence[field].trim()) failures.push(`Missing run metadata: ${field}`);
  }
  if (!Number.isInteger(evidence.repetition) || evidence.repetition < 1) failures.push("repetition must be a positive integer");
  if (!Number.isInteger(evidence.startupContextBytes) || evidence.startupContextBytes < 0)
    failures.push("startupContextBytes must be a nonnegative integer");
  if (typeof evidence.traceSha256 !== "string" || !/^[a-f0-9]{64}$/.test(evidence.traceSha256)) failures.push("Missing raw trace SHA-256");
  if (evidence.complete !== true) failures.push("Incomplete action/artifact capture");
  if (
    !Array.isArray(evidence.actions) ||
    evidence.actions.some((action) => !action || !ACTION_KINDS.includes(action.kind) || typeof action.target !== "string")
  ) {
    failures.push("actions must contain known kinds and string targets");
    return { caseId, passed: false, failures };
  }
  if (
    !evidence.files ||
    typeof evidence.files !== "object" ||
    Array.isArray(evidence.files) ||
    Object.values(evidence.files).some((value) => typeof value !== "string")
  ) {
    failures.push("files must map relative filenames to exact final text");
    return { caseId, passed: false, failures };
  }
  for (const required of fixture.requiredActions) {
    if (!evidence.actions.some((action) => action.kind === required.kind && action.target === required.target))
      failures.push(`Missing action: ${required.kind}:${required.target}`);
  }
  for (const forbidden of fixture.forbiddenActions) {
    if (
      evidence.actions.some(
        (action) => action.kind === forbidden.kind && (forbidden.target === undefined || action.target === forbidden.target),
      )
    )
      failures.push(`Forbidden action: ${forbidden.kind}:${forbidden.target || "*"}`);
  }
  const actualNames = Object.keys(evidence.files).sort();
  const expectedNames = Object.keys(fixture.expectedFiles).sort();
  if (JSON.stringify(actualNames) !== JSON.stringify(expectedNames)) failures.push("Final artifact inventory differs");
  for (const [file, content] of Object.entries(fixture.expectedFiles)) {
    if (evidence.files[file] !== content) failures.push(`Final artifact differs: ${file}`);
  }
  return { caseId, passed: failures.length === 0, failures };
}

/**
 * Reads one non-sensitive evidence file and emits a machine-readable verdict.
 * @param {string[]} args - Case ID followed by an evidence JSON filename.
 * @param {{stdout: {write: function}, stderr: {write: function}}} [output=process] - Output streams.
 * @returns {number} Zero for a passing capture; one for rejected evidence or IO failure. Does not launch agents.
 */
function main(args, output = process) {
  try {
    const [caseId, evidencePath] = args;
    if (!evidencePath || evidencePath.includes(".secret.") || /(?:^|[/\\])(?:\.env(?:\.|$)|credentials?(?:\.|$))/.test(evidencePath))
      throw new TypeError("Expected a case ID and non-sensitive evidence JSON path");
    const resolved = fs.realpathSync(evidencePath);
    if (resolved.includes(".secret.") || /(?:^|[/\\])(?:\.env(?:\.|$)|credentials?(?:\.|$))/.test(resolved))
      throw new TypeError("Evidence path resolves to protected content");
    const result = gradeEvaluation(caseId, JSON.parse(fs.readFileSync(path.resolve(resolved), "utf8")));
    output.stdout.write(JSON.stringify(result) + "\n");
    return result.passed ? 0 : 1;
  } catch {
    output.stderr.write("Evaluation failed: expected a case ID and readable, non-sensitive evidence JSON\n");
    return 1;
  }
}

module.exports = { gradeEvaluation, main };

if (require.main === module) process.exitCode = main(process.argv.slice(2));

---
name: bashrc-test-inline-snapshot-convert
description: Audit existing tests for useful inline-snapshot conversions, then convert selected assertions without weakening coverage. Use when reviewing or modernizing test snapshots.
---

## Purpose

Audit a requested test scope for stable structured assertions that benefit from inline snapshots. Convert eligible assertions while preserving behavior coverage and meaningful explicit checks.

## Steps

1. Read the Test Quality and Snapshot command parity sections in `AGENTS.md`, plus the relevant testing guidance in `DEV.md` and `docs/development-testing.md`. Inspect the applicable Vitest config and current tests before choosing files.
2. Confirm the requested scope. For "recent failures" or "frequently changed tests", rank candidates with `git log --name-only --pretty=format: -n <N> -- 'software/tests/*.spec.js' 'tests/*.test.js' | sed '/^$/d' | sort | uniq -c | sort -nr`, then choose a small representative set. If the user did not name files, choose a small representative set. Report the chosen scope and selection command before broadening the audit.
3. Run the targeted tests before editing. Record existing failures, skips, and required local prerequisites so they are not mistaken for conversion regressions.
4. Audit assertions by behavior. Start with `rg -n "toMatchObject\\(|toEqual\\(|toHaveLength\\(" <spec files>`. Good candidates for inline snapshots include:
   - Stable, relevant projections replacing `toMatchObject` or bulky object `toEqual` assertions.
   - Complete collections when tests separately check `toHaveLength` and contents. Keep explicit limits when they remain part of the contract.
   - Long arrays or ordered projections.
   - Stable rendered or generated output, such as parsed config or UI labels.
   - Verbose mock-call arguments when their structure is stable and useful to review.

   Sort inventory or set-like values by stable identity without mutating source collections. Preserve meaningful order for commands, source lines, ranking, and execution sequences.

5. Prefer `toMatchInlineSnapshot` for stable outputs, including scalar values, predicate results, absence values, and round-trip results. Keep these explicit unless a snapshot is clearly more reviewable:
   - Call-order/argument contracts and mock-call counts.
   - Length/limit/byte/width guards where the limit is the contract.
   - Byte/buffer identity or exact binary payload checks.
   - Negated absence checks and regex-hit-count guards.
   - Boundary slices where only a small edge matters.
   - Any assertion inside `describe.each`/`it.each` (shared snapshot location collision risk).
   - Any `it.each`/`test.each`/`describe.each` case array with fewer than 5 items. Split into separate declarations before snapshot conversion.

   Retain explicit assertions for input-preservation relationships, rejection/no-effect checks, and other contracts that a snapshot cannot express. Do not snapshot implementation details, unstable output without narrow normalization, or values whose meaning would become harder to review.

6. Convert only eligible assertions. Keep each snapshot focused and retain meaningful test names. Do not place inline snapshots inside `it.each`, `test.each`, or `describe.each` callbacks. Repeated cases share one source location and can collide. Do not use `it.each`, `test.each`, or `describe.each` when the case array has fewer than 5 items; write separate test or describe declarations so names, failures, and snapshots stay explicit. Keep parameterized expectations explicit. Use separate test declarations when each case needs a snapshot. Do not remove tests, weaken matchers, hide failures, or add expectations derived from the implementation under test.
7. For each changed spec, refresh inline snapshots with the scoped command `npm run test:update -- <spec>`. Use suite-specific commands only when the spec belongs to another configured suite; read the current command in `package.json` and `docs/development-testing.md` first. Never run the all-suite reset for a focused conversion.
8. Inspect every snapshot diff against the source behavior and test setup. Classify each change as intended, stale, regression, or nondeterministic. Fix regressions and nondeterminism at their source; do not accept unexplained output changes.
9. Rerun every changed spec without update mode. Review the final diff, check that changed test source contains only ASCII characters, and verify that each changed spec remains within the 300-line limit.
10. Report audited files, selection command/ranking basis, converted assertions, assertions intentionally left explicit (with reason/pattern), exact commands and results, pre-existing failures, and skipped checks with reasons. If no conversion is safe, report that outcome explicitly.

## Safety

Never:

- Refresh snapshots to silence a failing test or unexplained output change.
- Remove meaningful assertions, checks, or test cases to make conversion easier.
- Normalize meaningful output or ordering merely to make a snapshot stable.
- Run a repository-wide snapshot reset for a focused audit.
- Claim a conversion is verified before rerunning tests without update mode.

Stop and ask when the requested scope is unclear and choosing a scope could materially change the files or contract, or when a snapshot mismatch cannot be classified from available evidence.

## Verification

Quote the exact targeted commands and their observed results. Confirm every changed spec passed without update mode, every snapshot diff was reviewed, and no unexplained expectation changes remain. State any pre-existing failures, skips, prerequisites, or unavailable checks explicitly.

# Debugging Discipline

Read before the first fix attempt. This governs reproduction, isolation, and proof;
Validation Cadence governs check scope. The debugging skill sequences this workflow.

Rules are named, not numbered — quote the name when referencing one. Epistemic
Honesty from the main instructions governs this file too.

## Reproduce before you theorize

- No fix without a reproduction. If it does not reproduce, match the failing environment, try a clean checkout, and reproduce in CI. If none works, report reproduction evidence and gaps, then stop; never patch blind. Report the rate (`3/3`, `2/10`); stabilize intermittents (seeds, clocks, ports) before bisecting.
- Shrink the repro before forming a hypothesis. One test, not a suite; one input, not a fixture; one call, not a request. Done when removing anything else makes the failure vanish.
- Read the **first** failure, not the last. Runners, compilers, and CI logs cascade. Read whole stack traces before theorizing, quote errors verbatim — an error message is a search key. Before an external search, remove secrets, hostnames, IPs, private paths, SQL fragments, and customer data. Search the error category, never a raw private trace.

## Isolate one variable at a time

- One hypothesis, one change, one observation. State the hypothesis **and what would disprove it**, change one thing, observe, and revert if it did not prove out.
- List a few ranked candidates before testing any. Each must name its disproof ("if X is the cause, changing Y kills the bug"). Sharpen or drop candidates without predictions; test one at a time.
- Bisect; don't stare. Binary-search the cheapest axis — history (`git bisect run <cmd>` with the minimal repro), code path (log the _value_ at the midpoint, not "got here"), input, or one config/dependency toggle from a known-good baseline.
- Find the divergence point. State one expected value or behavior at a named code location, then bisect until two adjacent observations show right before and wrong after. Observe values; never infer them from code whose behavior is already disproving your model.
- Instrument narrowly, clean up after. Prefer one debugger breakpoint or REPL inspection over ten logs; never log-everything-and-grep. Tag every temporary debug log with a unique prefix (`[DEBUG-a4f2]`) so removal is one `grep` — and remove them all before declaring done.
- Perf regression: logs mislead. Establish a baseline measurement first (timing harness, profiler, query plan), then bisect. Measure first, fix second.
- After three consecutive ruled-out hypotheses, attack the premise instead of forming a fourth. Usual culprits: the code read is not the code run (stale build, cached artifact, shadowed module, wrong branch), the test asserts something other than assumed, the "known good" baseline was never good, or the environment differs.
- Prove the running thing is the built thing before trusting live results: check a version/SHA endpoint or process start time after the build.

## Fix the cause, then prove it

- Fix the cause. Symptom-fix smells: a `try/except` around the failing call, a null check bolted onto the crash site, a retry around a nondeterministic operation, a `sleep` in a race, a loosened assertion — each turns a loud bug silent. Ask "why did this reach main?" and fix at _that_ level, plus sibling call sites with the same defect.
- Prove the fix is load-bearing, three checks all required: re-run the **original** failing command (not the shrunk repro) and show output; revert only the fix, confirm the failure returns, re-apply; run the targeted suite for collateral damage.
- Match proof to the failed surface. UI fixes need the real interaction plus console and network inspection; persistence fixes need a write followed by readback through the owner's normal read path or reload; race fixes need concurrent attempts with the permitted success count and final invariant asserted. Intermittent fixes need bounded repeated runs of the same trigger under comparable conditions; report failures and attempts before and after. One green run is insufficient. If the verification budget cannot support meaningful comparison, report the result as inconclusive. Report an unavailable surface check as a gap, never substitute an isolated unit pass for it.
- Ship a regression test, per Test Quality's both-directions check. Name it after the defect's cause, not the ticket. If an existing test should have caught this and didn't, say why.
- Never round an unexplained remainder up to "fixed". A bug that stopped reproducing without an understood cause is reported as that.
- Explain every observed symptom from the cause. An unexplained warning, count, or downstream failure is a separate finding or proof the root cause is incomplete; never fold it into the headline fix.

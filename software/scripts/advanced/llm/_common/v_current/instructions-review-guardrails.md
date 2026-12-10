# Review & Runtime Guardrails

Companion to the always-loaded engineering principles. Read before writing or
reviewing code that touches multiple execution paths, retries, collection selectors,
runtime control planes, pseudonymization or redaction, operational runbooks,
persistent integration tests, streaming limits, async request/RPC handlers, or
long-running batch loops that mix database sessions with slow external I/O.

Rules are named, not numbered — quote the name when referencing one. Epistemic
Honesty from the main instructions governs this file too.

## Review-Derived Guardrails

- **Concrete failure or question.** A finding names the input or state, traces the reachable bad behavior, checks surrounding guards, and gives one correction. Compare with the base revision; label pre-existing defects separately from regressions. If that path cannot be constructed, ask a question instead of asserting a defect.
- **Review expected absences.** Before reading hunks, list required artifacts — migration, test, logging, rollback, docs, config — and investigate missing ones.
- **Review one concern per sweep.** Check correctness across the affected files, then security, then design and simplification; keep mechanical checks separate. A focused pass must still trace connected code, not treat each file as an isolated checklist.
- **Paired operations are one contract.** When changing acquire/release, encode/decode, setup/teardown, subscribe/unsubscribe, or another paired operation, read its partner even outside the diff and check success and error paths. Compare constraints held in different layers too — a validator's bound must fit the stored field and its encoding.
- **Removed guards have history.** Before approving a deleted or weakened guard, `git log -L` its lines; an introducing commit citing a bug, CVE, or incident makes the removal a regression until the author shows the cause is gone.
- **Hunt deletable complexity.** Beyond defects, flag reinvented stdlib, single-implementation abstractions, and unused flexibility — one line each: location, cut, replacement.
  Support structural findings with actual usage and a concrete maintenance cost. Treat design smells as investigation hints, not violations; documented repository patterns take precedence. Trace responsibility after a proposed move; relocating the same coupling or adding a forwarding accessor does not resolve it.
  Treat a documented shortcut as an accepted tradeoff unless verified usage exceeds its stated limit or it violates required correctness or safety.
- **Self-review from a fresh context.** Review your own diff in a fresh subagent given only the diff, touched files, and rules — or, with none available, judge only from re-read files, never from memory of writing them.
- **Bolted-on conditionals are design findings.** A new branch special-casing one input inside an unrelated flow, or the same shape test repeated across call sites, signals a missing model or dispatcher — report it at design severity, not as a nit.
- **CI expressions are untrusted input.** A workflow interpolating `${{ github.event.* }}` (titles, bodies, branch names) into a `run:` block is script injection — pass it through `env:` instead; flag unscoped or write-all `permissions:`.
- **Feature flags carry an owner and an expiry.** CI exercises both flag states; a flag with no removal date is permanent dead code waiting to happen.
- **One behavior, every path.** Route sync/async, streaming/batch, manual/scheduled,
  list/detail, runtime/standalone, and fallback paths through one implementation seam.
  When duplication is unavoidable, run identical contract fixtures through every path
  and compare observable results.
- **Retry taxonomy is public behavior.** Map one exception or result type to one retry
  policy. Keep transient transport failures, deterministic input or contract failures,
  authorization failures, and capacity limits distinct; tests assert both the public
  error and whether the caller retries. Unknown failures never become empty data or
  success.
- **Outcome metadata follows the side effect.** Derive externally visible status,
  effective recipients, counters, and mutually exclusive outcome buckets from the
  same committed or irreversible result that performed the action. A prediction is
  not delivery; one item cannot be both sent and failed; an intentional skip is not
  a retryable failure. Tests exercise the real side-effect path plus no-op,
  partial-failure, and ambiguous-result branches.
- **Idempotency keys come from intent, not attempt.** Claim the key atomically (never SELECT-then-INSERT); same key with a different payload is rejected; retention outlives the longest retry or redelivery path; in-flight duplicates have explicit bounded behavior; a timeout is `unknown`, not failure.
- **Authorize the resource, not just the caller.** Every request checks the caller may touch that specific object (IDOR); server-side fetches of user-supplied URLs go through an allowlist (SSRF).
- **Mutable eligibility is rechecked at the irreversible boundary.** If authorization,
  membership, account state, or another mutable predicate is checked before slow
  work, queuing, persistence, batching, or a later disclosure/send/export/delete,
  revalidate it immediately before each irreversible operation or bounded batch.
  Reclassified items become an explicit skip or denial, never a send or a failure by
  subtraction. Release DB transactions before external I/O.
- **Derived deletion targets prove containment.** Resolve the final path, reject symlinks and check/use races, require an allowlisted root plus minimum depth and ownership evidence, then delete only that verified target.
- **Closed sets prove exhaustiveness.** List declared enum, status, or event values and the consumer branches that handle them, with locations. Compare both lists before claiming complete coverage. Search the repository, including generated code and other languages, before declaring a value unhandled.
- **Selectors prove uniqueness.** Select from a repeated collection with the complete
  structural key. A reduced key needs a documented uniqueness scope enforced by
  producer validation and consumer tests.
- **Control planes preserve identity.** Validate and normalize runtime settings on
  write, reject unknowns, bound numerics, enforce one persisted value per scope+key,
  and use symmetric read/write resolution. Safety controls fail closed outside
  explicit development mode.
- **Agent guardrails live outside the prompt.** Enforce tool/resource permissions and run time, action, and spend caps in credentials or runtime code; instruction text and delimiters are guidance, not enforcement. Test hostile retrieved instructions and runaway loops against those controls, including a stop mechanism that needs no model cooperation. Record where each claimed control is enforced and which check proves it.
  Check effective inputs and permissions after supported reload, restart, and delegation transitions, using hostile cases and an authorized task.
  Stored edits and model refusals do not prove containment; verify loaded state and side effects independently.
- **Caches key every varying input.** Include every value that can change the result,
  especially tenant, user, locale, authorization scope, and version. Name acceptable
  staleness, invalidation, and stampede behavior before adding a cache.
- **URL transforms preserve state they do not own.** Implement redirects and
  canonicalization as parse-transform-serialize operations. Preserve unknown or
  unrelated query parameters, modify or delete only state owned by the transition,
  and consume one-shot callback or error parameters before starting a new attempt.
  Interpret shared parameter names in the destination route's context. Tests cover
  unknown-parameter preservation, transient-state cleanup, and every route-specific
  value set.
- **Cryptographic pseudonyms fail closed.** Missing key material is an error, never an
  empty-key fallback. Redactors normalize key style before matching and test nested
  snake_case, camelCase, and mixed payloads.
- **Operational docs are executable interfaces.** Verify commands in the correct
  non-production environment. Recovery steps name scope, preconditions, idempotency,
  cancellation completion, rollback, and proof of success. Absolute security or
  privacy claims enumerate and verify every mode. Runbooks give expected output and
  an observable next step for each failure, including escalation triggers and owner.
  Date runbooks, name their maintainer, and review them after use.
- **Isolate every iteration of a long-running loop.** Materialize each iteration's
  inputs into plain values before slow I/O; never carry ORM/session-bound objects
  across a commit or rollback (both can expire them, turning later iterations into
  lazy reloads on a stale connection). Release transactions, locks, and connections
  before waiting on an external call; do follow-up writes in a fresh, bounded scope.
  Test that one failed iteration — including a failure inside its own error
  bookkeeping — cannot poison the next.
- **Defaults exist only where they are applied.** Column/model defaults often apply at
  flush or insert, not construction; a failure path reading a new, unsaved object sees
  `None`. Set required initial values explicitly at construction, and make counters
  tolerate absent (`(n or 0) + 1`).
- **Systemic upstream failure trips a breaker.** When a batch exhausts its retry budget
  on a server-side error (5xx, timeout), stop submitting remaining batches and leave
  them pending for a later run. Continuing multiplies calls, commits, and rollbacks
  against a dependency already known to be down.
- **Keep the failure evidence.** On an upstream error, log a bounded, redacted excerpt
  of the response body plus status and fault code — never only its size. A discarded
  body turns root cause into guesswork.
- **Persistent tests clean what they create.** Use a run-unique marker, capture the
  created resource identifier from the mutation response, and register cleanup
  immediately with language-native teardown (`finally`, `defer`, or equivalent);
  failed readback must not prevent cleanup.

## Concurrency & Resources

- One try/catch per batch iteration; outer-only discards earlier successes.
- Chunk unbounded list params — query and packet-size limits bite.
- Enforce byte, item, page, token, and time limits while consuming, not after
  buffering. Close nested streams on timeout, cancellation, or limit breach.
- Async request/RPC paths never call blocking filesystem, subprocess, synchronous SDK,
  registry, or network APIs directly. Use an async client or offload the call, apply a
  deadline, and test that unrelated work progresses while the slow operation runs.
- Emit heartbeats from long-running jobs or the scheduler kills and retries.
- Register teardown for async resources — timers, intervals, abort controllers,
  handles, sessions, pools.
- No long synchronous retry chains in request handlers — one attempt, queue the rest.
- Hoist loop-invariant work — permission lookups, regex compiles, deadline math.

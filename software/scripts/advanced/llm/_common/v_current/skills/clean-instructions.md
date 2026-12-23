[Sy] Clean existing guidance without changing policy. Use for overlap, stale references, or context budgets.

Arguments: `$ARGUMENTS` may contain `mode=<value>` and optional paths or globs. Parse the mode separately from the scope. Only exact `mode=full` selects full mode; omitted or other values select light mode.

Light mode preserves current behavior: empty or unexpanded scope selects every eligible repository `.md` file; explicit paths, globs, or request scope narrow it.

Full mode checks every readable, non-ignored, non-generated repository file as evidence, including source code, configuration, tests, and documentation. Do not treat all Markdown files as equally authoritative. Identify the owning source for each claim. Check behavior claims against implementation, configuration, and tests. Audit every eligible Markdown file as a cleanup target. Ignore path/glob narrowing and edit eligible Markdown only.

## Upstream editorial component

Read `<<LLM_ROOT_FOLDER>>/upstream/ADAPTERS.md` and `<<UPSTREAM_KHASKY>>/skills/awesome-document-style/SKILL.md` completely.
Reuse upstream editorial passes only; the Sy checklist below owns corpus inventory, semantic preservation, deduplication, source ownership, budgets, regeneration, and deployment.
Do not delete an unverified policy, rename a referenced heading, or rewrite technical payloads because an editorial pass calls them unsupported or generic.
Flag the evidence gap and preserve meaning until the owner resolves it. Shared writing and sentence-limit rules remain authoritative.

## When to use

Reduce context load after additions, resolve duplicate or stale guidance, and move conditional reference behind pointers when compression cannot meet the budget.

## Hard rules

- **Apply Writing Rules from `instructions.md`.**
- **One idea per sentence.**
- **ASD-STE100-inspired sentence limit.**
- **Meaning never dropped.**
- **No theater.**
- **Trim restatement, never a rule.**
- **Preserve named-rule names verbatim.**
- **Meaning has one home.**
- **The environment is a source of truth.**
- **Never invent a rule while cleaning.**

## Checklist details

- **Apply Writing Rules from `instructions.md`.** Read the applicable writing rules in authoritative repository guidance before editing. If no such file exists or no file is named `instructions.md`, apply this checklist and proceed; that absence is not a blocker.
- **One idea per sentence.** Express one idea per prose sentence. Use active voice. Use one established term per concept. Keep conditions and exceptions attached to their actions. Never invent an actor or certainty to force active voice.
- **ASD-STE100-inspired sentence limit.** Use ASD-STE100-inspired controlled English. Write at most <<SY_PROSE_SENTENCE_MAX_WORDS>> words per prose sentence. Meaning and safety take precedence over brevity or sentence limits. Do not rewrite code, commands, quoted payloads, identifiers, paths, URLs, or machine-readable data merely to meet the word limit.
- **Meaning never dropped.** Optional articles may go. Never drop `not`, `never`, `no`, or `only`. Keep numbers and units exact. Preserve uncertainty, conditions, ordering, exceptions, safety gates, named rules, references, and technical payloads.
- **No theater.** No "me think", roleplay, or chatter between tool calls. Keep required progress checkpoints. If Caveman phrasing is not shorter, use plain prose. Write rules and skills in precise standard English.
- **Trim restatement, never a rule.** Preserve distinct behavior under **Meaning never dropped**; split behind a pointer when compression cannot meet the budget.
- **Preserve named-rule names verbatim.** Keep referenced names while rewriting their prose; verify every cross-reference.
- **Meaning has one home.** Consolidate knowledge that changes for the same reason. Similar wording with different ownership or triggers may remain.
- **The environment is a source of truth.** Point to authoritative config, manifests, and help instead of caching inventories. Retain non-obvious conventions and failure history needed to use them correctly.
- **Never invent a rule while cleaning.** Separate and announce requested behavior changes. Resolve conflicting text by explicit precedence; ask when precedence does not settle it.

## Steps

### 1. Inventory and full read

Build a best-effort inventory of eligible Markdown files. Read each accessible file fully before editing it. Continue with readable files when another file or evidence source is unavailable. Report each gap. Include relevant shared and on-demand guidance, managed sources, and deployment seams only within scope. Exclude generated deployed copies from the inventory. Count characters against declared budgets.

#### Markdown inventory

With no explicit paths or narrower request scope, include every eligible repository-owned `.md` file, not only files named as instructions or guidance. Include README files, topical documentation, hidden Markdown, skills, and agent definitions. Read each accessible in-scope file completely. Use bounded chunks for large files. Record full, partial, unreadable, or not-read status accurately.

Reuse a caller-supplied inventory only after matching the repository root, requested scope, and evidence revision. Check the current worktree and relevant paths for changes. Inspect missing, stale, or newly in-scope evidence only. If no suitable inventory exists, build one once and pass it to dependent phases.

List tracked and non-ignored untracked `.md` candidates in scope. Exclude every path matched by Git's effective ignore rules, tracked or untracked, including repository, global, and info excludes. Do not inventory, read, audit, or modify matched paths. Exclude generated files and generated, vendor, or build outputs from cleanup. Use repository metadata, documented generators, or generated-file markers only to classify them. Do not review generated contents. If generation status is uncertain, warn and leave the candidate untouched. Search only eligible files for context, skills, command bodies, agent definitions, discovery links, configuration references, and other Markdown content.

Record each eligible path's owner, purpose, intended readers, scope, source status, and link target/state. Record its read status as full, partial, unreadable, or not read. A filename scan is not a semantic audit. Record blocked and skipped paths. Inventory symlinks without following them. Do not cross repository, submodule, home, generated/vendor, or external-target boundaries without applicable scope approval. If a local repository path is missing, mark it missing, warn, and continue; do not count it as read or verified. Missing local paths alone do not block work on existing eligible files. If an eligible file cannot be read fully, mark it unreadable, warn, skip that file, and continue with the others. Do not edit an unreadable file or request narrower scope solely because one file is unavailable.

### 2. Verify the audit

Proofread the inventory against every readable eligible file. Check factual claims, paths, headings, identifiers, versions, dates, cross-references, and internal links against authoritative sources when accessible. Check external links with an approved retrieval tool when available; otherwise mark them unverified. Record evidence and mark each item verified, incorrect, or unverified. Check readable related files for contradictions and incorrect references.

Verify claims, paths, and references against authoritative evidence when available. Continue editorial cleanup when some evidence remains unavailable. Mark uncertain claims and references unverified, warn, and preserve them. Do not infer that a claim or external resource is absent. If a local path or internal link is confirmed missing, mark it missing, warn, and continue; do not treat its destination as verified. An inaccessible external file or repository is not confirmed absent. Treat it as present for preservation. Do not remove or rewrite related content solely because external access failed. Correct verified factual or link errors only when the correction does not change policy or public contract. If a correction would change that contract, skip it, report it, and continue unrelated cleanup. Ask only before applying that correction.

### 3. Plan changes

Before editing, create a disposition ledger for each proposed change. Record its source location, action, evidence, rationale, and destination for any preserved or consolidated meaning. Classify changes as verified corrections, duplicate merges, restatement removals, or relocations. Keep unique meaning and link each change to the verified audit; do not make an unlisted change.

### 4. Hunt no-ops, sentence by sentence

Apply the upstream clarity, artifact, specificity, and language passes within the files selected by the inventory, subject to every named Sy rule below.
Do not adopt optional style or lexicon rules that conflict with repository house style or technical meaning.

Run editorial passes on every readable eligible file, even when some facts or links remain unverified. Preserve unresolved claims. Apply the **no-op test**: does this sentence add behavior beyond another authoritative rule? Cut repeated rationale and examples that teach no additional boundary. Model defaults or upstream silence alone do not prove a local rule obsolete; verify local evidence before removing it.

- **Restatement tail:** remove explanation that adds no constraint or useful failure case.
- **Weak leading word:** replace vague encouragement with its existing observable requirement, not a stronger adjective.

### 5. Prompt the positive, not the prohibition

Prefer direct actions when equally precise. Keep explicit prohibitions, negation, and exceptions wherever they carry a safety or compatibility boundary; do not weaken them for a prompting theory.

### 6. Collapse restatement into leading words

Use established terms only when they preserve the full requirement. Keep explicit bounds and success criteria; a label such as "tight" does not replace deterministic, bounded, and low-overhead checks. Write instructions and skills in concise standard English, not the chat persona.

### 7. Dedupe meaning and prune sediment

- For each duplicate, name its authoritative home and replace the other definition with a trigger-specific pointer.
- Verify stale paths, flags, examples, workflow sequences, and ownership against current code. Resolve contradictions across concerns, not only wording or persona.

### 8. Progressive disclosure for what remains

Keep universal rules inline and move conditional reference to a companion reached by a backticked path, not an eager import. Give each pointer an explicit read trigger. Use the repo's registry and generator; edit sources only.

### 9. Verify

- Re-read every changed file in full. Compare it with the disposition ledger and confirm each verified correction, preserved meaning, and intended destination. Report eligible-file coverage, exclusion categories, warnings, unresolved evidence, and skipped checks.
- Validate Markdown structure after editing, including headings, anchors, fenced code blocks, tables, and frontmatter. Use the repository's Markdown parser or linter when available; otherwise inspect these structures directly.
- Recheck internal links, anchors, and cross-references against current targets. Recheck external links when retrieval is available; otherwise keep them marked unverified.
- Review before/after behavior, named-rule sets, references, and exact sizes. Record every deliberate merge or precedence resolution.
- Check **One idea per sentence**, **Meaning never dropped**, and **No theater** against the shared sentence limit, never a separate number. Review meaning independently of sentence counts; preserve technical payloads rather than rewriting them to meet the limit.
- Run focused registry, budget, generator and deployment checks, then the required final gate once. Deploy twice; quote counts, failures, skips, and second-run churn.

## Safety

Never:

- Delete a live rule — or weaken one to a suggestion — to hit a char budget. Split behind a pointer instead.
- Rename a rule whose name is cross-referenced elsewhere.
- Author a new rule under cover of "cleanup," or change a rule's meaning while compressing its prose.
- Edit generated/deployed copies instead of their source.
- Bypass a size gate by trimming a code fence, a required value, or a load-bearing example.

Stop and ask when a section is over budget with no restatement left to cut and no clean split boundary — the fix is a design call (which rules move, which file they land in) the human should make.

## Verification

Report coverage for every eligible in-scope file, changed or unchanged. List exclusions by category, size deltas, preserved or merged named rules, contradiction resolutions, checks, warnings, and remaining gaps. Do not present a partial audit or prompt-only persona reinforcement as guaranteed compliance.

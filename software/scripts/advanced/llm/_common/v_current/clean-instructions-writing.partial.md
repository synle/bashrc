<!-- Include fragment only; do not deploy or register this file as a standalone skill. -->

## Upstream editorial component

Read `<<LLM_ROOT_FOLDER>>/upstream/ADAPTERS.md` and `<<UPSTREAM_KHASKY>>/skills/awesome-document-style/SKILL.md` completely.
Reuse upstream editorial passes only; the Sy checklist below owns corpus inventory, semantic preservation, deduplication, source ownership, budgets, regeneration, and deployment.
Do not delete an unverified policy, rename a referenced heading, or rewrite technical payloads because an editorial pass calls them unsupported or generic.
Flag the evidence gap and preserve meaning until the owner resolves it. Shared writing and sentence-limit rules remain authoritative.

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

## Shared editorial passes

Apply the upstream clarity, artifact, specificity, and language passes within the selected cleanup targets, subject to every named Sy rule above.
Do not adopt optional style or lexicon rules that conflict with repository house style or technical meaning.

Apply the **no-op test**: does this sentence add behavior beyond another authoritative rule? Cut repeated rationale and examples that teach no additional boundary. Model defaults or upstream silence alone do not prove a local rule obsolete; verify local evidence before removing it.

- **Restatement tail:** remove explanation that adds no constraint or useful failure case.
- **Weak leading word:** replace vague encouragement with its existing observable requirement, not a stronger adjective.

## Prompt the positive, not the prohibition

Prefer direct actions when equally precise. Keep explicit prohibitions, negation, and exceptions wherever they carry a safety or compatibility boundary; do not weaken them for a prompting theory.

## Collapse restatement into leading words

Use established terms only when they preserve the full requirement. Keep explicit bounds and success criteria; a label such as "tight" does not replace deterministic, bounded, and low-overhead checks. Write instructions and skills in concise standard English, not the chat persona.

## Dedupe meaning and prune sediment

- For each duplicate, name its authoritative home and replace the other definition with a trigger-specific pointer.
- Verify stale paths, flags, examples, workflow sequences, and ownership against current code. Resolve contradictions across concerns, not only wording or persona.

## Shared safety rules

Never:

- Delete a live rule — or weaken one to a suggestion — to hit a char budget. Split behind a pointer instead.
- Rename a rule whose name is cross-referenced elsewhere.
- Author a new rule under cover of "cleanup," or change a rule's meaning while compressing its prose.
- Edit generated/deployed copies instead of their source.
- Bypass a size gate by trimming a code fence, a required value, or a load-bearing example.

Stop and ask when a section is over budget with no restatement left to cut and no clean split boundary — the fix is a design call (which rules move, which file they land in) the human should make.

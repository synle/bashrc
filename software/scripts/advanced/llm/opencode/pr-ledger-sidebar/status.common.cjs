// Shared PR status labels and logic, inlined into the OpenCode TUI.

const REASON_ICONS = Object.freeze({
  CHANGES_REQUESTED: "🗣️",
  MERGE_CONFLICT: "⚔️",
  CI_FAILED: "💥",
  BUILD_RUNNING: "🔨",
  AWAITING_REVIEW: "⏳",
  BEHIND_BASE: "🔄",
  READY: "🚀",
  READY_WITH_COMMENTS: "💬",
  PLACEHOLDER: "▫",
  DRAFT: "🛑",
  UNKNOWN: "❓",
});
const REASON_TAGS = Object.freeze({
  CHANGES_REQUESTED: "[rejected]",
  MERGE_CONFLICT: "[conflict]",
  CI_FAILED: "[ci-failed]",
  BEHIND_BASE: "[behind]",
  PLACEHOLDER: "[placeholder]",
  DRAFT: "[draft]",
});
const RUNNING_SUFFIX = "…";
const AUTO_MERGE_TAG = "[automerged]";
const BLOCKED_REASON_KEYS = Object.freeze(["CHANGES_REQUESTED", "MERGE_CONFLICT", "CI_FAILED"]);
const BLOCKED_TAGS = new Set(BLOCKED_REASON_KEYS.map((key) => REASON_TAGS[key]));
/** Semantic tones shared by the CLI and OpenCode renderers for independent status tags. */
const STATUS_TAG_TONES = Object.freeze({
  "[ci_failed]": "error",
  "[pr_blocked]": "error",
  "[ci_success]": "success",
  "[pr_approved]": "success",
  "[behind]": "warning",
  "[placeholder]": "warning",
  "[draft]": "warning",
  "[ci_wip]": "warning",
  "[automerged]": "warning",
});

/** Selects the highest-priority reason for one classified pull request.
 * @param {Object} state Verified lifecycle, check, review, and thread facts.
 * @returns {string} The shared reason key.
 */
function reasonKeyFor(state) {
  if (state.placeholder) return "PLACEHOLDER";
  if (state.draft) return "DRAFT";
  if (state.changesRequested) return "CHANGES_REQUESTED";
  if (state.conflicted) return "MERGE_CONFLICT";
  if (state.ciFailed) return "CI_FAILED";
  if (state.running > 0) return "BUILD_RUNNING";
  if (!state.approved) return "AWAITING_REVIEW";
  if (state.behind) return "BEHIND_BASE";
  if (state.openThreads > 0) return "READY_WITH_COMMENTS";
  return "READY";
}

/** Returns the semantic display tone for a recognized PR status tag.
 * @param {string} tag Bracketed tag from the `list_prs` human output.
 * @returns {"error"|"warning"|"success"|undefined} Semantic tone, or undefined for ordinary text.
 */
function getStatusTagTone(tag) {
  if (typeof tag !== "string") return undefined;
  const normalized = tag.toLowerCase();
  if (BLOCKED_TAGS.has(normalized) || normalized === "[ci_failed]" || normalized === "[pr_blocked]") return "error";
  if (Object.hasOwn(STATUS_TAG_TONES, normalized)) return STATUS_TAG_TONES[normalized];
  return /^\[[1-9][0-9]*\]$/.test(tag) ? "warning" : undefined;
}

/** Maps one ledger snapshot and PR title to the shared status reason.
 * @param {Object|null} snapshot Verified current-head metadata, when available.
 * @param {string} [title=""] PR title used to detect placeholders and WIP drafts.
 * @returns {{key: string, icon: string, tag: string}} The shared icon and tag.
 */
function getPrStatus(snapshot, title = "") {
  const placeholder = /\bplaceholder\b/i.test(title);
  const draft = Boolean(snapshot?.isDraft) || /\b(?:wip|do not merge|dnm)\b/i.test(title);
  if (!snapshot && !placeholder && !draft) return { key: "UNKNOWN", icon: REASON_ICONS.UNKNOWN, tag: "" };
  const key = reasonKeyFor({
    placeholder,
    draft,
    changesRequested: snapshot?.reviewDecision === "CHANGES_REQUESTED",
    conflicted: snapshot?.mergeable === "CONFLICTING",
    ciFailed: snapshot?.ciState === "FAILING",
    running: snapshot?.ciState === "PENDING" ? 1 : 0,
    approved: snapshot?.reviewDecision === "APPROVED",
    behind: false,
    openThreads: snapshot?.unresolvedThreads ?? 0,
  });
  return { key, icon: REASON_ICONS[key], tag: REASON_TAGS[key] ?? "" };
}

/* BEGIN CJS EXPORTS */
if (typeof module !== "undefined" && typeof __filename === "string") {
  module.exports = {
    AUTO_MERGE_TAG,
    BLOCKED_REASON_KEYS,
    BLOCKED_TAGS,
    REASON_ICONS,
    REASON_TAGS,
    RUNNING_SUFFIX,
    getPrStatus,
    getStatusTagTone,
    reasonKeyFor,
  };
}
/* END CJS EXPORTS */

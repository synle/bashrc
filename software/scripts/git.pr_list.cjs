#!/usr/bin/env node
/*
 * list_prs — inventory your open GitHub pull requests, grouped by how much
 * work each one still needs.
 * ===========================================================================
 *
 * This file is a SELF-CONTAINED Node CLI. It is NOT one of the repo's
 * doWork()/undoWork() scripts — the `.mjs` extension keeps it out of
 * script discovery (only `.js` / `.sh` are discovered). The installer
 * `git-functions.js` copies THIS file verbatim to `~/.local/bin/list_prs` and
 * marks it executable, so it runs as a plain `list_prs` on your PATH.
 *
 * WHAT IT DOES
 *   1. Resolves which repos to look at (see SCOPE below).
 *   2. Reuses complete account-scoped results cached for 60 seconds.
 *   3. Searches with `gh search prs --author=<me> --state=open` when the cache is stale.
 *   4. Enriches each result with one GraphQL query (three at a time).
 *   5. Falls back to cached results up to 30 days old when GitHub rate-limits a request.
 *   6. Classifies each PR into a group + a 🔴/🟡/🟢 signal.
 *   7. Prints them oldest-first with WIP entries last and placeholder drafts after WIP,
 *      optionally filtered and colored.
 *
 * SCOPE (mutually exclusive, in priority order)
 *   - Explicit `owner/repo` or local-path arguments  → exactly those repos.
 *   - `--cwd`                                         → every git repo found
 *                                                        at/below the current
 *                                                        folder (3 levels deep).
 *   - default (no `--cwd`, no positional args)        → GLOBAL: every open PR
 *                                                        you have anywhere on
 *                                                        GitHub.
 *   When `--cwd` finds nothing, a hint tells you to drop `--cwd` for a global
 *   search.
 *
 * FILTER
 *   By default the fully-clear group (`READY TO MERGE` — green CI, approved, no
 *   conflicts, no open threads) is hidden, because it needs nothing but a merge
 *   button. Pass `--all` to include it. Every other group is always shown,
 *   including `READY TO MERGE (with comments)` (still has threads to resolve).
 *   Repositories listed in `~/.work*.git_ignored_repos` are also excluded.
 *   These files use one case-insensitive `owner/repo` pattern per line; `*`
 *   matches any characters, including `/`.
 *
 * OUTPUT
 *   Human (default): two lines per PR — colored title, then the URL. The title
 *   line leads with a reason icon naming WHY the PR sits where it does
 *   (🗣️ changes requested, ⚔️ conflict, 💥 CI failed, 🔨 build running,
 *   ⏳ awaiting review, 🔄 behind base, 💬 ready but threads open, 🚀 ready,
 *   🛑 draft/WIP, ▫ placeholder draft). Six of those states add a greppable word form after the
 *   icon: blocked reasons print red, administrative reasons print yellow, and
 *   only one reason tag appears. Independent CI/review tags use red, yellow, or
 *   green by severity. `status` still lists every component. A running build also
 *   gets a magenta trailing …, and armed auto-merge prints `[automerged]` in yellow.
 *   Every text marker prints without color too, so a pipe loses tone, never a fact.
 *   Unresolved review threads print right after the icon as a yellow `[N]`
 *   (omitted at 0). Human titles also label CI failures (`[ci_failed]`),
 *   in-progress checks (`[ci_wip]`), passed checks (`[ci_success]`), approvals
 *   (`[pr_approved]`), and requested changes (`[pr_blocked]`). The head
 *   branch prefixes the title in cyan, as `<branch> · <title>` — the
 *   handle every local command takes, and render-only (JSON keeps `title`
 *   clean and carries `headRefName` on its own).
 *   The URL line stays bare — callers parse it. `--no-url` omits it from human output.
 *   `--verbose`    : adds a metadata line (timestamp · signal · status).
 *   `--links`      : just the URLs, one per line — paste-clean for other tools.
 *   `--json`       : the full enriched rows as JSON.
 *   `--activity`   : opt in to activity timestamps for scheduler consumers; default output is unchanged.
 *   Colors default to interactive TTY output. FORCE_COLOR enables styled captures;
 *   nonempty NO_COLOR, --json, and --links always keep output plain.
 *   All progress, warnings, and the summary footer go to STDERR, so STDOUT
 *   carries only the PR data — safe to pipe.
 *
 * FLAGS
 *   --all               include the fully-clear READY TO MERGE group
 *   --cwd               scope to git repos at/below the current folder
 *   --verbose, -v       add the per-PR metadata line
 *   --links             print only URLs (implies no color)
 *   --no-url            omit URL lines from human output
 *   --json              print the enriched rows as JSON
 *   --me=<0|1>          1 = only your PRs, 0 = everyone but you, omitted = everyone
 *   --author=<login>    whose PRs to list (wins over --me)
 *   --limit=<n>         max PRs to fetch (default: 1000)
 *   owner/repo ...      one or more explicit repos (overrides scope)
 *
 * ENV
 *   NO_COLOR                        nonempty values disable ANSI color, including forced color.
 *   FORCE_COLOR                     empty/1/2/3 enable color in captures; 0/invalid disable it.
 *   BASHRC_PR_GATE_CHECK_PATTERN    regex overriding which check names count as
 *                                   human approval gates (vs real CI).
 */

const { execSync, spawn, spawnSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const statusHelperPath = fs.existsSync(path.join(__dirname, "pr-ledger-status.cjs"))
  ? path.join(__dirname, "pr-ledger-status.cjs")
  : path.join(__dirname, "advanced/llm/opencode/pr-ledger-sidebar/status.cjs");
const sharedStatus = require(statusHelperPath);

/** Maximum age for a normal cache hit. */
const PR_LIST_CACHE_TTL_MS = 60 * 1000;
/** Maximum age of cached data eligible for rate-limit fallback. */
const PR_LIST_CACHE_MAX_STALE_MS = 30 * 24 * 60 * 60 * 1000;
/** Cache schema version; bump when the stored row contract changes. */
const PR_LIST_CACHE_VERSION = 1;
/** Cache root; tests can override it without touching the user's cache. */
const PR_LIST_CACHE_DIR = process.env.BASHRC_PR_LIST_CACHE_DIR || path.join(os.tmpdir(), `synle_pr_list`);

// ---------------------------------------------------------------------------
// Small logging helpers. STDOUT is reserved for PR data (so it can be piped);
// everything else — progress, warnings, errors, the footer — goes to STDERR.
// ---------------------------------------------------------------------------

/**
 * Write a diagnostic line to STDERR.
 * @param {string} [msg] Message to print (blank line if omitted).
 * @returns {void}
 */
function info(msg = ``) {
  process.stderr.write(`${msg}\n`);
}

/**
 * Print an error to STDERR and exit non-zero.
 * @param {string} msg Error message.
 * @returns {never}
 */
function die(msg) {
  process.stderr.write(`list_prs: ${msg}\n`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Argument parsing.
// ---------------------------------------------------------------------------

/**
 * Decide whether a string means "yes".
 *
 * JS mirror of the shell `is_truthy` helper in software/bootstrap/common-env.sh,
 * kept byte-compatible on purpose: `--me=1`, `--me=true`, `--me=Y`, and
 * `--me=yes` all mean the same thing here as they do in a profile function.
 * @param {string} value Raw flag value.
 * @returns {boolean} True for 1 / true / y / yes, case-insensitive.
 */
function isTruthy(value) {
  switch (String(value == null ? `` : value).toLowerCase()) {
    case `1`:
    case `true`:
    case `y`:
    case `yes`:
      return true;
    default:
      return false;
  }
}

/**
 * @typedef {Object} Options
 * @property {boolean} keepReady   Include the fully-clear READY TO MERGE group.
 * @property {boolean} useCwd      Scope to repos at/below the current folder.
 * @property {boolean} asJson      Emit JSON instead of the human layout.
 * @property {boolean} linksOnly   Emit only URLs.
 * @property {boolean} omitUrl     Omit URL lines from human output.
 * @property {boolean} verbose     Add the per-PR metadata line.
 * @property {boolean} activity    Include activity timestamps for scheduler consumers.
 * @property {boolean|null} mine   True = only mine, false = everyone but me, null = everyone.
 * @property {string}  author      Explicit author login, or `` for none.
 * @property {number}  limit       Max PRs to fetch.
 * @property {string[]} repoSpecs  Explicit `owner/repo` or local paths.
 */

/**
 * Parse `process.argv` into an {@link Options} object. Unknown `--flags` are a
 * hard error so typos fail loudly rather than silently doing the wrong thing.
 *
 * `--me` is tri-state and last-wins, which is what lets a shell wrapper prepend
 * its own default (`list_prs --me=1 "$@"`) and still let the caller override it.
 * @param {string[]} argv Arguments after the node script name.
 * @returns {Options}
 */
function parseArgs(argv) {
  /** @type {Options} */
  const opts = {
    keepReady: false,
    useCwd: false,
    asJson: false,
    linksOnly: false,
    omitUrl: false,
    verbose: false,
    activity: false,
    mine: null,
    author: ``,
    limit: 1000,
    repoSpecs: [],
  };

  for (const arg of argv) {
    const lower = arg.toLowerCase();

    if (arg.startsWith(`--author=`)) {
      opts.author = arg.slice(`--author=`.length);
    } else if (arg.startsWith(`--me=`)) {
      opts.mine = isTruthy(arg.slice(`--me=`.length));
    } else if (lower === `--me`) {
      opts.mine = true;
    } else if (arg.startsWith(`--limit=`)) {
      opts.limit = parseInt(arg.slice(`--limit=`.length), 10) || 1000;
    } else if (lower === `--all`) {
      opts.keepReady = true;
    } else if (lower === `--cwd`) {
      opts.useCwd = true;
    } else if (lower === `--json`) {
      opts.asJson = true;
    } else if (lower === `--links`) {
      opts.linksOnly = true;
    } else if (lower === `--no-url`) {
      opts.omitUrl = true;
    } else if (lower === `--verbose` || lower === `-v`) {
      opts.verbose = true;
    } else if (lower === `--activity`) {
      opts.activity = true;
    } else if (lower === `--quiet` || lower === `-q` || lower === `--no-verbose`) {
      opts.verbose = false;
    } else if (arg.startsWith(`-`)) {
      die(`unknown option '${arg}'`);
    } else {
      opts.repoSpecs.push(arg);
    }
  }

  return opts;
}

// ---------------------------------------------------------------------------
// ANSI color defaults to a TTY; FORCE_COLOR permits styled captures. NO_COLOR,
// --json, and --links always suppress escapes for machine-consumed output.
// ---------------------------------------------------------------------------

const LINE_BREAK_EQUAL = `=`.repeat(80);

const ANSI = {
  reset: `\x1b[0m`,
  red: `\x1b[31m`,
  green: `\x1b[32m`,
  yellow: `\x1b[33m`,
  blue: `\x1b[34m`,
  // Bright magenta is the one noticeable color left: red/yellow/green are spoken for
  // by the roll-up signal and blue by the URL line, so an in-progress marker in any of
  // those would read as a status it is not.
  magenta: `\x1b[95m`,
  // Bold bright red for a blocked tag. Plain red would be red-on-red — the title of a
  // blocked PR is already red — so the weight, not the hue, is what makes it readable.
  blockedTag: `\x1b[1;91m`,
  // Dim is the opposite job — a non-blocking tag is context, not a finding, and must
  // sit quieter than the title it prefixes.
  dim: `\x1b[2m`,
  // Placeholder drafts are deliberately quieter than ordinary WIP: they are parked
  // pre-implementation, so they should sink to the bottom of the page rather than read
  // like active work.
  placeholder: `\x1b[2;37m`,
  // Cyan for the head branch. Every other slot is taken — red/yellow/green by the
  // roll-up signal, blue by the URL line, magenta by the running marker — and dim was
  // wrong here: the branch is an address you retype into `git checkout`, not a footnote,
  // so it needs to be findable at a glance without competing with a severity color.
  cyan: `\x1b[36m`,
  underline: `\x1b[4m`,
};

/**
 * Map a PR's 🔴/🟡/🟢 signal to a title color.
 * @param {"🔴"|"🟡"|"🟢"} signal
 * @returns {string} ANSI color escape.
 */
function titleColorFor(signal, isPlaceholder = false) {
  if (isPlaceholder) return ANSI.placeholder;
  if (signal === `🔴`) return ANSI.red;
  if (signal === `🟢`) return ANSI.green;
  return ANSI.yellow;
}

/**
 * Render a blue, underlined OSC 8 URL on a color-capable, non-dumb TTY without suffix hints.
 * Captured output retains the plain URL unless the caller explicitly requests color.
 * @param {string} url
 * @param {boolean} color Whether color/hyperlink escapes are allowed.
 * @returns {string}
 */
function formatLink(url, color) {
  if (!color) return url;
  if (!process.env.TERM || process.env.TERM === `dumb`) return url;
  return `\x1b]8;;${url}\x1b\\${ANSI.blue}${ANSI.underline}${url}${ANSI.reset}\x1b]8;;\x1b\\`;
}

/**
 * Print a standard divider block to STDERR, with an optional blank line after it.
 * @param {string[]} lines
 * @param {{trailingBlankLine?: boolean}} [options]
 * @returns {void}
 */
function infoBlock(lines, options = {}) {
  info(LINE_BREAK_EQUAL);
  lines.forEach((line) => info(line));
  if (options.trailingBlankLine) info();
}

// ---------------------------------------------------------------------------
// Repo discovery.
// ---------------------------------------------------------------------------

/**
 * Resolve a git checkout to its `owner/repo` slug via the `origin` remote.
 * The folder name is never authoritative (a `~/git/foo` checkout can be
 * `acme/bar`), so we always read the remote.
 * @param {string} [dir] Working directory (default: process cwd).
 * @returns {string|null} `owner/repo`, or null if not a resolvable checkout.
 */
function repoSlugFromGit(dir) {
  try {
    const origin = execSync(`git remote get-url origin`, {
      cwd: dir,
      encoding: `utf-8`,
      stdio: [`ignore`, `pipe`, `ignore`],
    }).trim();
    const match = origin.match(/[:/]([^/]+\/[^/]+?)(?:\.git)?$/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

/**
 * Recursively find git checkouts at/below `dir` (up to `maxDepth` levels) and
 * collect their `owner/repo` slugs. Skips the usual heavy / hidden folders.
 * @param {string} dir Folder to search.
 * @param {Set<string>} results Accumulator of slugs.
 * @param {number} [depth] Current recursion depth.
 * @param {number} [maxDepth] Deepest level to descend.
 * @returns {Set<string>}
 */
function findGitRepos(dir, results, depth = 0, maxDepth = 3) {
  if (depth > maxDepth) return results;

  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return results;
  }

  if (fs.existsSync(path.join(dir, `.git`))) {
    const slug = repoSlugFromGit(dir);
    if (slug) results.add(slug);
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const name = entry.name;
    if (name.startsWith(`.`) || name === `node_modules` || name === `dist` || name === `build` || name === `vendor`) {
      continue;
    }
    findGitRepos(path.join(dir, name), results, depth + 1, maxDepth);
  }

  return results;
}

/**
 * Resolve the set of repos to query from the parsed options.
 *   - explicit specs win (each resolved to a slug),
 *   - else `--cwd` walks the current folder tree,
 *   - else `[]` meaning a GLOBAL search (no `--repo` restriction).
 * @param {Options} opts
 * @returns {string[]} `owner/repo` slugs, or `[]` for a global search.
 */
function resolveRepos(opts) {
  if (opts.repoSpecs.length > 0) {
    return opts.repoSpecs.map((spec) => (spec.includes(`/`) && !fs.existsSync(spec) ? spec : repoSlugFromGit(spec))).filter(Boolean);
  }
  if (opts.useCwd) {
    return [...findGitRepos(process.cwd(), new Set())];
  }
  return [];
}

/** Loads ignore patterns from every regular `~/.work*.git_ignored_repos` file.
 * @returns {string[]} Patterns to match against full repository identities.
 */
function loadIgnoredRepoPatterns() {
  const home = os.homedir();
  if (home.includes(".secret.")) die("home folder is protected; repo-ignore files were not read");

  let names;
  try {
    names = fs
      .readdirSync(home)
      .filter((name) => name.startsWith(".work") && name.endsWith(".git_ignored_repos") && !name.includes(".secret."))
      .sort();
  } catch {
    die("could not read repo-ignore file names from the home folder");
  }

  const patterns = new Set();
  for (const name of names) {
    const filePath = path.join(home, name);
    try {
      if (!fs.lstatSync(filePath).isFile()) continue;
      const lines = fs.readFileSync(filePath, "utf8").split("\n");
      for (const line of lines) {
        const pattern = line.trim();
        if (pattern === "" || pattern.startsWith("#")) continue;
        patterns.add(pattern);
      }
    } catch {
      die("could not read a repo-ignore file");
    }
  }

  return [...patterns];
}

/** Checks whether one resolved repository identity matches any ignore pattern.
 * @param {string} repo Resolved `owner/repo` identity.
 * @param {string[]} patterns Ignore patterns loaded from work files.
 * @returns {boolean} Whether the repository must be excluded.
 */
function isIgnoredRepo(repo, patterns) {
  const normalizedRepo = repo.toLowerCase();
  return patterns.some((pattern) => repoMatchesPattern(normalizedRepo, pattern.toLowerCase()));
}

/** Matches exact, prefix, suffix, contains, or general `*` repo patterns.
 * @param {string} repo Lowercase `owner/repo` identity.
 * @param {string} pattern Lowercase pattern with optional `*` wildcards.
 * @returns {boolean} Whether the pattern covers the full repo identity.
 */
function repoMatchesPattern(repo, pattern) {
  const segments = pattern.split("*");
  const startsWithWildcard = pattern.startsWith("*");
  let cursor = 0;

  if (!startsWithWildcard) {
    if (!repo.startsWith(segments[0])) return false;
    cursor = segments[0].length;
  }

  for (let index = 1; index < segments.length; index += 1) {
    const segment = segments[index];
    if (segment === "") continue;
    const isFinalSegment = index === segments.length - 1;
    if (isFinalSegment && !pattern.endsWith("*")) {
      return repo.endsWith(segment) && repo.length - segment.length >= cursor;
    }
    const matchIndex = repo.indexOf(segment, cursor);
    if (matchIndex === -1) return false;
    cursor = matchIndex + segment.length;
  }

  return pattern.endsWith("*") || cursor === repo.length;
}

// ---------------------------------------------------------------------------
// PR classification.
// ---------------------------------------------------------------------------

/** Check conclusions/states that mean a real CI failure. */
const FAILED = [`FAILURE`, `ERROR`, `TIMED_OUT`, `STARTUP_FAILURE`];
/** Check statuses/states that mean a check is still running. */
const UNFINISHED = [`QUEUED`, `IN_PROGRESS`, `WAITING`, `PENDING`, `REQUESTED`, `EXPECTED`];
/** Maximum number of GitHub enrichment processes allowed at once. */
const MAX_ENRICH_CONCURRENCY = 3;

/** GraphQL: everything needed to classify one PR. */
const PR_QUERY = `
query($owner:String!,$repo:String!,$number:Int!){
  repository(owner:$owner,name:$repo){
    pullRequest(number:$number){
      url number title isDraft createdAt updatedAt mergeable mergeStateStatus
      headRefName baseRefName
      author{ login ... on User{ name } }
      repository{ nameWithOwner }
      reviewDecision
      autoMergeRequest{ enabledAt mergeMethod }
      reviewThreads(first:100){ nodes{ isResolved comments(first:1){ nodes{ author{ login __typename } } } } }
      commits(last:1){ nodes{ commit{ statusCheckRollup{ state contexts(first:100){ nodes{
        __typename
        ... on CheckRun{ name status conclusion }
        ... on StatusContext{ context state }
      } } } } } }
    }
  }
}
`;

/** Optional activity fields used only by scheduler consumers. */
const ACTIVITY_FIELDS = `
      comments(last:1){ nodes{ updatedAt } }
      reviews(last:1){ nodes{ submittedAt } }
`;

/** Query variant that adds activity timestamps without changing default requests. */
const ACTIVITY_QUERY = PR_QUERY.replace(`      reviewDecision\n`, `${ACTIVITY_FIELDS}      reviewDecision\n`)
  .replace(
    `reviewThreads(first:100){ nodes{ isResolved comments(first:1){ nodes{ author{ login __typename } } } } }`,
    `reviewThreads(first:100){ nodes{ isResolved comments(first:1){ nodes{ author{ login __typename } } } latestComments: comments(last:1){ nodes{ updatedAt } } } }`,
  )
  .replace(`commits(last:1){ nodes{ commit{ statusCheckRollup`, `commits(last:1){ nodes{ commit{ committedDate statusCheckRollup`)
  .replace(`... on CheckRun{ name status conclusion }`, `... on CheckRun{ name status conclusion startedAt completedAt }`);

/**
 * Regex matching check names that are HUMAN approval gates (they sit pending by
 * design until a person clicks) rather than self-resolving CI. Overridable via
 * `BASHRC_PR_GATE_CHECK_PATTERN`.
 * @type {RegExp}
 */
const GATE_RE = new RegExp(
  process.env.BASHRC_PR_GATE_CHECK_PATTERN || `approval|approve|reviewer|review required|sign-?off|codeowner|changes ?resolution|\\bcla\\b`,
  `i`,
);

/**
 * Whole-day age of an ISO timestamp.
 * @param {string} iso
 * @returns {number}
 */
function ageInDays(iso) {
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
}

/**
 * The reason icon vocabulary — one glyph naming WHY a PR is in the state it is in.
 *
 * The 🔴/🟡/🟢 signal answers "how bad is it"; three different problems all render 🔴
 * and a reader has to open the PR to find out which. These name the cause at a glance,
 * so a wall of red resolves into "one conflict, two failing builds" without a click.
 *
 * Deliberately distinct silhouettes rather than a themed set — these are scanned in a
 * column, so 💥 vs ⚔️ vs 🗣️ has to be readable at a glance and in a small terminal font.
 *
 * Two encoding rules, both learned the hard way and both checkable against the official
 * Unicode `emoji-test.txt`: prefer a glyph with NO `U+FE0F` variation selector (a VS16
 * pair renders narrow in several terminals and knocks the whole column out of
 * alignment), and prefer the oldest emoji version that says the right thing (a recent
 * codepoint is tofu on an older font). That is why build-in-progress is 🔨 `U+1F528`
 * ("hammer", E0.6, no VS16) rather than 🏗️ `U+1F3D7 U+FE0F` ("building construction",
 * E0.7, VS16). Unicode has no traffic-cone emoji to prefer over either.
 *
 * A glyph also has to survive being read out of context, which is what retired the two
 * cutest ones. 👀 for awaiting-review read as "look at this" — an attention grab on the
 * one row that wants nothing from you, since it is the REVIEWER who is being waited on;
 * ⏳ says "waiting on a person" and matches the ⏳ the status line already uses for a
 * pending approval gate. 🐌 for behind-base editorialized ("slow", "neglected") about a
 * branch that is merely out of date; 🔄 says the actual remedy, which is a sync.
 *
 * Every state keeps an icon even where the wording alone might do, because these are
 * read as a column: drop the glyph from one row and its title starts a character
 * earlier than the other eight, which is exactly the ragged edge the column exists to
 * avoid. In-progress carries an extra ELLIPSIS suffix on the title (see
 * {@link RUNNING_SUFFIX}) — the icon says which state, the trailing … says it is still
 * moving on its own.
 * @type {Record<string, string>}
 */
const REASON_ICONS = sharedStatus.REASON_ICONS;

/**
 * The word form of {@link REASON_ICONS} — same keys, same first-match-wins precedence,
 * so a row can never show an icon and a tag that disagree.
 *
 * An icon is a glance; a tag is a word you can grep, paste into Slack, or read on a
 * terminal that renders the glyph as tofu. Only the states where that precision is
 * worth a few columns carry one: the three ways a PR is BLOCKED (a reviewer said no,
 * the branches disagree, the build broke) plus the two administrative states. The
 * settled and in-flight states (awaiting review, building, ready, ready-with-threads)
 * stay bare — their icon plus the trailing … already says everything a tag would, and
 * tagging all nine would put a bracket on every row and mean nothing.
 *
 * Exactly one of these can appear on a row, because the key is chosen once by
 * {@link reasonKeyFor}. That is the point: "blocked" is a single answer, not a
 * checklist, and the `status` field is where the full component list already lives.
 * @type {Record<string, string>}
 */
const REASON_TAGS = sharedStatus.REASON_TAGS;

/**
 * Trailing marker for a PR whose build is still running.
 *
 * A build is the only state on this list that resolves itself while you read the
 * output — everything else waits on a person. The trailing … says "still moving, come
 * back" in the punctuation every reader already knows, and on a color terminal it is
 * printed in magenta: red, yellow, and green all already mean a roll-up severity here,
 * and blue is the URL line, so any of those would read as a status this is not.
 * @type {string}
 */
const RUNNING_SUFFIX = sharedStatus.RUNNING_SUFFIX;

/**
 * Marker for an armed auto-merge.
 *
 * Auto-merge is NOT an icon — GitHub landing the PR itself is a property of the row,
 * not a tenth reason it is stuck, and giving it a glyph made two unrelated facts
 * compete for the same glance in the reason column. It is a literal word instead, and a
 * yellow one: it qualifies the title without reporting a failure. Being plain text it
 * also survives `--links`, a pipe, `NO_COLOR`, and a redirect, where an escape-based
 * treatment would vanish.
 * @type {string}
 */
const AUTO_MERGE_TAG = sharedStatus.AUTO_MERGE_TAG;

/** ANSI styles for shared semantic status tones. */
const STATUS_TAG_STYLES = Object.freeze({ error: ANSI.blockedTag, warning: ANSI.yellow, success: ANSI.green });

/**
 * Pick the single reason KEY for a classified PR — first match wins.
 *
 * Returns the key rather than the glyph so the icon and the word form can never drift:
 * {@link REASON_ICONS} and {@link REASON_TAGS} are both looked up with this one answer,
 * so there is exactly one precedence list in the file instead of two that agree today.
 *
 * Order is the Work-owed ranking's, not the status string's: a blocked human (P1)
 * outranks broken machinery (P2), which outranks a stale branch (P3). So a PR that is
 * both conflicting and has changes requested reads 🗣️ `[rejected]` — the human is the
 * bigger deal, and the `status` field still lists every component for anyone who needs
 * all of them. "Blocked" is one answer, never a checklist.
 *
 * @param {Object} state Classified booleans/counters for one PR.
 * @param {boolean} state.placeholder Placeholder draft pending implementation.
 * @param {boolean} state.draft Draft or WIP-titled.
 * @param {boolean} state.conflicted `mergeable === "CONFLICTING"`.
 * @param {boolean} state.changesRequested `reviewDecision === "CHANGES_REQUESTED"`.
 * @param {boolean} state.ciFailed A check finished with a failing conclusion.
 * @param {number} state.running Self-resolving checks still in flight.
 * @param {boolean} state.approved `reviewDecision === "APPROVED"`.
 * @param {boolean} state.behind Head branch is behind its base.
 * @param {number} state.openThreads Unresolved review threads.
 * @returns {string} A key of {@link REASON_ICONS}.
 */
function reasonKeyFor(state) {
  return sharedStatus.reasonKeyFor(state);
}

/**
 * @typedef {Object} Row
 * @property {string} url
 * @property {string} repo
 * @property {number} number
 * @property {string} title
 * @property {string} author      Author login.
 * @property {string} authorName  Author's display name, or "" when GitHub has none.
 * @property {string} createdAt
 * @property {string} updatedAt
 * @property {string} [activityAt] Latest observed activity; present only with `--activity`.
 * @property {number} ageDays
 * @property {string} headRefName  PR branch (not returnable by `gh search prs`).
 * @property {string} baseRefName  Target branch.
 * @property {boolean} isDraft
 * @property {boolean} isWip       Title looks like WIP / do-not-merge.
 * @property {boolean} isPlaceholder Draft placeholder pending implementation.
 * @property {string} group        Classification bucket.
 * @property {"🔴"|"🟡"|"🟢"} signal
 * @property {"🔴"|"🟡"|"🟢"} color  Alias of `signal` (roll-up emoji).
 * @property {string} reasonIcon   Single glyph naming WHY (see REASON_ICONS).
 * @property {string} reasonTag    Greppable word form of the same state, or "" when
 *                                 that state carries no tag (see REASON_TAGS).
 * @property {boolean} autoMerge   Auto-merge is armed on this PR.
 * @property {string} autoMergeMethod `SQUASH` / `MERGE` / `REBASE`, or "".
 * @property {string} ci           `CI PASSED` / `CI FAILED — <name>` / `BUILD IN PROGRESS (<n> running)`.
 * @property {string} review       `APPROVED` / `CHANGES REQUESTED` / `AWAITING REVIEW`.
 * @property {string} failedCheck  Name of the first failing check, or "".
 * @property {number} runningChecks
 * @property {number} approvalGates Pending human approval gates (excluded from CI).
 * @property {string} mergeable
 * @property {string} mergeStateStatus
 * @property {number} openThreads
 * @property {number} openHumanThreads
 * @property {number} openBotThreads
 * @property {number} resolvedThreads
 * @property {string} status       Human status summary (`CI PASSED · APPROVED · …`).
 */

/**
 * Turn one enriched GraphQL response into a {@link Row}, or null if unreadable.
 * @param {any} raw Parsed `gh api graphql` JSON.
 * @param {boolean} [includeActivity=false] Whether optional activity fields were requested.
 * @returns {Row|null}
 */
function classify(raw, includeActivity = false) {
  const pr = raw && raw.data && raw.data.repository && raw.data.repository.pullRequest;
  if (!pr) return null;

  const commit = ((pr.commits || {}).nodes || [])[0] || {};
  const rollup = (commit.commit || {}).statusCheckRollup || {};
  const contexts = (rollup.contexts || {}).nodes || [];

  let failedCheck = ``;
  let running = 0;
  let gates = 0;
  const activityDates = includeActivity ? [pr.updatedAt] : [];
  if (includeActivity) {
    const latestComment = ((pr.comments || {}).nodes || [])[0];
    if (latestComment && latestComment.updatedAt) activityDates.push(latestComment.updatedAt);
    const latestReview = ((pr.reviews || {}).nodes || [])[0];
    if (latestReview && latestReview.submittedAt) activityDates.push(latestReview.submittedAt);
    const latestCommit = ((pr.commits || {}).nodes || [])[0];
    if (latestCommit && latestCommit.commit && latestCommit.commit.committedDate) {
      activityDates.push(latestCommit.commit.committedDate);
    }
    ((pr.reviewThreads || {}).nodes || []).forEach((thread) => {
      const latest = ((thread.latestComments || {}).nodes || [])[0];
      if (latest && latest.updatedAt) activityDates.push(latest.updatedAt);
    });
  }

  contexts.forEach((check) => {
    const name = check.name || check.context || `check`;
    const verdict = check.conclusion || check.state || ``;
    if (includeActivity && check.startedAt) activityDates.push(check.startedAt);
    if (includeActivity && check.completedAt) activityDates.push(check.completedAt);
    const unfinished = UNFINISHED.includes(check.status || ``) || UNFINISHED.includes(verdict);

    if (GATE_RE.test(name)) {
      // Human approval gate: pending-by-design, so it never counts as running CI.
      if (unfinished || FAILED.includes(verdict)) gates += 1;
      return;
    }
    if (unfinished) {
      running += 1;
      return;
    }
    if (FAILED.includes(verdict) && failedCheck === ``) failedCheck = name;
  });

  let openHuman = 0;
  let openBot = 0;
  let resolvedThreads = 0;
  ((pr.reviewThreads || {}).nodes || []).forEach((thread) => {
    if (thread.isResolved) {
      resolvedThreads += 1;
      return;
    }
    const first = ((thread.comments || {}).nodes || [])[0] || {};
    if ((first.author || {}).__typename === `Bot`) openBot += 1;
    else openHuman += 1;
  });
  const openThreads = openHuman + openBot;
  const activityAt = includeActivity
    ? activityDates
        .filter((date) => typeof date === `string` && !Number.isNaN(Date.parse(date)))
        .sort()
        .pop() || pr.updatedAt
    : ``;

  const decision = pr.reviewDecision || ``;
  const conflicted = pr.mergeable === `CONFLICTING`;
  const rawTitle = pr.title || ``;
  const draft = pr.isDraft === true;

  const slug = (pr.repository || {}).nameWithOwner || ``;
  // Strip a leading `[repo]` tag that just repeats this PR's own repo name.
  let title = rawTitle.replace(/\[([^\]]+)\]\s*/g, (match, inner) => (inner === slug.split(`/`).pop() ? `` : match));
  const wip = isWipTitle(title);
  if (wip) title = normalizeWipTitle(title);
  const placeholder = draft && /placeholder/i.test(title);

  const red = failedCheck !== `` || decision === `CHANGES_REQUESTED` || conflicted;
  const green = failedCheck === `` && running === 0 && decision === `APPROVED` && !conflicted;

  let group = `NEED APPROVAL`;
  if (draft || wip) group = `NOT READY / WIP / DRAFT`;
  else if (red) group = `NEEDS ATTENTION`;
  else if (green) group = openThreads > 0 ? `READY TO MERGE (with comments)` : `READY TO MERGE`;

  const ci = failedCheck !== `` ? `CI FAILED — ${failedCheck}` : running > 0 ? `BUILD IN PROGRESS (${running} running)` : `CI PASSED`;
  const review = decision === `APPROVED` ? `APPROVED` : decision === `CHANGES_REQUESTED` ? `CHANGES REQUESTED` : `AWAITING REVIEW`;

  const status = [ci, review];
  if (conflicted) status.push(`MERGE CONFLICT`);
  if (openThreads > 0) status.push(`💬 ${openThreads} open${openBot > 0 ? ` (${openHuman} human, ${openBot} bot)` : ``}`);
  if (gates > 0) status.push(`⏳ ${gates} approval gate${gates > 1 ? `s` : ``}`);
  if (pr.mergeStateStatus === `BEHIND`) status.push(`BEHIND ${pr.baseRefName || `base`}`);

  const signal = red ? `🔴` : green ? `🟢` : `🟡`;

  /** @type {boolean} GitHub will merge this itself once the gates clear. */
  const autoMerge = Boolean(pr.autoMergeRequest && pr.autoMergeRequest.enabledAt);
  /** @type {string} `SQUASH` / `MERGE` / `REBASE`, or "" when auto-merge is off. */
  const autoMergeMethod = autoMerge ? (pr.autoMergeRequest || {}).mergeMethod || `` : ``;
  if (autoMerge) status.push(`AUTO-MERGE${autoMergeMethod ? ` (${autoMergeMethod.toLowerCase()})` : ``}`);

  /** @type {string} The one state key naming why this PR sits where it does. */
  const reasonKey = reasonKeyFor({
    placeholder,
    draft: draft || wip,
    conflicted,
    changesRequested: decision === `CHANGES_REQUESTED`,
    ciFailed: failedCheck !== ``,
    running,
    approved: decision === `APPROVED`,
    behind: pr.mergeStateStatus === `BEHIND`,
    openThreads,
  });
  /** @type {string} Single glyph naming that state. */
  const reasonIcon = REASON_ICONS[reasonKey] || REASON_ICONS.UNKNOWN;
  /** @type {string} Greppable word form of that state, or "" where a tag adds nothing. */
  const reasonTag = REASON_TAGS[reasonKey] || ``;

  // The row is the machine contract consumed by /sy-list-prs.
  // The human renderer uses only url/title/signal/status/ageDays/isDraft; the rest
  // exist so a JSON consumer never has to fall back to a per-PR `gh pr view` —
  // notably headRefName/baseRefName (which `gh search prs` cannot return) and the
  // resolved / human-vs-bot thread split (which `gh pr view --json` cannot return).
  return {
    url: pr.url,
    repo: slug,
    number: pr.number,
    title,
    author: (pr.author || {}).login || ``,
    authorName: (pr.author || {}).name || ``,
    createdAt: pr.createdAt,
    updatedAt: pr.updatedAt,
    ...(includeActivity ? { activityAt } : {}),
    ageDays: ageInDays(pr.createdAt),
    headRefName: pr.headRefName || ``,
    baseRefName: pr.baseRefName || ``,
    isDraft: draft,
    isWip: wip,
    isPlaceholder: placeholder,
    group,
    signal,
    color: signal,
    reasonIcon,
    reasonTag,
    autoMerge,
    autoMergeMethod,
    ci,
    review,
    failedCheck,
    runningChecks: running,
    approvalGates: gates,
    mergeable: pr.mergeable || ``,
    mergeStateStatus: pr.mergeStateStatus || ``,
    openThreads,
    openHumanThreads: openHuman,
    openBotThreads: openBot,
    resolvedThreads,
    status: status.join(` · `),
  };
}

/**
 * Detect WIP markers that make a PR not ready.
 * @param {string} title
 * @returns {boolean}
 */
function isWipTitle(title) {
  return /(^|[^a-z])(wip|do not merge|dnm)([^a-z]|$)/i.test(title);
}

/**
 * Normalize leading WIP markers without dropping the title's meaningful text.
 * @param {string} title
 * @returns {string}
 */
function normalizeWipTitle(title) {
  const body = title.replace(/^(?:\s*(?:\[\s*(?:wip|do not merge|dnm)\s*\]|wip|do not merge|dnm)\s*:?\s*(?:[—–-]\s*)?)+/i, ``).trim();
  return `WIP: ${body}`;
}

// ---------------------------------------------------------------------------
// Local result cache.
// ---------------------------------------------------------------------------

/**
 * Build a stable, account- and query-specific cache path.
 * @param {Options} opts Listing options that affect the GitHub query.
 * @param {string} author Resolved GitHub author qualifier.
 * @param {string[]} repos Resolved and non-ignored repository slugs.
 * @param {string[]} ignoredRepoPatterns Current repo-ignore patterns.
 * @param {string} login Authenticated GitHub login.
 * @returns {string} Cache file path.
 */
function cachePathFor(opts, author, repos, ignoredRepoPatterns, login) {
  const identity = JSON.stringify({
    version: PR_LIST_CACHE_VERSION,
    host: process.env.GH_HOST || `github.com`,
    login,
    author,
    limit: opts.limit,
    repos,
    ignoredRepoPatterns: [...ignoredRepoPatterns].sort(),
    activity: opts.activity,
  });
  const key = crypto.createHash(`sha256`).update(identity).digest(`hex`);
  return path.join(PR_LIST_CACHE_DIR, `${key}.json`);
}

/**
 * Read one valid cached listing, if present.
 * @param {string} file Cache file path.
 * @returns {{fetchedAt:number, rows:Row[], unreadable:number}|null} Cached entry or null.
 */
function readCachedListing(file) {
  try {
    const entry = JSON.parse(fs.readFileSync(file, `utf8`));
    if (
      entry.version !== PR_LIST_CACHE_VERSION ||
      !Number.isFinite(entry.fetchedAt) ||
      !Array.isArray(entry.rows) ||
      !Number.isInteger(entry.unreadable) ||
      entry.unreadable !== 0
    )
      return null;
    return entry;
  } catch {
    return null;
  }
}

/**
 * Persist a complete listing atomically with owner-only permissions.
 * Cache failures do not block a live GitHub listing.
 * @param {string} file Cache file path.
 * @param {Row[]} rows Fully enriched PR rows.
 * @returns {void}
 */
function writeCachedListing(file, rows) {
  const temporary = `${file}.${process.pid}.${crypto.randomBytes(6).toString(`hex`)}.tmp`;
  try {
    fs.mkdirSync(PR_LIST_CACHE_DIR, { recursive: true, mode: 0o700 });
    fs.chmodSync(PR_LIST_CACHE_DIR, 0o700);
    fs.writeFileSync(temporary, JSON.stringify({ version: PR_LIST_CACHE_VERSION, fetchedAt: Date.now(), unreadable: 0, rows }), {
      mode: 0o600,
    });
    fs.renameSync(temporary, file);
    fs.chmodSync(file, 0o600);
  } catch (error) {
    try {
      fs.rmSync(temporary, { force: true });
    } catch (cleanupError) {
      info(`>>> WARNING: could not remove temporary PR cache file: ${cleanupError.message}`);
    }
    info(`>>> WARNING: could not write local PR cache: ${error.message}`);
  }
}

/**
 * Recognize GitHub primary and secondary rate-limit responses.
 * @param {string} message Process error text.
 * @returns {boolean} Whether GitHub reported a rate limit.
 */
function isRateLimitError(message) {
  return /rate limit|secondary rate|abuse detection/i.test(message);
}

// ---------------------------------------------------------------------------
// gh calls.
// ---------------------------------------------------------------------------

/**
 * Resolve the author qualifier the GitHub search should carry.
 *
 * An empty string means "no author restriction" — which only ever reaches
 * `gh search prs` alongside a repo scope, because an unrestricted search of all
 * of GitHub is meaningless (see {@link main}).
 * @param {Options} opts
 * @returns {string} A login, `@me`, or `` for no restriction.
 */
function authorQualifier(opts) {
  if (opts.author) return opts.author;
  return opts.mine === true ? `@me` : ``;
}

/** @type {string|null} Memoized viewer login, so `gh api user` runs at most once. */
let cachedLogin = null;

/**
 * Resolve the authenticated user's login.
 *
 * Identifies the active account for private cache isolation and for filtering mixed-author listings.
 * @returns {string} The login, or `` when gh cannot answer.
 */
function myLogin() {
  if (cachedLogin !== null) return cachedLogin;
  const res = spawnSync(`gh`, [`api`, `user`, `--jq`, `.login`], { encoding: `utf-8` });
  cachedLogin = res.status === 0 ? String(res.stdout || ``).trim() : ``;
  if (!cachedLogin) info(`>>> WARNING: could not resolve GitHub login; account-specific PR caching is disabled.`);
  return cachedLogin;
}

/**
 * Search open PRs across the given repos (or all of GitHub when `repos` is empty).
 * @param {string} author Author qualifier, or `` for every author.
 * @param {number} limit
 * @param {string[]} repos
 * @returns {Array<{number:number, repository:{nameWithOwner:string}, url:string}>}
 */
function searchPrs(author, limit, repos) {
  const repoFlags = repos.flatMap((r) => [`--repo`, r]);
  const authorFlags = author ? [`--author=${author}`] : [];
  const res = spawnSync(
    `gh`,
    [`search`, `prs`, ...authorFlags, `--state=open`, `--limit=${limit}`, ...repoFlags, `--json`, `number,repository,url`],
    { encoding: `utf-8` },
  );
  if (res.status !== 0) {
    const message = res.stderr || `gh search prs exited with status ${res.status}`;
    const error = new Error(`GitHub search failed:\n${message}`);
    error.rateLimited = isRateLimitError(message);
    throw error;
  }
  try {
    return JSON.parse(res.stdout);
  } catch {
    die(`could not parse GitHub search output`);
  }
}

/**
 * Enrich one search hit with a per-PR GraphQL query.
 * @param {{number:number, repository:{nameWithOwner:string}}} pr
 * @param {boolean} [includeActivity=false] Whether to request optional activity fields.
 * @returns {Promise<{raw:string|null, error:string}>} Raw JSON or diagnostic text.
 */
function queryPr(pr, includeActivity = false) {
  const [owner, repo] = pr.repository.nameWithOwner.split(`/`);
  return new Promise((resolve) => {
    const child = spawn(
      `gh`,
      [
        `api`,
        `graphql`,
        `-f`,
        `owner=${owner}`,
        `-f`,
        `repo=${repo}`,
        `-F`,
        `number=${pr.number}`,
        `-f`,
        `query=${includeActivity ? ACTIVITY_QUERY : PR_QUERY}`,
      ],
      { stdio: [`ignore`, `pipe`, `pipe`] },
    );
    let stdout = ``;
    let stderr = ``;
    child.stdout.on(`data`, (chunk) => {
      stdout += chunk;
    });
    child.stderr.on(`data`, (chunk) => {
      stderr += chunk;
    });
    child.on(`error`, (error) => resolve({ raw: null, error: error.message }));
    child.on(`close`, (status) =>
      resolve(status === 0 ? { raw: stdout, error: `` } : { raw: null, error: stderr || `gh api graphql exited with status ${status}` }),
    );
  });
}

/**
 * Enrich search hits with bounded GraphQL queries, reporting progress to stderr every ten completions.
 * @param {Array<{number:number, repository:{nameWithOwner:string}}>} hits
 * @param {boolean} [includeActivity=false] Whether to request optional activity fields.
 * @returns {Promise<{rows: Row[], unreadable: number, rateLimitError:string}>}
 */
async function enrich(hits, includeActivity = false) {
  const rows = Array.from({ length: hits.length });
  let unreadable = 0;
  let nextIndex = 0;
  let completed = 0;
  let rateLimitError = ``;

  const worker = async () => {
    while (nextIndex < hits.length && !rateLimitError) {
      const index = nextIndex;
      nextIndex += 1;
      const result = await queryPr(hits[index], includeActivity);
      let row = null;
      if (result.raw !== null) {
        try {
          row = classify(JSON.parse(result.raw), includeActivity);
        } catch {
          row = null;
        }
      } else if (isRateLimitError(result.error)) {
        rateLimitError = result.error;
      }
      if (row) rows[index] = row;
      else unreadable += 1;
      completed += 1;
      if (completed % 10 === 0) process.stderr.write(`\r>>> enriching ${completed}/${hits.length}`);
    }
  };

  const workerCount = Math.min(MAX_ENRICH_CONCURRENCY, hits.length);
  await Promise.all(Array.from({ length: workerCount }, worker));

  if (hits.length > 0) process.stderr.write(`\r\x1b[K`); // clear the progress line
  return { rows: rows.filter(Boolean), unreadable, rateLimitError };
}

// ---------------------------------------------------------------------------
// Rendering.
// ---------------------------------------------------------------------------

/**
 * Human label for a PR author.
 *
 * Your own PRs read `ME` so they stand out in a mixed list; everyone else gets
 * their first name when GitHub knows one, and their handle when it does not —
 * a first name is what a person is called in conversation, a login is not.
 * @param {Row} row Enriched row.
 * @param {string} me Viewer login, or `` when unknown.
 * @returns {string} Display label such as `ME`, `Alice`, or `@alice`.
 */
function authorLabel(row, me) {
  if (me && row.author && row.author === me) return `ME`;
  const first = String(row.authorName || ``)
    .trim()
    .split(/\s+/)[0];
  if (first) return first;
  return row.author ? `@${row.author}` : `@unknown`;
}

/**
 * Print the resolved rows in the requested format.
 * @param {Row[]} rows Already filtered + sorted.
 * @param {Options} opts
 * @param {boolean} color Whether ANSI color is allowed.
 * @param {boolean} [showAuthors] Label each row with its author (a mixed-author listing).
 * @param {string} [me] Viewer login, used to render your own rows as `ME`.
 * @returns {void}
 */
function render(rows, opts, color, showAuthors = false, me = ``) {
  if (opts.asJson) {
    process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
    return;
  }

  if (opts.linksOnly) {
    rows.forEach((row) => process.stdout.write(`${row.url}\n`));
    return;
  }

  rows.forEach((row, idx) => {
    // Icons lead the TITLE line only. The URL line stays bare on purpose — callers
    // read it as machine input, and a prefix there breaks every one of them.
    //
    // Three independent facts, three treatments, so none competes with another:
    //   reason icon  — WHICH state, one glyph, always present so the column stays flush
    //   reason/status tags — greppable facts colored by their shared semantic tone
    //   [automerged] — yellow, because auto-merge is informative rather than a failure
    //   trailing … — magenta, only while a build is actually running
    // At most ONE reason tag ever appears: the key is chosen once, so "blocked" is a
    // single answer rather than a checklist. Only styling is conditional on color —
    // every text part prints either way, so a piped render loses tone, never a fact.
    /** Applies a tag style and restores the row title color afterward.
     * @param {string} text Text to render.
     * @param {string} style ANSI style escape.
     * @returns {string} Styled text when color is enabled, or plain text otherwise.
     */
    const paint = (text, style) => (color ? `${style}${text}${ANSI.reset}${titleColorFor(row.signal, row.isPlaceholder)}` : text);
    /** Applies the shared semantic tone to one PR status tag.
     * @param {string} tag Bracketed status tag.
     * @returns {string} Styled tag text.
     */
    const paintStatusTag = (tag) => {
      const tone = sharedStatus.getStatusTagTone(tag);
      return paint(tag, STATUS_TAG_STYLES[tone] || ANSI.yellow);
    };
    const parts = [row.reasonIcon];
    if (row.openThreads > 0) parts.push(paintStatusTag(`[${row.openThreads}]`));
    if (row.reasonTag) parts.push(paintStatusTag(row.reasonTag));
    if (row.failedCheck) parts.push(paintStatusTag(`[ci_failed]`));
    if (row.runningChecks > 0) parts.push(paintStatusTag(`[ci_wip]`));
    else if (row.ci === `CI PASSED`) parts.push(paintStatusTag(`[ci_success]`));
    if (row.review === `APPROVED`) parts.push(paintStatusTag(`[pr_approved]`));
    if (row.review === `CHANGES REQUESTED`) parts.push(paintStatusTag(`[pr_blocked]`));
    if (row.autoMerge) parts.push(paintStatusTag(AUTO_MERGE_TAG));
    // Who wrote it, but only when the listing can hold more than one person — in a
    // mine-only run the answer is the same on every row and would be pure noise.
    if (showAuthors) parts.push(paint(authorLabel(row, me), ANSI.dim));
    // Branch name sits between the tags and the title: it is the handle every local
    // command wants (worktree, checkout, log) and it is the only field that says WHERE
    // the work lives. Cyan + a ` · ` separator so it reads as a prefix on the title
    // rather than as part of it, and so a title starting with punctuation stays legible.
    if (row.headRefName) parts.push(`${paint(row.headRefName, ANSI.cyan)} ·`);
    parts.push(row.title);

    const running = row.runningChecks > 0 ? (color ? `${ANSI.magenta}${RUNNING_SUFFIX}${ANSI.reset}` : RUNNING_SUFFIX) : ``;
    const body = parts.join(` `);
    const title = color ? `${titleColorFor(row.signal, row.isPlaceholder)}${body}${ANSI.reset}${running}` : `${body}${running}`;

    const lines = [title];
    if (!opts.omitUrl) lines.push(formatLink(row.url, color));
    if (opts.verbose) {
      const when = `${row.createdAt.replace(`T`, ` `).replace(`Z`, ``).slice(0, 16)}`;
      lines.push(`${when} (${row.ageDays}d) · ${row.signal} ${row.status}`);
    }
    process.stdout.write(`${lines.join(`\n`)}\n`);
    if (idx < rows.length - 1) process.stdout.write(`\n`);
  });
}

/** Maximum repo slugs named in one progress line before the rest are counted. */
const MAX_NAMED_REPOS = 12;

/**
 * Render a repo list for a progress line, capped so a 60-repo scan stays readable.
 * @param {string[]} repos `owner/repo` slugs.
 * @returns {string} Space-separated slugs, with a `+N more` tail when truncated.
 */
function formatRepoList(repos) {
  const named = repos.slice(0, MAX_NAMED_REPOS).join(` `);
  const rest = repos.length - MAX_NAMED_REPOS;
  return rest > 0 ? `${named} +${rest} more` : named;
}

/**
 * Describe whose PRs a run is about, for the progress and summary lines.
 * @param {Options} opts
 * @param {string} author Resolved author qualifier.
 * @returns {string} e.g. `@me`, `everyone but yours`, `everyone's`.
 */
function describeAudience(opts, author) {
  if (opts.author) return opts.author;
  if (author) return `@me`;
  return opts.mine === false ? `everyone but yours` : `everyone's`;
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------

/**
 * Resolve CLI scope, use fresh cached results when available, and render PR data.
 * Uses stale account-scoped cache after GitHub rate limits; diagnostics go to STDERR.
 * @returns {Promise<void>} Resolves after rendering or an empty result.
 * @throws {Error} If an unhandled query, filesystem, or process operation fails.
 */
async function main() {
  const opts = parseArgs(process.argv.slice(2));

  try {
    execSync(`gh --version`, { stdio: `ignore` });
  } catch {
    die(`gh is not installed. Install it and run 'gh auth login'.`);
  }

  const author = authorQualifier(opts);

  // No author restriction and no scope would be a literal search of every open PR
  // on GitHub, so imply --cwd. Narrowing to the repos in front of you is the only
  // reading of "everyone's PRs" that means anything.
  if (!author && opts.repoSpecs.length === 0 && !opts.useCwd) {
    opts.useCwd = true;
    info(`>>> no author filter given, so scoping to git repos at/below ${process.cwd()}`);
  }

  const resolvedRepos = resolveRepos(opts);
  const explicitScope = opts.repoSpecs.length > 0 || opts.useCwd;

  // --cwd (or explicit paths) that resolved to nothing: nudge toward a global run.
  if (explicitScope && resolvedRepos.length === 0) {
    if (opts.useCwd)
      info(`list_prs: no git repos found at/below ${process.cwd()} — pass owner/repo, or --me=1 to search all your repos on GitHub.`);
    else die(`no repos resolved from the given arguments.`);
    if (opts.asJson) process.stdout.write(`[]\n`);
    return;
  }

  const ignoredRepoPatterns = loadIgnoredRepoPatterns();
  const repos = resolvedRepos.filter((repo) => !isIgnoredRepo(repo, ignoredRepoPatterns));
  if (explicitScope && repos.length === 0) {
    info(`>>> every scoped repository matches a configured repo-ignore pattern.`);
    if (opts.asJson) process.stdout.write(`[]\n`);
    return;
  }

  // Name the repos rather than counting them: "3 repo(s)" cannot tell you that the
  // one repo you cared about was not among them.
  const scopeLabel = repos.length > 0 ? `${repos.length} repo(s): ${formatRepoList(repos)}` : `all of GitHub`;
  const scanScope = repos.length > 0 ? `${repos.length} repo(s)` : `all of GitHub`;
  const scanLines = [`>>> scanning ${scanScope} for open ${describeAudience(opts, author)} PRs:`];
  if (repos.length > 0) scanLines.push(``, ...repos.map((repo) => `- ${repo}`));
  infoBlock(scanLines, { trailingBlankLine: true });
  info(LINE_BREAK_EQUAL);

  // Resolve the account before cache lookup so switching GitHub users cannot reuse
  // another account's private PR inventory.
  const me = myLogin();
  if (!me && opts.mine !== true) info(`>>> WARNING: your own PRs cannot be identified in this listing.`);
  const cacheFile = me ? cachePathFor(opts, author, repos, ignoredRepoPatterns, me) : null;
  const cached = cacheFile ? readCachedListing(cacheFile) : null;
  const cacheAge = cached ? Date.now() - cached.fetchedAt : Infinity;
  let rows;
  let unreadable = 0;
  let usedCache = false;

  if (cached && cacheAge >= 0 && cacheAge < PR_LIST_CACHE_TTL_MS) {
    rows = cached.rows;
    unreadable = cached.unreadable;
    usedCache = true;
    info(`>>> using PR cache (${Math.floor(cacheAge / 1000)}s old).`);
  } else {
    try {
      const hits = searchPrs(author, opts.limit, repos).filter(
        (hit) => !isIgnoredRepo(hit?.repository?.nameWithOwner ?? ``, ignoredRepoPatterns),
      );
      if (hits.length >= opts.limit) info(`>>> WARNING: hit --limit=${opts.limit}; results may be truncated.`);

      const result = await enrich(hits, opts.activity);
      if (result.rateLimitError) {
        const fallback = cached && cacheAge >= 0 && cacheAge <= PR_LIST_CACHE_MAX_STALE_MS ? cached : null;
        if (!fallback) die(`GitHub rate limit reached and no usable cached listing exists:\n${result.rateLimitError}`);
        rows = fallback.rows;
        unreadable = fallback.unreadable;
        usedCache = true;
        info(`>>> WARNING: GitHub rate limit reached; using cached PR data (${Math.floor(cacheAge / 60000)}m old).`);
      } else {
        rows = result.rows;
        unreadable = result.unreadable;
        if (cacheFile && unreadable === 0) writeCachedListing(cacheFile, rows);
      }

      if (hits.length === 0 && !usedCache) {
        info(`>>> no open ${describeAudience(opts, author)} PRs found in ${scopeLabel}.`);
        if (opts.asJson) process.stdout.write(`[]\n`);
        return;
      }
    } catch (error) {
      const fallback = error.rateLimited && cached && cacheAge >= 0 && cacheAge <= PR_LIST_CACHE_MAX_STALE_MS ? cached : null;
      if (!fallback) die(error.message);
      rows = fallback.rows;
      unreadable = fallback.unreadable;
      usedCache = true;
      info(`>>> WARNING: GitHub rate limit reached; using cached PR data (${Math.floor(cacheAge / 60000)}m old).`);
    }
  }

  if (rows.length === 0 && unreadable === 0) {
    info(`>>> no open ${describeAudience(opts, author)} PRs found in ${scopeLabel}.`);
    if (opts.asJson) process.stdout.write(`[]\n`);
    return;
  }

  // `--me=0` is "everyone but me": GitHub search has no not-author qualifier, so the
  // exclusion happens here, against the login gh reports for the current token.
  const mine = opts.mine === false && me ? rows.filter((r) => r.author === me).length : 0;
  const audience = opts.mine === false && me ? rows.filter((r) => r.author !== me) : rows;

  // Default view hides the fully-clear group; --all keeps it.
  const filtered = opts.keepReady ? audience : audience.filter((r) => r.group !== `READY TO MERGE`);
  const sortRank = (row) => (row.isPlaceholder ? 2 : row.isWip || row.isDraft ? 1 : 0);
  filtered.sort((a, b) => sortRank(a) - sortRank(b) || a.createdAt.localeCompare(b.createdAt));

  /** Explicit color preference; undefined retains automatic TTY detection. */
  const forceColor = process.env.FORCE_COLOR;
  /** Whether the caller requested terminal styles for this human view. */
  const wantsColor = forceColor === undefined ? Boolean(process.stdout.isTTY) : [``, `1`, `2`, `3`].includes(forceColor);
  /** Machine formats and NO_COLOR always suppress presentation escapes. */
  const color = wantsColor && !process.env.NO_COLOR && !opts.asJson && !opts.linksOnly;
  render(filtered, opts, color, opts.mine !== true, me);

  const listedRepos = [...new Set(filtered.map((r) => r.repo))];
  const summaryLines = [
    `>>> ${audience.length} open · ${filtered.length} listed · oldest first, WIP last, Placeholder after WIP` +
      `${mine > 0 ? ` · ${mine} of yours hidden by --me=0` : ``}` +
      `${unreadable > 0 ? ` · ${unreadable} PR(s) could not be fetched` : ``}`,
  ];
  if (listedRepos.length > 0) summaryLines.push(`>>> listed from ${listedRepos.length} repo(s): ${formatRepoList(listedRepos)}`);
  infoBlock(summaryLines);
}

main();

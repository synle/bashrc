[Sy] List open PRs by readiness across scoped repositories. Report only; never start review or repair.

Report only. Do not write to GitHub or the PR ledger, dispatch workers, or start a watch. Listing a URL or rank does not select it for execution.

## Inputs

`$ARGUMENTS` is a free-form string that may carry a **format keyword**, a **scope**, an **author**, and optional **filters**.

- **Format keyword** (one of, case-insensitive): `short`, `long`, `table`, `links`, `clusters`. Defaults to `short` if absent. `links` (alias `link`) prints bare PR URLs with no headings at all. `clusters` (aliases `cluster`, `grouped`, `feature`) prints the same URLs bucketed by **feature cluster** — one feature that spans several repos reads as one block — with a running `pr<N>` handle on every line; it is what `/sy-pr-list-pending` renders.
- **Scope** — pick exactly one (first match wins):
  - **PWD** (default, no scope token present) — scan for git repos at or below cwd, two levels deep (depth chosen because PRs often live in nested repo folders), and list `@me` open PRs in those repos only. PWD scope forces author = `@me` (ignores any author token).
  - **All** — one of: `all`, `every`, `global` (case-insensitive). Every open PR for the resolved author across all repos.
  - **Other authors** — `scope=other` lists PRs by everyone except the current user in repositories under cwd. It does not accept author or PR-reference tokens.
  - **PWD keyword** — one of the PWD keyword set (see below, case-insensitive). Same as default PWD scope above.
  - **Explicit PR refs** — one or more PR refs: full URL (`https://github.com/<owner>/<repo>/pull/<n>`), shorthand `<owner>/<repo>#<n>`, `#<n>`, or bare digits `<n>`. Bare `#<n>` / digits require cwd to be a git repo (resolve `<owner>/<repo>` via `git remote get-url origin`, never from the folder name — see Repo Identification). Explicit-refs scope is author-agnostic (you asked for those PRs).
- **Author** (only meaningful in `all` scope): a GitHub handle, a full name, or one of `me`/`mine`/`self` (= current user). Defaults to `@me`.
- **Filters** — optional `pending` removes fully clear PRs and placeholder drafts before sorting or clustering. `reviewable` requires `pending` and also removes every draft or WIP PR.

**PWD keyword set:** `pwd`, `.`, `./`, `here`, `cwd`, `this folder`, `this-folder` (case-insensitive, trimmed).

Examples:

- `/sy-pr-list` → short format, `@me` PRs in repos under cwd (default)
- `/sy-pr-list short` → short format, `@me` PRs in repos under cwd
- `/sy-pr-list all` → short format, all `@me` PRs across all repos
- `/sy-pr-list long all` → long format, all `@me` PRs across all repos
- `/sy-pr-list table` → table format, `@me` PRs in repos under cwd
- `/sy-pr-list alice` → short format, author `alice` (scope = all, since alice is an author token)
- `/sy-pr-list long alice` → long format, author `alice`
- `/sy-pr-list alice table` → table format, author `alice`
- `/sy-pr-list pwd` → short format, `@me` PRs in repos under cwd (2 levels)
- `/sy-pr-list table here` → table format, `@me` PRs in repos under cwd
- `/sy-pr-list long https://github.com/acme/widget-store/pull/42 acme/api#7` → long format, those two PRs only
- `/sy-pr-list #42` → short format, PR #42 in cwd's repo (cwd must be a git repo)
- `/sy-pr-list links` → bullet list of PR URLs (`- <url>` per line) — `@me` PRs in repos under cwd
- `/sy-pr-list links all` → bullet list of every `@me` PR URL across all repos
- `/sy-pr-list clusters` → `@me` PRs under cwd, bucketed by feature cluster, numbered `pr1`, `pr2`, …
- `/sy-pr-list clusters all` → same clustering across every repo
- `/sy-pr-list clusters pending pwd` → pending owned PRs, filtered before clustering
- `/sy-pr-list clusters pending reviewable scope=other` → pending, non-draft PRs by other authors under cwd

## Parsing $ARGUMENTS

1. Tokenize `$ARGUMENTS` on whitespace. (Quoted multi-word author names — e.g. `"Alice Doe"` — preserve as one token.)
2. **Extract the format keyword** — pick the first token (case-insensitive) that matches `short`, `long`, `table`, `links` / `link` (both normalize to `links`), `clusters` / `cluster` / `grouped` / `feature` (all four normalize to `clusters`). Remove it from the token list. If no match, format = `short`.
3. **Extract filters** — remove `pending` and `reviewable` tokens, case-insensitively. `reviewable` without `pending` is an error. Apply filters before display sorting and feature clustering.
4. **Determine scope from remaining tokens** (first match wins):
   - **Explicit PR refs** — every remaining token is a PR ref (URL, `<owner>/<repo>#<n>`, `#<n>`, or pure digits) → scope = explicit. Normalize each to a full URL (bare `#<n>` / digits require cwd is a git repo with GitHub `origin`; resolve `<owner>/<repo>` via `git remote get-url origin` — never from the folder name; bad tokens error out — do NOT silently skip).
   - **`scope=other`** — scope = other; list everyone else's PRs in repositories under cwd. Reject any additional author, scope, or PR-reference token.
   - **PWD keyword** — first remaining token (case-insensitive) is one of the PWD keyword set → scope = pwd. Any extra tokens after the keyword are an error (PWD mode takes no author or refs).
   - **`all` / `every` / `global`** — scope = all.
   - **Otherwise** → scope = all (default for author tokens). The remaining tokens form the author:
     - Empty → current user (`--author=@me`).
     - Single token of `me`/`mine`/`self` (case-insensitive) → current user.
     - Single token (no spaces) → treat as a GitHub handle (`--author=<token>`).
     - Multiple tokens → treat as a full name. Resolve via `gh api "search/users?q=<name>" --jq '.items[0].login'` and confirm the match with the user before proceeding.
5. **No mixing.** A scope token cannot be combined with explicit refs; pick one. Filters can be combined with `pwd` or `scope=other`.

## Fetch PR data

**Fast path — one call instead of one-per-PR.** Everything in this section (repo discovery, the open-PR search, CI rollup, review decision, review threads, mergeability) is already implemented as a standalone command, `list_prs` — a Node CLI installed at `~/.local/bin/list_prs`, with four shell wrappers (`pr_list_my_open` / `pr_list_my_need_attention` / `pr_list_other_open` / `pr_list_other_need_attention`, plus `pr_list` as a bare alias for the first). It enriches up to three PRs concurrently, keeps successful rows in search order before display sorting, normalizes leading WIP / DO NOT MERGE / DNM markers to one `WIP: ` prefix, and places WIP rows after non-WIP rows. Check for it first:

```bash
type pr_list_my_open
```

When it exists, one call returns the whole set as JSON and every field below is already in it — no `gh search prs`, no per-PR `gh pr view`, no per-PR GraphQL:

```bash
pr_list_my_open --json                                  # scope = all  (every repo you have a PR in)
pr_list_my_open --json --cwd                            # scope = pwd  (git repos discovered at/below cwd)
pr_list_my_open --json --activity                       # opt-in activity data; default output stays unchanged
pr_list_my_open --json <owner>/<repo> <owner>/<repo>    # explicit repo list
pr_list_my_open --json --author=<handle>                # same scopes, one named author
pr_list_other_open --json --cwd                         # everyone else's PRs in the repos below cwd
pr_list_other_need_attention --json --cwd               # pending PRs by everyone else in the repos below cwd
pr_list_my_need_attention --json --activity --cwd        # pending owned PRs with head SHA and activity timestamp
```

`pr_list_my_open` is `list_prs --all --me=1` — every open PR, ready-to-merge ones included. For pending `pwd` scope, use `pr_list_my_need_attention`; for pending `other` scope, use `pr_list_other_need_attention`. Both remove fully clear PRs before rendering. Apply any remaining placeholder or reviewability filter before sorting and clustering. Repo scope is a flag, not a positional: with no repo argument and no `--cwd` a mine-only search is **global** (every repo you have an open PR in); pass `--cwd` to scope it to the git repos at or below the current folder. Audience is `--me=1` (yours) / `--me=0` (everyone but you) / omitted (everyone), and anything wider than yourself implies `--cwd`, since an unscoped search of everyone's PRs is all of GitHub. `--json` output is always plain (no ANSI); the default text render is two lines per PR (colored title, then URL), `--verbose` adds a third metadata line, `--links` prints only the URLs, and color is emitted only for an interactive terminal.

Each JSON row normally carries `url repo number title author createdAt updatedAt ageDays headRefName baseRefName isDraft isWip group signal color reasonIcon reasonTag autoMerge autoMergeMethod ci review failedCheck runningChecks approvalGates mergeable mergeStateStatus openThreads openHumanThreads openBotThreads resolvedThreads status`. With opt-in `--activity`, it additionally carries `activityAt` (the newest observed PR, commit, issue-comment, review, review-thread-comment, or CI timestamp) and `headSha` (the current head commit SHA). The default row shape, GraphQL query, and wrapper behavior stay unchanged. `headRefName` / `baseRefName` (which `gh search prs` cannot return) and the unresolved / bot-vs-human thread split (which `gh pr view --json` cannot return) are already present on the normal fast path. `group` is already this file's Classification; `signal` (aliased as `color`) is its roll-up emoji, computed with the same rules; `approvalGates` counts the pending human gates the CI status already excluded.

Use listing rows for discovery and ranking, not fingerprint comparisons. For a selected PR, use `pr_ledger fingerprint <PR-URL>` under **Fresh PR state**.

**`reasonIcon` names the cause; `signal` only names the severity.** Three different problems all roll up to 🔴, so a red row still needs a click to find out which — the reason icon answers that in one glyph. First match wins, in Work-owed ranking order (a blocked human outranks broken machinery outranks a stale branch), so a PR that is conflicting _and_ has changes requested reads 🗣️ while `status` still lists every component:

| Icon | Tag           | Means               | Fires when                                        |
| ---- | ------------- | ------------------- | ------------------------------------------------- |
| 🛑   | `[draft]`     | Draft / WIP         | `isDraft` or a WIP / DNM title — checked first    |
| 🗣️   | `[rejected]`  | Changes requested   | `reviewDecision == "CHANGES_REQUESTED"`           |
| ⚔️   | `[conflict]`  | Merge conflict      | `mergeable == "CONFLICTING"`                      |
| 💥   | `[ci-failed]` | CI failed           | A check finished with a failing conclusion        |
| 🔨   | —             | Build in progress   | Self-resolving checks still running               |
| ⏳   | —             | Awaiting review     | Not yet approved, nothing else pending            |
| 🔄   | `[behind]`    | Behind base         | `mergeStateStatus == "BEHIND"`, nothing else open |
| 💬   | —             | Ready, threads open | Green and approved, unresolved threads remain     |
| 🚀   | —             | Ready to merge      | Green, approved, no conflict, no open threads     |

**The icon and the reason tag come from one key.** `reasonKeyFor` selects one reason; both values derive from it. The JSON row always carries `reasonTag`, with `""` when none applies.

**Reason tags remain mutually exclusive.** `[rejected]`, `[conflict]`, and `[ci-failed]` identify the selected error reason in red. A PR with several blocking conditions gets only the highest-priority reason tag; `status` still lists all conditions. `[behind]`, `[draft]`, and `[placeholder]` use warning yellow.

**PR status tags report separate facts.** `[ci_failed]` marks failed CI; `[ci_wip]` marks running CI; `[ci_success]` marks passed CI. `[pr_approved]` marks an approved review, and `[pr_blocked]` marks requested changes. Error tags are red, success tags are green, and warning or informational tags are yellow. These tags can appear beside a reason tag, such as `[conflict] [pr_approved]`. A row can show multiple status tags.

**Four reason states carry no reason tag.** Awaiting review, building, ready, and ready-with-threads have no `reasonTag`. Independent status tags may still appear, such as `[pr_approved]` on a ready row.

**Two encoding rules pick the glyphs, and a replacement has to satisfy both.** Prefer no `U+FE0F` variation selector — a VS16 pair renders narrow in several terminals and knocks the scanned column out of alignment — and prefer the oldest emoji version that still says the right thing, since a recent codepoint is tofu on an older font. That is why build-in-progress is 🔨 `U+1F528` ("hammer", E0.6, no VS16) and not 🏗️ `U+1F3D7 U+FE0F` ("building construction", E0.7, VS16). Unicode has no traffic-cone emoji to prefer over either.

**A glyph also has to survive being read out of context**, which is what retired the two cutest ones. 👀 for awaiting-review read as "look at this" — an attention grab on the one row that wants nothing from you, since it is the _reviewer_ being waited on; ⏳ says "waiting on a person" and matches the ⏳ the status line already uses for a pending approval gate. 🐌 for behind-base editorialized ("slow", "neglected") about a branch that is merely out of date; 🔄 names the actual remedy, which is a sync. **Every state keeps an icon**, even the untagged ones — these are read as a column, so dropping one glyph starts that title a character earlier than the other eight and re-ragged the edge the column exists to remove.

**A running build also gets a trailing `…`, in magenta.** It is the one state on the list that resolves itself while you read the output — every other one waits on a person — so it earns a "still moving, come back" marker in punctuation every reader already knows. Magenta because red / yellow / green are all spoken for by the roll-up signal and blue is the URL line, so the marker would otherwise read as a severity it does not have. The suffix is render-only: `title` in JSON stays clean and `runningChecks` already carries the same fact, so nothing matching a PR by name ever sees it.

**`autoMerge` says whether GitHub will merge it without you.** True when `autoMergeRequest.enabledAt` is set; `autoMergeMethod` carries `SQUASH` / `MERGE` / `REBASE`. The CLI renders an armed PR as the yellow `[automerged]` status tag, never an icon. GitHub landing the PR itself is a property of the row, not a reason it is stuck. `status` carries an `AUTO-MERGE (<method>)` token either way.

**Every text marker survives losing color; only the tone is conditional.** Human-readable piped, redirected, and `NO_COLOR` output keeps tags and `…` without styling. URL-only `--links` output remains undecorated, as the next rule requires.

**Icons and tags go on the title line only — never on a URL line.** The human render places the reason icon, optional reason/status tags, optional head branch, and title on the first line. It prints the bare URL next. `--links` output stays unchanged because consumers read URL lines directly.

**The head branch prefixes the title, in cyan, separated by `:`.** It is the handle every local command takes (`worktree_create`, `git checkout`, `git log`), and the only field that says _where_ the work lives — a URL alone forces a click to find out. Cyan because every other slot is spoken for (red / yellow / green by the roll-up signal, blue by the URL line, magenta by the running marker) and because a branch is an address you retype, not a footnote — dim would hide the one field you copy out of the render. It goes **after** the tags and **before** the title so the reason column stays flush, and it is render-only: `headRefName` is already its own JSON field and `title` stays clean, so nothing matching a PR by name ever sees it. Omitted when `headRefName` is empty (the explicit-refs fallback path), never replaced by a placeholder.

**The fast path covers `all`, `pwd`, and `other` scopes, not explicit PR refs.** Plain `pr_list_my_open --json` serves **all** scope, `--cwd` serves **pwd** scope, and `pr_list_other_open --json --cwd` serves **other** scope. Fall through to the manual `gh search prs` steps whenever the command is absent, exits non-zero, or scope is explicit PR refs (it takes repos, not PR numbers).

1. **Fetch the open PR list — branch on scope:**

   a. **Scope = pwd** (default):
   - Discover git repo roots two levels deep (see Repo discovery) — each output line is already a repo root, no `dirname` step:

     ```bash
     for d in . */ */*/; do git -C "$d" rev-parse --show-toplevel; done 2>/dev/null | sort -u
     ```

   - For each root, resolve `<owner>/<repo>` (see Repo Identification — never from the folder name):

     ```bash
     git -C "<root>" remote get-url origin | sed -E 's#(git@|https://)github.com[:/]##; s#\.git$##'
     ```

     Skip roots with no `origin` or a non-GitHub remote.

   - De-duplicate the `<owner>/<repo>` list. If empty, print `No git repos found within 2 levels of $(pwd).` and stop.
   - Query in one call:
     `gh search prs --author=@me --state=open --limit 1000 --repo <o1>/<r1> --repo <o2>/<r2> ... --json number,title,repository,isDraft,url,createdAt,updatedAt,author`

   b. **Scope = other**:
   - Discover repository roots under cwd as in `pwd` scope.
   - Resolve the current user's GitHub handle once with `gh api user --jq .login`.
   - Search each repository for open PRs with `gh search prs --state=open --limit 1000 --repo <owner>/<repo> --json number,title,repository,isDraft,url,createdAt,updatedAt,author`.
   - Keep only rows whose `author.login` differs from the current user's handle. Apply the limit and truncation checks for each repository.

   c. **Scope = all**:
   `gh search prs --author=<resolved> --state=open --limit 1000 --json number,title,repository,isDraft,url,createdAt,updatedAt,author`

   d. **Scope = explicit refs**:
   - For each normalized PR URL, fetch metadata:
     `gh pr view <url> --json number,title,headRefName,baseRefName,isDraft,url,createdAt,updatedAt,author`
   - De-duplicate by URL. Order preserves the user's input order; classification + sort still happen below.

   **Two `gh` field traps, both verified against `gh` 2.88 — get these wrong and discovery aborts before anything else runs:**
   - **`gh search prs` and `gh pr view` do not take the same `--json` fields.** `gh search prs` accepts only: `assignees author authorAssociation body closedAt commentsCount createdAt id isDraft isLocked isPullRequest labels number repository state title updatedAt url`. It has **no** `headRefName` / `baseRefName` — asking for either exits 1 with `Unknown JSON field`. `gh pr view` is the mirror image: it _has_ `headRefName` / `baseRefName` but has **no** `repository` (it offers `headRepository` / `headRepositoryOwner` instead). So branch names come from a per-PR `gh pr view`, never from the search; the owning repo comes from the search's `repository.nameWithOwner`, never from `gh pr view`.
   - **`gh search prs` silently returns only 30 results by default.** No warning, no truncation notice — the tail simply is not there, and a fan-out then reports full coverage of a set it never saw. Always pass `--limit` explicitly. **`--limit` accepts 1–1000** (`--limit 1001` is rejected with `` `--limit` must be between 1 and 1000 ``), and 1000 is also where GitHub's search API itself stops, so it is both the flag ceiling and the real one. If the result count comes back exactly at the limit, say so and treat the set as **possibly truncated** rather than complete — then exhaust the scope by partitioning it (one search per repo, or by `created:<range>` windows) and unioning the results on PR URL. A scope that cannot be exhausted is reported as partial; it is never silently trimmed.
   - **Branch names are fetched only when something needs them.** Stack detection and worktree paths need `headRefName` / `baseRefName`, so a caller that does stack detection follows the search with one `gh pr view <url> --json headRefName,baseRefName` per PR. Plain `short` / `links` renders skip that call entirely.

2. **For each PR, fetch detailed status:**
   - CI/build status: `gh pr view <number> --repo <owner/repo> --json statusCheckRollup` → `CI PASSED` / `CI FAILED` (name the first failing check) / `BUILD IN PROGRESS` (count the still-running checks). **Count only self-resolving checks as "running"** — apply the shared PR workflow's CI classification. A human approval gate that an app reports as a check sits `IN_PROGRESS` by design until a person clicks, so it reads `AWAITING REVIEW`, never a running build: keep it out of the `(<n> running)` count, and when it is the only pending entry the PR is not `BUILD IN PROGRESS` at all.
   - Reviews: `gh pr view <number> --repo <owner/repo> --json reviews,reviewDecision` → `APPROVED` (with approval count) / `CHANGES REQUESTED` / `AWAITING REVIEW`
   - Review threads: **`reviewThreads` is not a `gh pr view --json` field** (`gh` 2.88 rejects it — it exists on the GraphQL `PullRequest` type only), so fetch it over GraphQL and reuse the one result for every thread-derived number:

     ```bash
     gh api graphql -f owner=<owner> -f repo=<repo> -F number=<number> -f query='
     query($owner:String!,$repo:String!,$number:Int!){
       repository(owner:$owner,name:$repo){
         pullRequest(number:$number){
           reviewThreads(first:100){ nodes{ isResolved comments(first:1){ nodes{ author{ login __typename } } } } }
         }
       }
     }'
     ```

     - Unresolved count (`💬 open`): nodes with `isResolved == false`.
     - **Human vs bot** — a thread is a bot thread when its first comment's `author.__typename == "Bot"`. Use the typename, not a `[bot]` login suffix: GitHub's own review bots post under plain-looking logins, so a suffix match misses them and reads a bot nit as a human blocker.

   - Mergeability / conflicts: `gh pr view <number> --repo <owner/repo> --json mergeable,mergeStateStatus`

## Classification — 5 groups

Classify each PR into exactly one group. Evaluate in this priority order (first match wins):

1. **NOT READY / WIP / DRAFT** — `isDraft` is true OR title contains `WIP`, `DO NOT MERGE`, or `DNM` (case-insensitive). Display titles normalize leading markers to one `WIP: ` prefix; tag drafts with `[draft]`.
2. **NEEDS ATTENTION** (🔴) — would otherwise be ready (not draft, no WIP / DO NOT MERGE / DNM marker in title) BUT one or more of:
   - `CI FAILED` (any required check failed).
   - `reviewDecision == "CHANGES_REQUESTED"` (reviewer left blocking comments).
   - `mergeable == "CONFLICTING"` (merge conflicts).
3. **NEED APPROVAL** (🟡) — the yellow catch-all: nothing red, but not all-clear. No merge conflicts and no failing check, but either `reviewDecision != "APPROVED"` (still awaiting review) or `BUILD IN PROGRESS` (checks still running, even if already approved).
4. **READY TO MERGE (with comments)** (🟢) — `CI PASSED`, `APPROVED`, no conflicts, but unresolved review threads > 0.
5. **READY TO MERGE** (🟢) — `CI PASSED`, `APPROVED`, no conflicts, zero unresolved review threads. Fully clear to merge.

The color in parentheses is the same roll-up the `long` and `table` formats render. Group 1 takes whichever color its own signals earn — a draft with failing CI is still 🔴.

Group 3 is deliberately the catch-all rather than a third specific rule: green requires CI passed **and** approved **and** no conflict, so anything that clears group 2 without clearing all three lands here. That closes the hole where an already-approved PR with a still-running build matched no group at all — it is 🟡 `NEED APPROVAL`, waiting on the build rather than on a human, and the `BUILD IN PROGRESS` line in the rendered status says which.

## Filter before sorting and clustering

Apply requested filters after status classification and before sorting, feature clustering, or rendering. `pending` removes group 5 (`READY TO MERGE`) and placeholder drafts. It keeps `READY TO MERGE (with comments)` because unresolved threads still need attention. `reviewable` also removes every draft or WIP PR because the review workflow skips them. If a filter removes every PR, `links` and `clusters` print nothing.

## Sort within each group

Apply in order; each tiebreaker applies only when the previous is equal:

a. Repo name (alphabetical).
b. Dependency order — if PR A must merge before PR B (e.g. B's branch is based on A's branch, or B's description references A's PR number), put A first.
c. `createdAt` ascending — oldest PR first, newest last.

For the standalone `list_prs` CLI, flattening preserves this oldest-first order for non-WIP rows, then places every WIP / DO NOT MERGE / DNM row last. WIP display titles use one `WIP: ` prefix; meaningful title text stays intact.

## Feature clustering

One feature routinely needs a PR in several repos — the API change, the client change, the docs change — and those PRs are one unit of work even though nothing in GitHub says so. Clustering recovers that grouping so the set reads side by side instead of scattered across five repo-sorted rows. It is computed for **every** scope and format, and rendered by `clusters` (and by `/sy-pr-list-pending`, which delegates here). `short`, `long`, `table`, and `links` keep their existing repo-then-date sort untouched.

**Cluster key — take the first signal that fires, strongest first.** Signals 1–3 are declarations by the author and are trusted alone; 4–5 are inference and need the whole normalized phrase to match, not one shared word.

1. **Branch group slug** — branch is `<username>/<group-slug>/<feature-name>` (three segments, see Branch naming). The middle segment is the key. This is the author saying "these belong together", so it wins outright.
2. **Plan artifact** — the PR body references the same `<repo>-<feature>.md` / `<repo>-<feature>.diff` artifact (see Plans & Wrap-Ups). Key is `<feature>` (the snake_case tail after the repo), with any `_v<N>` revision suffix dropped so every revision of one plan clusters together.
3. **Shared ticket or cross-reference** — both PRs name the same issue / ticket key (`ABC-1234`, `github.com/<owner>/<repo>/issues/<n>`), or one PR's body or title references the other's full PR path. Key is the ticket / issue reference.
4. **Matching feature branch name** — identical final branch segment across repos (`syle/retry-token-refresh` in three repos). Key is that segment.
5. **Matching normalized title** — strip the leading `[<repo>] ` prefix, lowercase, drop punctuation and stop words, then require the remaining significant terms to match. Key is the normalized phrase.

**Rules that keep clusters honest:**

- **Clustering is transitive.** If A clusters with B and B clusters with C, all three are one cluster, even when A and C share no signal directly.
- **Never cluster on a generic word.** `fix`, `update`, `bump`, `cleanup`, `docs`, `deps`, `dependabot`, a bare repo name, or a lone version number are not features. When only signal 5 fires and the shared phrase is one such word, the PRs stay separate.
- **A cluster of one is not a cluster.** Anything with no partner is a standalone PR and renders in the trailing `Standalone` block.
- **Label** = the cluster key, kebab-cased, ≤5 words — `oauth-migration`, `ABC-1234`, `retry-token-refresh`. Never invent a prettier name than the signal produced.
- **Say which signal fired** whenever the cluster came from inference (signals 4–5) and the repos differ, so a wrong guess is visible and correctable rather than silently authoritative.

**Cluster ordering** (the "prioritize" half of the job) — apply in order:

a. Readiness of the cluster's **most urgent** member — a cluster containing a NEEDS ATTENTION PR outranks one whose best member is NEED APPROVAL, using the same group priority as the display order below. One red PR blocks the whole feature, so the whole feature sorts red.
b. Cluster size descending — the widest fan-out first; that is the one where a missed repo costs the most.
c. Earliest member `createdAt` ascending.

Standalone PRs always come last, ordered by the normal group display order and within-group sort.

**Within a cluster:** dependency order first (a PR whose branch or body says it must land before a sibling goes above it — the same signal as within-group sort rule b), then group priority, then repo name, then `createdAt`.

## Output format

Print groups in this fixed display order. Skip empty groups (don't print the heading if `N == 0`). Each group heading is `## <Group Name> (N)`.

### Mixed-author disclosure

Before rendering, resolve your own handle once (`gh api user --jq .login`) and compare it against every PR's `author.login`.

- **All PRs are yours** → omit the author entirely. It's noise.
- **Any PR has a different author** → the list is mixed. Surface authors in every format. Lead with `Mixed authors: <handle> (N), <handle> (N), …` except for `clusters`, which carries each author on its PR line.

Where the author goes, per format:

| Format     | Placement                                                                                          |
| ---------- | -------------------------------------------------------------------------------------------------- |
| `short`    | Group heading only — `## NEEDS ATTENTION (2 — @me 1, @alice 1)`. **URL lines stay bare.**          |
| `long`     | In the description line, right after the repo: `#123 [owner/repo] @alice — <title> — <status>`     |
| `table`    | A dedicated `Author` column, inserted after `Repo`                                                 |
| `links`    | Nowhere — `links` is pure machine input and carries no author, heading, or summary line            |
| `clusters` | Cluster heading carries author counts; each PR line carries its author and title after the handle. |

**`short` URL lines are machine input — never decorate them.** Keep each URL line undecorated.

Display order:

1. **NEEDS ATTENTION** — fix these first.
2. **READY TO MERGE** — go merge these.
3. **READY TO MERGE (with comments)** — approved but resolve comments first.
4. **NEED APPROVAL** — waiting on reviewers.
5. **NOT READY / WIP / DRAFT** — still in progress.

### Format: `short` (default)

For each PR in each group, print one bullet containing its full URL:

```
## NEEDS ATTENTION (2)
- https://github.com/owner/repo-a/pull/123
- https://github.com/owner/repo-b/pull/456

## READY TO MERGE (1)
- https://github.com/owner/repo-c/pull/789
```

Mixed-author lists carry the breakdown in the heading; keep one URL per bullet:

```
Mixed authors: @me (1), @alice (1)

## NEEDS ATTENTION (2 — @me 1, @alice 1)
- https://github.com/owner/repo-a/pull/123
- https://github.com/owner/repo-b/pull/456
```

### Format: `long`

For each PR, print one bullet with the full URL first, followed by its description and status:

```
## NEEDS ATTENTION (2)
- https://github.com/owner/repo-a/pull/123 — #123 [owner/repo-a] Add user signup flow — 🔴 CI FAILED — unit-tests
- https://github.com/owner/repo-b/pull/456 — #456 [owner/repo-b] Refactor auth middleware — 🔴 CHANGES REQUESTED

## READY TO MERGE (1)
- https://github.com/owner/repo-c/pull/789 — #789 [owner/repo-c] Bump deps to latest — 🟢 CI PASSED · APPROVED
```

The short description line is: `#<number> [<owner/repo>] <title> — <color emoji> <status>`. On a mixed-author list, insert the author after the repo: `#<number> [<owner/repo>] @<author> — <title> — <color emoji> <status>`. Strip a leading `[<repo>] ` prefix from `<title>` when it matches the repo already printed on that line — the repo is its own field, so keeping it in the title prints it twice.

`<color emoji>` and `<status>` use the same vocabulary and roll-up rule as the readiness groups — 🔴 for CI failed / changes requested / merge conflict, 🟡 for build running or awaiting review, 🟢 only when CI passed **and** approved **and** no conflict. `<status>` is the component tokens that justify the color, `·`-separated on one line: `CI FAILED — <check>`, `CHANGES REQUESTED`, `MERGE CONFLICT`, `BUILD IN PROGRESS (<n> running)`, `AWAITING REVIEW`, `CI PASSED`, `APPROVED`. Print every token that applies, in that fixed order, so a red row says which of the three reds it is. For NOT READY / WIP / DRAFT, display the normalized `WIP: ` title and prepend `[draft]` when the PR is a draft.

### Format: `table`

The `table` format keyword keeps compatibility with existing requests, but renders one bullet per PR so multiple links never appear in table rows. Start each bullet with the full verified URL, then give the repository, title, CI status, approvals, comment count, and merge readiness as labeled fields.

On a mixed-author list, include the author field for every bullet so the entries stay comparable.

- **PR**: Put the full verified URL first and once. Use raw `https://github.com/<owner>/<repo>/pull/<number>` text only. Do not add a display label, branch name, or duplicate target. Never substitute a bare PR number.
- **CI Status**: `CI PASSED` / `CI FAILED — <check>` / `BUILD IN PROGRESS (<n> running)`.
- **Approvals**: `APPROVED (<n>)` / `CHANGES REQUESTED` / `AWAITING REVIEW`.
- **Comments**: count of unresolved review threads (`0` if none).
- **Ready to Merge?**: `🟢 yes` if group 5 (READY TO MERGE), `🟢 yes — <n> open comments` if group 4, otherwise `🔴 no — <blocker>` (CI failed / changes requested / merge conflict) or `🟡 no — <what it waits on>` (build running / awaiting review). Same three colors and the same roll-up rule: green needs CI passed **and** approved **and** no conflict; red wins over yellow.
- In the NOT READY / WIP / DRAFT group, display the normalized `WIP: ` title and prepend `[draft]` when the PR is a draft.

### Format: `links`

A bare bullet list of PR URLs — one `- <url>` per line. **Nothing else** — no group headings, no counts, no blank lines between groups, no `Mixed authors:` line, no titles, no status. The whole output is a clean link list you can paste into Slack, a PR body, or notes, and that another command can read line-by-line after stripping the `- ` prefix.

```
- https://github.com/owner/repo-a/pull/123
- https://github.com/owner/repo-b/pull/456
- https://github.com/owner/repo-c/pull/789
```

- Every line is exactly `- ` followed by the URL. No numbering, no nesting, no indentation, no trailing punctuation.
- Classification still runs — it only drives the **order**. Emit the groups in the same display order as every other format (NEEDS ATTENTION → READY TO MERGE → READY TO MERGE (with comments) → NEED APPROVAL → NOT READY / WIP / DRAFT), with the same within-group sort, then flatten to one bullet per line.
- Print the full `https://github.com/<owner>/<repo>/pull/<number>` form here — `links` output is meant to be consumed by other commands, and the scheme keeps every consumer happy.
- Zero PRs → print nothing at all (empty output). No "no PRs found" line: an empty list is the correct machine answer, and a prose line would be parsed as a link by whatever is reading.
- `links` is the strictest machine-input format in this file. The `- ` prefix is the only decoration — never add a handle, title, status, annotation, or code fence.

### Format: `clusters`

The cross-repo view. Same URLs as `links`, bucketed by **feature cluster** (see Feature clustering) so one feature that needed a PR in four repos reads as one block, and every line carries a running `pr<N>` handle you can point at in the next sentence ("babysit pr2 and pr3 first").

```
### oauth-migration (3) — acme/api, acme/web, acme/widget-store
- https://github.com/acme/api/pull/51 — pr1 — @alice — Issue refresh tokens — issue refresh tokens on the token endpoint — 🔴 CI FAILED — unit-tests
- https://github.com/acme/web/pull/7 — pr2 — @bob — Replace login form — swap the login form to the new flow — 🟡 AWAITING REVIEW
- https://github.com/acme/widget-store/pull/109 — pr3 — @carol — Remove old cookie reader — drop the old session cookie reader — 🟢 CI PASSED · APPROVED

### ABC-1234 (2) — acme/api, acme/web
- https://github.com/acme/api/pull/60 — pr4 — @alice — Add org fields to sync — add the org-fields column to the sync payload — 🟡 BUILD IN PROGRESS (2 running)
- https://github.com/acme/web/pull/18 — pr5 — @bob — Render org fields — render org fields on the profile card — 🟡 AWAITING REVIEW

### Standalone (2)
- https://github.com/acme/widget-store/pull/113 — pr6 — @dave — Retry token refresh — retry token refresh on 401 — 🔴 MERGE CONFLICT
- https://github.com/acme/api/pull/42 — pr7 — @erin — Remove legacy search — drop the legacy /v1 search endpoint — 🟢 CI PASSED · APPROVED
```

- **Cluster heading**: `### <label> (<n>) — <repo>, <repo>, …`, repos comma-separated in the order their PRs appear. The repo list is the whole point of the heading: it answers "which repos does this feature still need" without reading a single URL. Single-repo clusters (two PRs in the same repo) still print the repo once.
- **Standalone block**: everything with no partner, under a literal `### Standalone (<n>)` heading, always last, no repo list. Print it even when it holds every PR — an all-standalone list is a real answer, not an error.
- **PR line**: `- <full URL> — pr<N> — @<author> — <title> — <description> — <color emoji> <status>`. Keep this order for every clustered and standalone row. `<title>` is the actual PR title; `<description>` is the ≤8-word summary of its contribution. `<color emoji>` and `<status>` use the exact vocabulary and roll-up rule as `long` (`CI FAILED — <check>`, `CHANGES REQUESTED`, `MERGE CONFLICT`, `BUILD IN PROGRESS (<n> running)`, `AWAITING REVIEW`, `CI PASSED`, `APPROVED`, `·`-separated). Use the normalized `WIP: ` title and prepend `[draft]` when they apply.
- **The URL leads every PR line — always the first field after `- `.** Everything else is a trailing annotation, so a line stays clickable, greppable, and copy-pasteable no matter how many annotations get appended later. Never put the `pr<N>` handle, a status, or a description ahead of the URL.
- **Every line says what its PR does** — `<description>` is ≤8 words of plain English written from that PR's title and body, never the title pasted verbatim, never the branch name, never a restatement of the status. Without it a reader gets a bare number and a color and has to open every link to triage. Cannot tell from title and body what it does → say the narrowest true thing (`config change in the ingest job`), never invent a purpose.
- **Inside a cluster, `<description>` is what that PR contributes, not what the feature is** — the `###` heading already said the feature, so repeating it on all three lines burns the one field that could tell them apart. Write the differentiator: `issue refresh tokens on the token endpoint`, not `oauth migration`.
- **Numbering is global, continuous, and display-ordered** — `pr1` through `pr<N>` across the whole render, never restarting per cluster. The handle is stable only within one render; it is a pointer for the next message, not an identifier to store.
- **Consumers read the `https://` token from each line.** That token is always the full `https://github.com/<owner>/<repo>/pull/<number>` form and always the second whitespace-separated field, immediately after the `- `. Heading lines carry no `https://` token, so a URL-extracting parser skips them for free.
- **Ordering is Feature clustering's, not this section's** — cluster rank by most-urgent member, then size, then age; within a cluster, dependency order first. Do not re-sort here.
- When a cluster came from inference (Feature clustering signals 4–5), append ` — grouped by <signal>` to its heading, e.g. `### retry-token-refresh (2) — acme/api, acme/web — grouped by matching branch name`. A guess says it's a guess.
- Zero PRs → print nothing at all, same as `links`.

## Edge cases

- **Scope = all**, author has zero open PRs → print `No open PRs found for <author>.` and stop.
- **Scope = pwd**, zero git repos under cwd → print `No git repos found within 2 levels of $(pwd).` and stop. If repos resolved but zero matching PRs → print `No open PRs found for @me in <N> repos under $(pwd).` and stop.
- **Format = `links` or `clusters`, any zero-result case** → print nothing and stop. The "no PRs found" / "no git repos found" prose above is suppressed in both, because a consumer reading the output line-by-line would treat that sentence as a link.
- **Format = `clusters`, nothing clusters** → every PR is standalone; print only the `### Standalone (<n>)` block, numbering unchanged. Never fabricate a cluster to avoid an all-standalone render, and never drop the heading.
- **Format = `clusters`, a PR matches two cluster keys** → clustering is transitive, so the two clusters are one; label it with the strongest signal that fired (lowest signal number) and say so in the heading when that signal was inference.
- **Scope = explicit refs**, a bare `#<n>` / digits token and cwd is not a git repo → error out, name the unresolvable token, ask the user to use a fully-qualified ref. Unparseable token (not a URL, shorthand, `#<n>`, or digits) → error out, name the bad token, do NOT silently skip.
- PWD keyword + explicit refs in the same call → error (no mixing).
- If a single PR's status fetch fails, include it under NEEDS ATTENTION with the reason `status fetch failed` rather than dropping it silently.
- If `reviewDecision` is `null` (no reviews requested yet), treat as `NEED APPROVAL` (not READY).
- **Scope = explicit refs** is author-agnostic, so it's the scope most likely to come back mixed — always run the mixed-author check on it. PWD scope forces `--author=@me` and can never be mixed; `all` scope with an explicit author token is single-author but that author may not be you, in which case say whose PRs these are rather than repeating one handle on every row.

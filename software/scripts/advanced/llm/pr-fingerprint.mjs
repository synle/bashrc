/** Read-only GitHub evidence collection for the PR ledger CLI. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

/** GitHub page size and command resource bounds. */
const PAGE_SIZE = 100;
const MAX_ROWS = 10000;
const MAX_READS = 256;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_READ_MS = 15000;
const COLLECTION_MS = 120000;
const MAX_ANCESTORS = 10;
const MAX_PR_FILES = 3000;
const SCHEMA_VERSION = 1;
const SHA = /^[a-f0-9]{40}$/i;
const REPO = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
const PAGE = "pageInfo { hasNextPage endCursor }";
const VIEW_FIELDS =
  "number,url,author,title,body,state,isDraft,headRefName,headRefOid,baseRefName,baseRefOid,mergeable,mergeStateStatus,reviewDecision,autoMergeRequest,changedFiles";

/** Runs one bounded, read-only gh command. @param {string[]} args CLI arguments. @param {number} timeout Milliseconds. @returns {object} Parsed JSON. @throws {Error} On CLI or JSON errors. */
function readGitHub(args, timeout) {
  const output = execFileSync("gh", args, {
    encoding: "utf8",
    timeout,
    maxBuffer: MAX_BYTES,
    killSignal: "SIGKILL",
    env: { ...process.env, GH_HOST: "github.com", GH_PROMPT_DISABLED: "1", GH_DEBUG: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    return JSON.parse(output);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Error("GitHub CLI returned invalid JSON", { cause: error });
  }
}

/** Returns true for an object with every requested key. @param {object} row Evidence row. @param {string[]} keys Required keys. @returns {boolean} Shape matches. */
function hasKeys(row, keys) {
  return row !== null && typeof row === "object" && !Array.isArray(row) && keys.every((key) => Object.hasOwn(row, key));
}

/** Rejects an unexpected or incomplete response. @param {boolean} valid Validation result. @throws {Error} If false. */
function requireEvidence(valid) {
  if (!valid) throw new Error("Unexpected or incomplete GitHub response");
}

/** Picks evidence fields without accepting omitted data. @param {object} row Evidence row. @param {string} keys Space-separated field names. @returns {object} Selected fields. */
function pick(row, keys) {
  const fields = keys.split(" ");
  requireEvidence(hasKeys(row, fields));
  return Object.fromEntries(fields.map((key) => [key, row[key]]));
}

/** Canonicalizes object keys but preserves array order. @param {*} value JSON value. @returns {string} Stable serialization. */
function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Sorts an unordered evidence collection by its canonical contents. @param {object[]} rows Evidence rows. @returns {object[]} Sorted rows. */
function sortRows(rows) {
  return rows
    .map((row) => [stableJson(row), row])
    .sort(([a], [b]) => (a < b ? -1 : Number(a > b)))
    .map(([, row]) => row);
}

/** Requires complete, distinct identities across pages. @param {object[]} rows API records. @returns {object[]} Validated records. */
function distinctRows(rows) {
  requireEvidence(
    rows.length <= MAX_ROWS &&
      rows.every(
        (row) =>
          hasKeys(row, ["id"]) && ((typeof row.id === "string" && row.id.length > 0) || (Number.isSafeInteger(row.id) && row.id > 0)),
      ),
  );
  requireEvidence(new Set(rows.map(({ id }) => id)).size === rows.length);
  return rows;
}

/** Creates bounded readers scoped to one collection attempt. @param {Function} read GitHub transport. @returns {object} REST, GraphQL and PR readers. */
function makeReaders(read) {
  const deadline = Date.now() + COLLECTION_MS;
  let reads = 0;
  let bytes = 0;
  /** Runs a read without exceeding the collection budget. @param {string[]} args CLI arguments. @returns {object} JSON response. */
  function call(args) {
    const left = deadline - Date.now();
    requireEvidence(left > 0 && ++reads <= MAX_READS);
    const result = read(args, Math.min(left, MAX_READ_MS));
    bytes += Buffer.byteLength(JSON.stringify(result));
    requireEvidence(bytes <= MAX_BYTES);
    return result;
  }
  return {
    call,
    /** Reads one REST resource. @param {string} endpoint GitHub API path. @returns {object} JSON response. */
    get: (endpoint) => call(["api", "--hostname", "github.com", endpoint]),
    /** Reads all REST pages and checks totals when provided. @param {string} endpoint API path. @param {string} [key] Object envelope collection key. @returns {object[]} All rows. */
    pages(endpoint, key) {
      const separator = endpoint.includes("?") ? "&" : "?";
      const result = call(["api", "--hostname", "github.com", "--paginate", "--slurp", `${endpoint}${separator}per_page=${PAGE_SIZE}`]);
      requireEvidence(Array.isArray(result) && result.length > 0);
      if (!key) {
        requireEvidence(result.every(Array.isArray));
        const rows = result.flat();
        requireEvidence(rows.length <= MAX_ROWS);
        return rows;
      }
      requireEvidence(result.every((page) => Array.isArray(page?.[key])));
      const rows = result.flatMap((page) => page[key]);
      requireEvidence(rows.length <= MAX_ROWS && result.every((page) => page.total_count === rows.length));
      return rows;
    },
    /** Reads a GraphQL connection and checks pagination. @param {string} query Read-only query. @param {string[]} args Typed variables. @param {Function} select Connection selector. @returns {object[]} All connection nodes. */
    graph(query, args, select) {
      const pages = call(["api", "graphql", "--hostname", "github.com", "--paginate", "--slurp", "-f", `query=${query}`, ...args]);
      requireEvidence(Array.isArray(pages) && pages.length > 0 && pages.every((page) => !page?.errors?.length));
      const connections = pages.map(({ data }) => select(data));
      requireEvidence(
        connections.every((page, index) => Array.isArray(page?.nodes) && page.pageInfo?.hasNextPage === index < pages.length - 1),
      );
      const rows = distinctRows(connections.flatMap(({ nodes }) => nodes));
      requireEvidence(connections.every((page) => page.totalCount === rows.length));
      return rows;
    },
  };
}

/** Collects current PR facts used to fence revision changes. @param {object} api Readers. @param {object} pr Validated target. @returns {object} PR metadata. */
function readMetadata(api, pr) {
  const raw = api.call(["pr", "view", String(pr.number), "--repo", `github.com/${pr.repo}`, "--json", VIEW_FIELDS]);
  const data = pick(raw, VIEW_FIELDS.replaceAll(",", " "));
  requireEvidence(data.number === pr.number && data.url?.toLowerCase() === pr.url.toLowerCase());
  requireEvidence(SHA.test(data.headRefOid) && SHA.test(data.baseRefOid));
  requireEvidence(typeof data.title === "string" && typeof data.body === "string" && typeof data.isDraft === "boolean");
  requireEvidence(typeof data.baseRefName === "string" && data.baseRefName.length > 0 && ![".", ".."].includes(data.baseRefName));
  requireEvidence(["OPEN", "CLOSED", "MERGED"].includes(data.state));
  requireEvidence(Number.isInteger(data.changedFiles) && data.changedFiles >= 0 && data.changedFiles <= MAX_PR_FILES);
  return data;
}

/** Creates the common GraphQL PR connection query. @param {string} fields Connection selection. @returns {string} Read-only query. */
function prQuery(fields) {
  return `query($owner:String!,$repo:String!,$n:Int!,$endCursor:String){repository(owner:$owner,name:$repo){pullRequest(number:$n){${fields}}}}`;
}

/** Collects full review history and authoritative latest opinionated review IDs. @param {object} api Readers. @param {string} endpoint Pull path. @param {string[]} vars Query variables. @returns {object} Review and routing evidence. */
function readReviews(api, endpoint, vars) {
  const reviews = distinctRows(api.pages(`${endpoint}/reviews`)).map((item) =>
    pick(item, "id node_id user state commit_id submitted_at body html_url"),
  );
  const latest = api.graph(
    prQuery(`latestOpinionatedReviews(first:100,after:$endCursor){totalCount ${PAGE} nodes{id state}}`),
    vars,
    (data) => data?.repository?.pullRequest?.latestOpinionatedReviews,
  );
  const reviewsById = new Map(reviews.map((review) => [review.node_id, review]));
  requireEvidence(reviewsById.size === reviews.length && latest.every(({ id, state }) => reviewsById.get(id)?.state === state));
  const requests = api.get(`${endpoint}/requested_reviewers`);
  requireEvidence(Array.isArray(requests?.users) && Array.isArray(requests?.teams));
  // The endpoint has no documented pagination contract; refuse a full default-sized or larger response.
  requireEvidence(requests.users.length < 30 && requests.teams.length < 30);
  const requested = [
    ...requests.users.map((row) => ({ kind: "user", ...pick(row, "id login") })),
    ...requests.teams.map((row) => ({ kind: "team", ...pick(row, "id slug") })),
  ];
  return {
    history: sortRows(reviews.map(({ user, ...row }) => ({ ...row, reviewer: user?.login ?? null }))),
    opinionated: sortRows(latest.map((row) => pick(row, "id state"))),
    requested: sortRows(requested),
  };
}

/** Collects comment content and reaction actors. @param {object} api Readers. @param {string} endpoint Comment collection path. @param {string} reactionPath Reaction parent path. @param {string} fields Projected API fields. @returns {object[]} Normalized comments. */
function readComments(api, endpoint, reactionPath, fields) {
  return sortRows(
    distinctRows(api.pages(endpoint)).map((item) => {
      const { user, reactions, ...row } = pick(item, `id node_id user body updated_at html_url reactions${fields}`);
      requireEvidence(Number.isSafeInteger(row.id) && typeof row.node_id === "string" && typeof row.body === "string");
      requireEvidence(Number.isSafeInteger(reactions?.total_count) && reactions.total_count >= 0);
      const actors = reactions.total_count ? distinctRows(api.pages(`${reactionPath}/${row.id}/reactions`)) : [];
      requireEvidence(
        actors.length === reactions.total_count &&
          actors.every((entry) => typeof entry.user?.login === "string" && typeof entry.content === "string"),
      );
      return {
        ...row,
        author: user?.login ?? null,
        reactions: sortRows(actors.map((entry) => ({ actor: entry.user.login, content: entry.content }))),
      };
    }),
  );
}

/** Collects thread state and complete membership, including nested pagination. @param {object} api Readers. @param {string[]} vars Query variables. @param {object[]} inline Inline REST comments. @returns {object[]} Thread evidence. */
function readThreads(api, vars, inline) {
  const threads = api.graph(
    prQuery(
      `reviewThreads(first:100,after:$endCursor){totalCount ${PAGE} nodes{id isResolved isOutdated path line comments(first:100){totalCount ${PAGE} nodes{id}}}}`,
    ),
    vars,
    (data) => data?.repository?.pullRequest?.reviewThreads,
  );
  const memberQuery = `query($id:ID!,$endCursor:String){node(id:$id){... on PullRequestReviewThread{comments(first:100,after:$endCursor){totalCount ${PAGE} nodes{id}}}}}`;
  const members = new Set();
  const result = threads.map((thread) => {
    const { comments, ...fields } = pick(thread, "id isResolved isOutdated path line comments");
    requireEvidence(typeof comments?.pageInfo?.hasNextPage === "boolean" && Array.isArray(comments.nodes));
    const rows = comments.pageInfo.hasNextPage
      ? api.graph(memberQuery, ["-f", `id=${thread.id}`], (data) => data?.node?.comments)
      : distinctRows(comments.nodes);
    requireEvidence(rows.length === comments.totalCount);
    for (const { id } of rows) {
      requireEvidence(!members.has(id));
      members.add(id);
    }
    return { ...fields, commentIds: rows.map(({ id }) => id).sort() };
  });
  requireEvidence(members.size === inline.length && inline.every(({ node_id }) => members.has(node_id)));
  return sortRows(result);
}

/** Collects expected checks from rulesets and classic branch protection. @param {object} api Readers. @param {string} repo Repository API path. @param {string} base Base branch. @returns {object} Required contexts and effective rules. */
function readRequirements(api, repo, base) {
  const branchName = encodeURIComponent(base);
  const rules = api.pages(`${repo}/rules/branches/${branchName}`);
  const branch = api.get(`${repo}/branches/${branchName}`);
  requireEvidence(typeof branch?.protected === "boolean" && rules.every((rule) => typeof rule.type === "string"));
  const protection = branch.protection;
  if (branch.protected) requireEvidence(typeof protection?.enabled === "boolean");
  // Protected branches may use a ruleset, classic protection, or both.
  if (branch.protected && !protection.enabled) requireEvidence(rules.length > 0);
  const classic = protection?.enabled ? protection.required_status_checks : undefined;
  if (protection?.enabled) requireEvidence(hasKeys(protection, ["required_status_checks"]));
  requireEvidence(!rules.some(({ type }) => type === "workflows" || type === "required_workflows"));
  const expected = [];
  for (const rule of rules.filter(({ type }) => type === "required_status_checks")) {
    requireEvidence(Array.isArray(rule.parameters?.required_status_checks));
    expected.push(
      ...rule.parameters.required_status_checks.map((item) => ({
        context: item.context,
        appId: item.integration_id > 0 ? item.integration_id : null,
      })),
    );
  }
  if (classic != null) {
    requireEvidence(Array.isArray(classic.contexts) && Array.isArray(classic.checks));
    expected.push(...classic.checks.map((item) => ({ context: item.context, appId: item.app_id > 0 ? item.app_id : null })));
    expected.push(
      ...classic.contexts
        .filter((name) => !classic.checks.some((item) => item.context === name))
        .map((context) => ({ context, appId: null })),
    );
  }
  requireEvidence(expected.every(({ context, appId }) => typeof context === "string" && (appId === null || Number.isSafeInteger(appId))));
  return {
    expected: sortRows([...new Map(expected.map((item) => [stableJson(item), item])).values()]),
    rules: sortRows(rules.map(({ type, parameters }) => ({ type, parameters: parameters ?? null }))),
    classic: classic ? { strict: classic.strict ?? null } : null,
  };
}

/** Collects checks, latest statuses, Actions attempts and required-context matches. @param {object} api Readers. @param {string} repo Repository API path. @param {object} meta Verified PR metadata. @param {object} requirements Expected contexts. @returns {object} Check evidence. */
function readChecks(api, repo, meta, requirements) {
  const head = meta.headRefOid;
  const runs = distinctRows(api.pages(`${repo}/actions/runs?head_sha=${head}`, "workflow_runs"));
  const attempts = sortRows(
    runs.map((run) => {
      const record = pick(run, "id head_sha name run_attempt status conclusion html_url");
      requireEvidence(
        Number.isSafeInteger(record.id) && record.head_sha === head && Number.isSafeInteger(record.run_attempt) && record.run_attempt > 0,
      );
      const jobs = distinctRows(api.pages(`${repo}/actions/runs/${record.id}/attempts/${record.run_attempt}/jobs`, "jobs"));
      return { ...record, jobs: sortRows(jobs.map((job) => pick(job, "id name status conclusion check_run_url"))) };
    }),
  );
  const checks = distinctRows(api.pages(`${repo}/commits/${head}/check-runs?filter=latest`, "check_runs")).map((run) => {
    const { app, ...record } = pick(run, "id head_sha name app status conclusion details_url");
    requireEvidence(record.head_sha === head);
    const appId = app === null ? null : pick(app, "id").id;
    return {
      ...record,
      appId,
      required: requirements.expected.some((entry) => entry.context === record.name && (entry.appId === null || entry.appId === appId)),
    };
  });
  const statuses = new Map();
  // GitHub returns commit statuses newest first; only the latest per context is effective.
  for (const status of distinctRows(api.pages(`${repo}/commits/${head}/statuses`))) {
    const { creator, ...record } = pick(status, "id context state target_url creator");
    if (!statuses.has(record.context))
      statuses.set(record.context, {
        ...record,
        creator: creator?.login ?? null,
        required: requirements.expected.some(({ context, appId }) => context === record.context && appId === null),
      });
  }
  const legacy = sortRows([...statuses.values()]);
  const required = requirements.expected.map(({ context, appId }) => {
    const checkIds = checks
      .filter((check) => check.name === context && (appId === null || appId === check.appId))
      .map(({ id }) => id)
      .sort();
    const status = legacy.find((row) => row.context === context);
    const statusId = appId === null ? (status?.id ?? null) : null;
    return {
      context,
      appId,
      checkIds,
      statusId,
      missingOnHead: checkIds.length === 0 && statusId === null,
      sourceUnverified: appId !== null && status !== undefined,
    };
  });
  return { checks: sortRows(checks), statuses: legacy, attempts, required, rules: requirements.rules, classic: requirements.classic };
}

/** Captures the live base chain without checking out or mutating a branch. @param {object} api Readers. @param {object} pr Target identity. @param {string} branch Base ref. @param {string} defaultBranch Repository default ref. @returns {object} Verified floor and ancestor evidence. */
function readAncestry(api, pr, branch, defaultBranch) {
  const endpoint = `repos/${pr.repo}`;
  const ancestors = [];
  const seen = new Set();
  while (branch !== defaultBranch) {
    requireEvidence(!seen.has(branch) && ancestors.length < MAX_ANCESTORS);
    seen.add(branch);
    const items = api
      .pages(`${endpoint}/pulls?state=open&head=${encodeURIComponent(`${pr.repo.split("/")[0]}:${branch}`)}`)
      .filter((item) => item.head?.ref === branch && item.head?.repo?.full_name?.toLowerCase() === pr.repo.toLowerCase());
    if (!items.length) break;
    requireEvidence(items.length === 1 && SHA.test(items[0].head.sha) && typeof items[0].base?.ref === "string");
    const [item] = items;
    ancestors.push({ number: item.number, url: item.html_url, branch, headSha: item.head.sha });
    branch = item.base.ref;
  }
  const floor = api.get(`${endpoint}/branches/${encodeURIComponent(branch)}`);
  requireEvidence(SHA.test(floor?.commit?.sha));
  return { floor: { branch, sha: floor.commit.sha }, ancestors };
}

/** Recognizes migration-file candidates conservatively. @param {string} filename Changed or default-branch path. @returns {boolean} Candidate match. */
function migrationFile(filename) {
  return (
    /(?:^|\/)(?:alembic|migrations?|schema|db\/migrate|liquibase)\/.*\.(?:py|sql|rb|js|ts|xml|ya?ml|json|prisma)$/i.test(filename) ||
    /(?:^|\/)(?:V[^/]+__[^/]+\.sql|[^/]*changelog[^/]*\.(?:xml|ya?ml|json|sql))$/i.test(filename)
  );
}

/** Reads a pinned literal Alembic revision without executing migration code. @param {object} api Readers. @param {string} endpoint Repository API path. @param {string} folder File path. @param {string} sha Pinned commit. @returns {object} Revision and parents. */
function readRevision(api, endpoint, folder, sha) {
  const segments = folder.split("/");
  requireEvidence(segments.every((part) => part !== "" && part !== "." && part !== ".."));
  const file = api.get(`${endpoint}/contents/${segments.map(encodeURIComponent).join("/")}?ref=${sha}`);
  requireEvidence(file?.type === "file" && file.encoding === "base64" && typeof file.content === "string");
  const source = Buffer.from(file.content, "base64").toString("utf8");
  const revision = /^revision(?:\s*:[^=\n]+)?\s*=\s*(['"])([\w-]+)\1[ \t]*(?:#.*)?$/m.exec(source);
  const assignment =
    /^down_revision(?:\s*:[^=\n]+)?\s*=\s*(None|'[\w-]+'|"[\w-]+"|\(\s*(?:'[^'\s]+'|"[^"\s]+")(?:\s*,\s*(?:'[^'\s]+'|"[^"\s]+"))*\s*,?\s*\))[ \t]*(?:#.*)?$/m.exec(
      source,
    );
  requireEvidence(revision !== null && assignment !== null);
  const parents = [...assignment[1].matchAll(/(['"])([\w-]+)\1/g)].map((match) => match[2]).sort();
  requireEvidence(assignment[1] === "None" || parents.length > 0);
  return { filename: folder, revision: revision[2], parents };
}

/** Collects migration evidence only when the verified diff touches migration candidates. @param {object} api Readers. @param {object} pr Target. @param {object} meta PR metadata. @param {string} defaultBranch Live default branch. @returns {object} Pinned migration evidence. */
function readMigrations(api, pr, meta, defaultBranch) {
  const endpoint = `repos/${pr.repo}`;
  const files = api.pages(`${endpoint}/pulls/${pr.number}/files`);
  requireEvidence(
    files.length === meta.changedFiles && files.every((file) => typeof file.filename === "string" && typeof file.status === "string"),
  );
  const migrations = files.filter(
    ({ filename, previous_filename }) => migrationFile(filename) || (previous_filename && migrationFile(previous_filename)),
  );
  if (!migrations.length) return { applicable: false };
  const isAlembic = (name) => /(?:^|\/)versions\/[^/]+\.py$/.test(name) && migrationFile(name);
  requireEvidence(migrations.every(({ filename, status }) => isAlembic(filename) && status !== "removed"));
  const branch = api.get(`${endpoint}/branches/${encodeURIComponent(defaultBranch)}`);
  const sha = branch?.commit?.sha;
  requireEvidence(SHA.test(sha) && SHA.test(branch?.commit?.commit?.tree?.sha));
  const tree = api.get(`${endpoint}/git/trees/${branch.commit.commit.tree.sha}?recursive=1`);
  requireEvidence(tree?.truncated === false && Array.isArray(tree.tree));
  const folders = [...new Set(migrations.map(({ filename }) => filename.slice(0, filename.lastIndexOf("/"))))].sort();
  const heads = folders.map((folder) => {
    const paths = tree.tree.filter(
      ({ path, type }) => type === "blob" && path.startsWith(`${folder}/`) && isAlembic(path) && !path.endsWith("/__init__.py"),
    );
    const graph = paths.map(({ path }) => readRevision(api, endpoint, path, sha));
    const revisions = new Set(graph.map(({ revision }) => revision));
    const parents = new Set(graph.flatMap((item) => item.parents));
    requireEvidence(revisions.size === graph.length && [...parents].every((parent) => revisions.has(parent)));
    const currentHeads = [...revisions].filter((revision) => !parents.has(revision)).sort();
    requireEvidence(graph.length === 0 || currentHeads.length > 0);
    return { folder, heads: currentHeads };
  });
  const competing = distinctRows(api.pages(`${endpoint}/pulls?state=open`))
    .filter(({ number }) => number !== pr.number)
    .flatMap((item) => {
      requireEvidence(Number.isSafeInteger(item.number) && item.number > 0 && SHA.test(item.head?.sha));
      const candidates = api.pages(`${endpoint}/pulls/${item.number}/files`);
      requireEvidence(
        candidates.length < MAX_PR_FILES &&
          candidates.every((file) => typeof file.filename === "string" && typeof file.status === "string"),
      );
      const current = api.get(`${endpoint}/pulls/${item.number}`);
      requireEvidence(
        current?.state === "open" &&
          current.head?.sha === item.head.sha &&
          current.base?.sha === item.base?.sha &&
          current.changed_files === candidates.length,
      );
      const added = candidates.filter(({ filename, status }) => status === "added" && migrationFile(filename));
      if (!added.length) return [];
      requireEvidence(
        added.every(({ filename }) => isAlembic(filename)) && SHA.test(item.head?.sha) && REPO.test(item.head?.repo?.full_name),
      );
      return [
        {
          number: item.number,
          url: item.html_url,
          headSha: item.head.sha,
          revisions: sortRows(added.map(({ filename }) => readRevision(api, `repos/${item.head.repo.full_name}`, filename, item.head.sha))),
        },
      ];
    });
  const detail = api.get(`${endpoint}/pulls/${pr.number}`);
  requireEvidence(detail.head?.sha === meta.headRefOid && REPO.test(detail.head?.repo?.full_name));
  return {
    applicable: true,
    defaultBranch,
    heads,
    competing: sortRows(competing),
    revisions: sortRows(
      migrations.map(({ filename }) => readRevision(api, `repos/${detail.head.repo.full_name}`, filename, meta.headRefOid)),
    ),
  };
}

/** Collects comparable, categorized GitHub evidence without opening SQLite. @param {{url:string,repo:string,number:number}} pr Validated GitHub PR. @param {Function} [read] Bounded GitHub reader. @returns {object} Evidence, digests and completeness status. */
export function collectPrFingerprint(pr, read = readGitHub) {
  const api = makeReaders(read);
  const result = { fingerprintVersion: SCHEMA_VERSION, pr, comparisonIncomplete: false, issues: [], categories: {} };
  const [owner, name] = pr.repo.split("/");
  const vars = ["-f", `owner=${owner}`, "-f", `repo=${name}`, "-F", `n=${pr.number}`];
  const repo = `repos/${pr.repo}`;
  const endpoint = `${repo}/pulls/${pr.number}`;
  /** Returns evidence or records a safe, category-specific gap. @param {string} category Evidence group. @param {Function} action Collector. @returns {*|undefined} Verified evidence. */
  function attempt(category, action) {
    try {
      return action();
    } catch (error) {
      const code =
        error?.code === "ENOENT"
          ? "github_cli_missing"
          : error?.code === "ETIMEDOUT"
            ? "github_read_timeout"
            : error?.status != null
              ? "github_read_failed"
              : "incomplete_evidence";
      result.issues.push({ category, code });
      result.comparisonIncomplete = true;
      return undefined;
    }
  }
  /** Records evidence and a deterministic digest. @param {string} category Evidence group. @param {*} evidence Verified evidence. */
  function record(category, evidence) {
    if (evidence !== undefined)
      result.categories[category] = { digest: createHash("sha256").update(stableJson(evidence)).digest("hex"), evidence };
  }
  const meta = attempt("metadata", () => readMetadata(api, pr));
  if (!meta) return result;
  const { headRefName, headRefOid, baseRefName, baseRefOid, mergeable, mergeStateStatus, reviewDecision, ...metadata } = meta;
  record("metadata", metadata);
  record("revisions", { headRefName, headRefOid, baseRepo: pr.repo.toLowerCase(), baseRefName, baseRefOid });
  record("merge", { mergeable, mergeStateStatus });
  const reviews = attempt("reviews", () => readReviews(api, endpoint, vars));
  if (reviews) record("reviews", { reviewDecision, ...reviews });
  record(
    "threads",
    attempt("threads", () => {
      const top = readComments(api, `${repo}/issues/${pr.number}/comments`, `${repo}/issues/comments`, "");
      const inline = readComments(api, `${endpoint}/comments`, `${repo}/pulls/comments`, " commit_id path line");
      return { top, inline, threads: readThreads(api, vars, inline) };
    }),
  );
  const requirements = attempt("requirements", () => readRequirements(api, repo, baseRefName));
  const ci = requirements && attempt("ci", () => readChecks(api, repo, meta, requirements));
  if (ci) {
    record("ci", ci);
    if (ci.required.some((entry) => entry.sourceUnverified)) {
      result.issues.push({ category: "ci", code: "required_check_source_unverified" });
      result.comparisonIncomplete = true;
    }
  }
  if (ci && requirements && reviews) {
    record("blockers", {
      mergeConflict: mergeable === "CONFLICTING",
      mergeStateStatus,
      reviewDecision,
      changesRequested: reviews.opinionated
        .filter(({ state }) => state === "CHANGES_REQUESTED")
        .map(({ id }) =>
          pick(
            reviews.history.find(({ node_id }) => node_id === id),
            "id reviewer commit_id html_url",
          ),
        ),
      requestedReviewers: reviews.requested,
      requiredChecks: ci.required,
    });
  }
  const defaultBranch = attempt("defaultBranch", () => {
    const info = api.get(repo);
    requireEvidence(typeof info?.default_branch === "string" && info.default_branch.length > 0);
    return info.default_branch;
  });
  if (defaultBranch) {
    record(
      "ancestry",
      attempt("ancestry", () => readAncestry(api, pr, baseRefName, defaultBranch)),
    );
    record(
      "migrations",
      attempt("migrations", () => readMigrations(api, pr, meta, defaultBranch)),
    );
  }
  const final = attempt("consistency", () => readMetadata(api, pr));
  if (!final || stableJson(meta) !== stableJson(final)) {
    if (final) result.issues.push({ category: "consistency", code: "pr_changed_during_collection" });
    result.comparisonIncomplete = true;
    result.categories = {};
  }
  return result;
}

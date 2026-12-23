/**
 * Installs generated PR commands and standalone Git command-line helpers.
 *
 * Generated PR bundles come from `.build/` or the repository's raw-file helper.
 * Sibling compatibility modules remain source payloads.
 */

/** @type {Array<{source: string, command: string, mode?: number, marker?: string}>} Git commands and sibling support modules to install. */
const GIT_FUNCTION_PAYLOADS = [
  { source: `software/scripts/git.worktree_info.cjs`, command: `git.worktree_info.cjs`, mode: 0o644 },
  { source: `software/scripts/git.codegraph_refresh.cjs`, command: `codegraph_refresh` },
  { source: `software/scripts/git.checkout.cjs`, command: `git_checkout` },
  { source: `software/scripts/advanced/llm/pr-ledger.mjs`, command: `pr-ledger.mjs`, mode: 0o644 },
  { source: `software/scripts/advanced/llm/pr-fingerprint.mjs`, command: `pr-fingerprint.mjs`, mode: 0o644 },
  { source: `software/scripts/advanced/llm/opencode/pr-ledger-sidebar/status.cjs`, command: `pr-ledger-status.cjs`, mode: 0o644 },
  { source: `software/scripts/advanced/llm/opencode/pr-ledger-sidebar/status.common.cjs`, command: `status.common.cjs`, mode: 0o644 },
  { source: `.build/pr-ledger.js`, command: `pr_ledger`, marker: `AUTO-GENERATED - DO NOT EDIT` },
  { source: `.build/pr-list.js`, command: `list_prs`, marker: `AUTO-GENERATED - DO NOT EDIT` },
  { source: `software/scripts/git.worktree_clean.cjs`, command: `worktree_clean` },
  { source: `software/scripts/git.worktree_list.cjs`, command: `worktree_list` },
  { source: `software/scripts/git.pr_merge.cjs`, command: `pr_merge` },
  { source: `software/scripts/git.worktree_create.cjs`, command: `worktree_create` },
];

/**
 * Resolve an installed payload path.
 * @param {string} command Registered destination filename.
 * @returns {string} Absolute payload path.
 */
function _gitFunctionDestination(command) {
  return path.join(BASE_HOMEDIR_LINUX, `.local`, `bin`, command);
}

/** Loads generated command bundles locally or from the repository's raw-file helper.
 * @returns {Promise<Map<string, string>>} Generated command contents keyed by source path.
 * @throws {Error} If a bundle is missing or its generated marker is absent.
 */
async function _loadGeneratedGitPayloads() {
  const generatedPayloads = GIT_FUNCTION_PAYLOADS.filter(({ source }) => source.startsWith(".build/"));
  const entries = await Promise.all(
    generatedPayloads.map(async (payload) => {
      const content = fs.existsSync(payload.source)
        ? fs.readFileSync(payload.source, "utf8")
        : await readText`${getGitHubRawUrl(payload.source)}`;
      if (!content.includes(payload.marker)) {
        throw new Error(`Generated command is missing or invalid: ${payload.source}`);
      }
      return [payload.source, content];
    }),
  );
  return new Map(entries);
}

/**
 * Install standalone Git commands and sibling support modules with their declared permissions.
 * @returns {Promise<void>} Resolves after every registered payload is deployed.
 * @throws {Error} Reading, writing, or permission updates fail.
 * @sideEffects Logs destinations; writes payloads and permissions only outside dry-run mode.
 */
async function doWork() {
  const generatedPayloads = await _loadGeneratedGitPayloads();
  for (const payload of GIT_FUNCTION_PAYLOADS) {
    const dest = _gitFunctionDestination(payload.command);
    const content = generatedPayloads.get(payload.source) ?? (await readText`${payload.source}`);

    if (!IS_DRY_RUN) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
    }

    await writeText(dest, content);

    if (!IS_DRY_RUN) {
      fs.chmodSync(dest, payload.mode ?? 0o755);
    }

    log(`${payload.command} installed at ${dest}`);
  }
}

/**
 * Remove installed Git commands and their registered sibling support modules.
 * @returns {Promise<void>} Resolves after registered installed payloads are removed.
 * @throws {Error} A payload cannot be inspected or removed.
 * @sideEffects Deletes registered payloads outside dry-run mode and logs each operation.
 */
async function undoWork() {
  for (const payload of GIT_FUNCTION_PAYLOADS) {
    const dest = _gitFunctionDestination(payload.command);
    if (IS_DRY_RUN) {
      log(`[dry-run] would remove ${dest}`);
      continue;
    }
    if (fs.existsSync(dest)) {
      fs.unlinkSync(dest);
      log(`Removed ${dest}`);
    }
  }
}

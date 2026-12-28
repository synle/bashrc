---
name: bashrc-refresh-steamos-decky-plugins
description: Update all pinned Decky plugins and CSS Loader themes to the latest verified installable releases, or refresh named packages. Use when asked to update Decky packages, check latest versions, or refresh the generated bundle inventory.
---

## Purpose

Refresh the trusted package inventory used by the opt-in Node.js installer and bundle
builder. Verify hand-picked repository ZIPs and rich upstream pins before changing selected versions.

## Quick start

A request such as “Refresh all pinned Decky plugins and CSS Loader themes to the latest
verified installable releases” refreshes the entire inventory. If `$ARGUMENTS` is empty,
unexpanded, or `all`, check every entry; otherwise scope to supplied comma- or
space-separated package names. Resolve names against the inventory and reject unknown
or ambiguous names before changing pins.

“Latest” means the newest verified installable stable release for each selected package,
not a source-code archive or an unchecked store version. Building the bundle alone
never discovers updates or changes pins. Preserve the selected package set, including
Centered Home, unless the user explicitly requests an addition or removal.
The default scope is `decky_packages`; change the separate exact `decky_loader_version` only when explicitly requested.
Prior audit reports are historical evidence, not current inventory. Query live sources on every run; a release published after a prior audit was not available to that run.

## Steps

1. Confirm repository root, branch, and worktree state. Read the canonical inventory, `docs/steamos-decky-installation.md`, and shared Decky runtime. Preserve unrelated edits.
   Read `decky_packages` from the inventory object, not a top-level array. Record its exact package names and count before filtering the requested scope.
   For an all-package refresh, the selected names must equal every inventory name. For a named refresh, require an exact, duplicate-free match for every requested name.
   Require `created_at` and `updated_at` on every selected entry. Validate their canonical UTC timestamp format and ensure `updated_at` is not earlier than `created_at`.
   Resolve compact entries through `decky-packages.common.js`; derive native roots, hashes, package kinds, and theme IDs from trusted ZIPs.
   Resolve upstream attribution from rich entry sources or `assets/steamos/README.md`; missing or ambiguous provenance blocks that package.
2. For every selected plugin, query its upstream's latest stable release and the live approved index at `https://plugins.deckbrew.xyz/plugins` during this invocation.
   Match the store record by exact package name. Require `visible=true`, inspect its version records, and verify the stable artifact hash.
   Compare parsed version components, not lexicographic strings or release dates. Confirm ambiguous suffix semantics against upstream metadata.
   A missing GitHub release does not mean the store has no release. A missing store record does not end the upstream release check.
   Report both source results. Keep a newer verified installed artifact instead of downgrading to an older store listing.
   For every selected theme, query the DeckThemes record by its resolved `theme_id`. Require an approved, enabled record and inspect its current download blob and dependencies.
3. Download candidate artifacts outside the checkout. Use a store record's exact `artifact` URL when present.
   Otherwise, use the verified store hash at `https://cdn.tzatzikiweeb.moe/file/steam-deck-homebrew/versions/<hash>.zip`.
   Require a 64-character SHA-256 hash and compare downloaded bytes with that hash before archive validation.
   For themes, download the record's current approved blob. Never execute plugin code.
4. Validate SHA-256, safe ZIP32 entries and CRC, one selected root, exact identity/version,
   nonempty compiled plugin `dist/index.js`, theme ID, and timestamp fields where applicable.
   Use the shared Node validator against independently checked candidate pins; no Python tooling.
5. Update only verified selections in `software/metadata/decky-packages.json`.
   Compact entries require `path`, `name`, `version`, `created_at`, and `updated_at`. Rich entries retain their existing required pins plus both timestamps.
   Derive historical `created_at` from the earliest Git commit that added the package name. Derive historical `updated_at` from the latest commit that changed its version or selected artifact pins.
   Store both values as UTC ISO-8601 timestamps in `YYYY-MM-DDTHH:mm:ss.sssZ` form. If history cannot verify either value, stop for that package and do not guess.
   When adding a package, set both fields to its verified insertion time. When changing its version or artifact pins, preserve `created_at` and set `updated_at` to the UTC time of that pin change.
   Do not change either timestamp during a no-op audit, documentation-only change, or bundle rebuild.
   For compact entries, add the independently verified candidate ZIP under `assets/steamos/decky_loader_plugins/` and update only its package pin and `updated_at`.
   Do not overwrite an existing archive with different bytes without explicit approval; prefer a distinct versioned filename.
   Preserve upstream attribution in `assets/steamos/README.md` and record the exact artifact URL and old/new SHA-256 values in the update evidence.
   For rich entries, retain exact HTTPS URL, SHA-256, root, version, and applicable theme ID pins.
   Filenames must be `<name>_v<version>.zip`, without author prefixes, UUIDs, or hashes.
   Preserve `decky_plugin/` and `decky_css_loader/` generated bundle paths.
   Leave unavailable, unbuilt, or unverifiable candidates unchanged and report them as blocked.
6. Build the full bundle outside the checkout using an explicit output path:

   ```bash
   make build_decky_bundle DECKY_BUNDLE_OUTPUT="$HOME/steamos-decky__bundle.zip"
   ```

   The builder bypasses the cache, reads repository ZIPs, and downloads rich-entry upstream artifacts in complete batches of three.
   It validates all packages and atomically replaces successful output.
   Check that `metadata.json` matches resolved inventory metadata, including both timestamps, and contains every selected package.

7. Run the verification commands below, re-read the inventory and diff, and report every
   selected package in a table: package, previous version, latest verified upstream/store versions, resulting pin, outcome, and timestamp changes.
   Record exact verified URLs and old/new SHA-256 values for updates. Reconcile the final row names and count against the selected inventory before reporting completion.
   Update documentation only where its contract changes. Never create a second package-selection list.
   Commit, push, release publication, and live installation require separate authorization.

## Safety

Never:

- commit generated bundles or place source ZIPs outside the approved `assets/steamos/decky_loader_plugins/` folder
- change the Loader pin without an explicit request or silently use floating latest behavior
- infer an artifact URL, substitute source-code ZIPs, or accept an unverified store hash
- treat a prior audit report or cached store response as current evidence
- change `created_at` for an existing package or refresh timestamps during a no-op audit
- execute downloaded plugin code during validation
- delete installed themes/settings or drop a selected package during a version refresh
- replace an old output before the replacement passes complete validation
- publish a release, push, or use credentials without explicit authorization
- replace a pin with an unverifiable candidate; leave it unchanged and report it blocked
- proceed with ambiguous selection, archive identity, or authorization; preserve pins and stop to ask

## Verification

Run the following and quote exact result lines, distinguishing passed, failed, and skipped:

```bash
/bin/bash -n software/scripts/steamos/setup.bash
npx vitest run --config vitest.config.js software/tests/decky*.spec.js software/tests/steamosSetup*.spec.js
make build_decky_bundle DECKY_BUNDLE_OUTPUT="OUTPUT.zip"
git diff --check
```

Report old/new versions and SHA-256, verified source URLs, archive validation, unchanged
packages, and gaps. A macOS filesystem-boundary simulation is not live SteamOS proof.
Do not run interactive setup or privileged installation merely to validate a refresh.

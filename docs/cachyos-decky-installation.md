# Decky installation for CachyOS and SteamOS

This is the canonical CachyOS documentation home for the shared Decky runtime. The retained manual SteamOS setup uses the same inventory and installer.

## Opt-in installation

CachyOS setup discovers `decky-loader-plugins-check-setup.sh` followed by `decky-loader-plugins-install.js`.
The shell script validates saved setup choices; the JavaScript script installs Decky once in the normal CachyOS run.

For on-demand installation on other supported Linux desktops, run as the normal desktop account, **not** with `sudo`:

```bash
./run --files=software/scripts/decky-and-css-loader.standalone.js
```

The self-extracting bootstrap includes Node helpers, inventory, and approved repository ZIPs; `run.sh` supplies Node.
The retained SteamOS [`setup.bash`](../software/scripts/steamos/setup.bash) selects the same on-demand installer through its shared bootstrap.
A default-No prompt controls whether setup clears existing plugin folders before installation.
Decky failures mark setup incomplete, but SteamOS setup continues independent steps and can still exit successfully.
Inspect `~/Desktop/debug-logs/<UTC-hour>-decky-runtime.txt` for the failing phase; the outer script's exit status alone does not prove Decky installation succeeded.
Other setup choices and shortcut tooling remain separate. Decky validation and installation use Node.js, not Python.

Linux desktops excluding WSL are supported. CI and dry-run selections skip downloads and protected writes.
The runtime rejects root and mismatched HOME before creating logs or downloading packages.
`curl`, `sudo`, Linux account lookup (`getent`), and `/proc/self/fd` are required.
`jq` is required only when the upstream Loader bootstrap must run.

## Authoritative inventory

[`software/metadata/decky-packages.json`](../software/metadata/decky-packages.json) contains:

```json
{
  "decky_loader_version": "4.0.0",
  "decky_packages": [
    {
      "path": "assets/steamos/decky_loader_plugins/SteamGridDB_v1.9.0.zip",
      "name": "SteamGridDB",
      "version": "1.9.0",
      "created_at": "2026-10-22T14:14:02.000Z",
      "updated_at": "2026-12-28T00:01:08.000Z"
    }
  ]
}
```

This example shows one entry; the canonical inventory retains all selected plugins and themes.
Compact repository entries require `path`, `name`, `version`, `created_at`, and `updated_at`.
Versions remain hand-picked pins rather than automatic upstream-latest selections. Selected repository archives live in `assets/steamos/decky_loader_plugins/`; Decky-Framegen uses a pinned upstream release archive.
`created_at` records the UTC commit timestamp that first added the entry to the registry. `updated_at` records the latest commit that changed its selected version or artifact pin.
Keep `created_at` unchanged. Set both fields when adding an entry, and update only `updated_at` when its version or artifact pin changes.
Use canonical UTC ISO-8601 timestamps in `YYYY-MM-DDTHH:mm:ss.sssZ` form. These fields record repository history, not upstream publication dates.

The runtime derives SHA-256, actual native archive root, plugin/theme kind, and theme ID from trusted repository bytes.
It verifies embedded identity, version, and compiled plugin payload before installation.
Names and filenames need not match native archive roots.
Source symlinks, hardlinks, unsafe paths, missing files, oversized files, and duplicate installation roots fail closed.
The self-extracting installer carries the ZIP folder; local runs read their checkout, while remote script runs fetch approved repository paths.
SteamOS setup clears `~/Desktop/decky/*` before Decky plugin work unless `STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP=0` (defaults to `1`, no prompt).
It exports validated selected ZIPs to `~/Desktop/decky/` only when `STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP=1` (defaults to `0`, no prompt).
The former `CLEAR_DECKY_PLUGINS_BACKUP_FROM_DESKTOP` and `DO_DECKY_PLUGINS_BACKUP_TO_DESKTOP` environment names remain accepted as fallbacks; canonical names take precedence.
When archive export is off, setup removes the backup folder if it is empty after cleanup.
When enabled, the selected ZIP replaces any same-name file there; live plugins and themes still install under Decky's normal `~/homebrew/plugins/` and `~/homebrew/themes/` folders.
Each package install is attempted even when Loader setup or another package fails; unavailable or invalid archives cannot be installed.
Upstream attribution remains in [`assets/steamos/README.md`](../assets/steamos/README.md).

Existing rich entries remain supported with `path`, `name`, `version`, `created_at`, `updated_at`, `root`, HTTPS `url`, `sha256`, and optional `source`/`theme_id`.
Arbitrary remote ZIPs still require an independently verified hash; calculating a hash after an untrusted download does not establish authenticity.
Migrating a former array-only inventory requires wrapping it under `decky_packages` and adding an exact stable `decky_loader_version`.

Decky-Framegen's stable release ZIP exceeds [GitHub's 100 MiB Git-file limit](https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github).
Its rich entry pins the exact release URL, native root, version, and independently verified SHA-256; the generated cache bundle includes the archive.
No Git LFS or oversized Git object is required. Existing Decky LSFG-VK remains selected as a separate plugin.
After installation, open Decky-Framegen and choose **Setup OptiScaler Mod**, then configure each game according to upstream guidance.
The installer does not enable frame generation or patch games automatically.

DeckyPlumber requires a running InputPlumber service and Python YAML, as documented by its [upstream prerequisites](https://github.com/aarron-lee/DeckyPlumber).
When the DeckyPlumber folder exists, SteamOS setup attempts optional `python-pip`, `python-yaml`, and plugin-local `pyyaml` installation after the selected Decky package batch.
Dependency failures are logged but do not abort the remaining setup or other plugin installations.
Setup targets the archive's case-sensitive `DeckyPlumber` folder.
The package installer does not install, enable, or configure InputPlumber.
Its repository ZIP preserves the compiled stable release tarball's file contents and executable permissions.

## Exact Loader version

Setup compares `~/homebrew/services/.loader.version` with the configured Loader version.
A complete matching installation skips Loader reinstallation, but package reapplication and final service restart still run.
Missing, unreadable, or different stamps trigger installation of the selected version, including replacement of newer, custom, or prerelease versions.
Blank versions and floating values such as `latest` are invalid.

The runtime checks the tagged GitHub release, requiring the exact selected stable tag, `prerelease=false`, and `draft=false`.
The upstream shell installer has no version argument.
The runtime replaces only its verified release-selection line with a read of the validated tagged-release snapshot supplied as an argument.
A changed or duplicated upstream selector stops installation before elevation rather than silently selecting another release.
Post-install version verification is mandatory. Failed lookup, bootstrap, or verification never reports an unknown version as current.
The upstream bootstrap retains its existing service setup behavior and can restart the service during Loader replacement.

## Cache and trust

The runtime first tries the rolling `steamos-decky__bundle.zip` release asset.
Missing, stale, or invalid cached packages recover from their selected repository ZIPs or exact rich-entry upstream URLs.
A changed repository ZIP produces a new trusted hash, so an older cache cannot override it even at the same package version.
Downloads run in complete concurrent batches of **3**; a failed batch waits for in-flight work and starts no further batch.

Bundle paths remain `decky_plugin/` and `decky_css_loader/`, with `<name>_v<version>.zip` filenames.
`metadata.json` records provenance, hashes, identities, versions, `created_at`/`updated_at`, roots, theme IDs, and repository source paths.
Remote bundle metadata cannot change the selected inventory or derived trusted hashes.
Validation covers SHA-256, ZIP32 paths/types/bounds/CRC, selected root, identity, version, theme ID, and nonempty plugin `dist/index.js`.
No downloaded plugin code executes during validation.
Limits remain 256 MiB per download/member, 1 GiB expanded per archive, 1 MiB per JSON member, and 10,000 ZIP entries.
Centered Home v1.3 remains selected.

## Ownership, overwrite, and reload

Every run reapplies and verifies selected archive members, even at matching versions or when installed packages are newer.
The repository wins for files included in selected archives; unrelated plugins, extra files, and settings outside those members remain intact.
This is not a folder wipe: obsolete extra files are not automatically removed.
After every successful package pass, setup runs `sudo systemctl restart plugin_loader.service` and verifies active state.
A failed restart or inactive service fails setup; it never prints verified completion.

For the standard root-run Decky service, top-level plugin folders and `plugin.json` are root-owned with mode `755`.
Ordinary contents belong to the desktop account; contents of plugins declaring `root` belong to root.
Themes belong to the desktop account. Executable bits remain preserved.
No blanket recursive ownership/permission change runs across `homebrew`; custom non-root Decky services remain outside this policy.

Protected writes use no-follow descriptors anchored through Linux `/proc/self/fd`.
Destination symlinks, hardlinked files, special files, and invalid archives fail closed.
All archive payloads validate before destination mutation, but filesystem failure during writes can leave a partial update.
Correct the reported cause and rerun to reapply the selected files.

## Saved diagnostics and long package output

The Decky installer appends runtime diagnostics to `~/Desktop/debug-logs/<UTC-hour>-decky-runtime.txt`.
The log records staging, protected write/readback output, Loader version/bootstrap checks, service restart/active checks, and failures.
The log file uses mode `600`; temporary download work is removed on success or failure.
SteamOS setup appends stdout/stderr to `<UTC-hour>-bashrc.txt` and package-manager output to `<UTC-hour>-bashrc-packages.txt` in the same folder.
The shared installer output uses `<UTC-hour>-decky.txt` in that folder.
The UTC-hour prefix uses `YYYYMMDD-HH`; repeated runs in the same hour append instead of overwriting.
The SteamOS log retains identity, OS/kernel, Bash version, and source checksum; streamed setup cannot record a source checksum.

SteamOS installs required pacman tools without confirmation immediately after account validation, logging, and sudo authentication.
It then collects operational yes/no choices, including Decky plugin clearing, independent system/Flatpak upgrades, and USB wake-up, before downloads and application installation.
The Decky clear defaults to No and removes only top-level entries under `~/homebrew/plugins/`; CSS Loader themes remain untouched.
The final completion acknowledgment remains at the end.
Progress, failure status, and log location remain visible. Short setup output is not suppressed.
Package commands cannot consume streamed setup input; Flatpak installation accepts its package confirmation noninteractively.

Review logs before sharing: they can contain account/filesystem paths and package-manager diagnostics.
Terminal password prompts are not captured. No shell tracing or credential dump is enabled.
Downloads stay unprivileged; upstream Loader bootstrap, protected archive writes, and service operations use scoped `sudo`.

## Refresh and build

The repo-local [`bashrc-refresh-cachyos-decky-plugins` skill](../.agents/skills/bashrc-refresh-cachyos-decky-plugins/SKILL.md) discovers verified installable updates.
Without package arguments it checks every entry in the current inventory; supplied names scope a partial refresh.
Each run reads the live Decky index at [plugins.deckbrew.xyz](https://plugins.deckbrew.xyz/plugins), checks upstream stable releases, and reads each selected DeckThemes record and current blob.
The skill reconciles every selected package name and the total count against the canonical inventory. Prior audit JSON is historical evidence and cannot replace live queries.
For store ZIPs, the index hash identifies the artifact; validate downloaded bytes against that hash before validating or pinning them. Keep newer verified pins instead of downgrading to an older store listing.
When a verified version or artifact pin changes, preserve `created_at` and set `updated_at` to the UTC change time. Keep unchanged pins and timestamps unchanged.
Building alone does not discover updates, change pins, install packages, commit, or publish releases.

```bash
make build_decky_bundle DECKY_BUNDLE_OUTPUT="$HOME/steamos-decky__bundle.zip"
npx vitest run --config vitest.config.js software/tests/decky*.spec.js software/tests/steamosSetup*.spec.js
```

The deterministic Node builder bypasses the cache, reads repository ZIPs, downloads rich-entry upstream artifacts, and validates the completed bundle.
It atomically replaces successful output; failed builds preserve previous output.
CI builds outside the checkout without release credentials on PRs and publishes only after successful default-branch builds.
Publication uploads a unique candidate, renames the previous asset to a backup, and activates the candidate before deleting the backup.
GitHub asset renames are not atomic. Activation failure attempts restoration; interrupted or failed rollback can require restoring the retained `.previous-*` canonical name.
Keep recovery assets until the canonical bundle downloads and validates.
Source ZIPs are committed only in the approved asset folder; generated bundles are never committed.

`software/tests/deckyPublication.spec.js` exercises publication/rollback failures against a local release-API simulation, not live GitHub mutation.
macOS tests simulate Linux descriptor paths and ownership requests while exercising real ZIP parsing, no-follow opens, writes, readback, and chmod.
They do not establish live sudo, NSS, Loader service health, Gaming Mode, or SteamOS-device compatibility.

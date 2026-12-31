# CachyOS setup reference

[Developer guide](../DEV.md). Run repository commands from the checkout root.

This is the canonical documentation home for CachyOS setup and the retained SteamOS manual entry.
CachyOS modules live under `software/scripts/cachyos/`; SteamOS keeps only `software/scripts/steamos/setup.bash` as a manual entry.

## CachyOS modular setup

Run the CachyOS entry as the normal desktop user, not root or `sudo`:

```bash
/bin/bash software/scripts/cachyos/setup.bash
```

The entry changes to the checkout root and delegates to `./run --setup`, which selects the CachyOS modules.

### Required gaming setup

The setup keeps the required package baseline: `flatpak`, `vim`, `tmux`, `fuse2`, `p7zip`, and `syncthing`.
It installs Decky Loader with the configured pinned plugins and CSS Loader themes, plus Brave, Ghostty, Moonlight, and ProtonUp-Qt.
It stages an executable `~/Desktop/EmuDeck.desktop` installer unless `~/Applications/ES-DE.AppImage` already exists. It does not launch the interactive EmuDeck installer.
Required GUI apps need an active GUI session. Setup stops with an error when no GUI session is available.
Pacman and Flatpak updates remain optional. USB wake remains optional; No disables the managed service only when its regular unit file exists.
Decky plugin clearing remains a separate prompt with a No default. Setup preserves existing plugins unless you confirm clearing.

## Refreshing CachyOS Decky Plugins

`software/metadata/decky-packages.json` declares an exact `decky_loader_version` and `decky_packages`.
Compact entries require `path`, `name`, `version`, `created_at`, and `updated_at`; approved hand-picked ZIPs live under `assets/steamos/decky_loader_plugins/`.
The shared Node runtime derives hashes, native roots, package kinds, and theme IDs, while retaining rich HTTPS/hash entry support.
The self-extracting installer includes those ZIPs. Missing or stale cached packages recover from selected repository bytes or pinned upstream URLs.
Reruns overwrite selected archive members, restart `plugin_loader.service`, and verify it is active; unrelated plugins and settings remain.
SteamOS setup delegates to the same standard script. For a checked update of every package, ask:

```text
Refresh all pinned Decky plugins and CSS Loader themes to the latest verified installable releases.
```

The repo-local `bashrc-refresh-cachyos-decky-plugins` skill defaults to all current inventory entries; supply package names only for a partial refresh. It reads live store and theme records, checks upstream stable releases, validates artifacts, and reports every selected package. Prior audit reports are historical evidence; they cannot replace live queries. Building alone does not discover updates.

The skill requires exact inventory-name and count parity before it finishes. It also keeps `created_at` and `updated_at` aligned with Git history and verified pin changes. See the [Decky installation reference](cachyos-decky-installation.md#authoritative-inventory) for timestamp semantics.
Keep newer verified releases; do not downgrade merely to match older store listings.
Use `<name>_v<version>.zip` filenames. Compact entries derive theme IDs and hashes from verified committed bytes; rich entries retain explicit pins.
Store metadata alone is not an archive. Preserve upstream attribution in `assets/steamos/README.md` and leave unverified candidates unchanged.

`make build_decky_bundle DECKY_BUNDLE_OUTPUT="$HOME/steamos-decky__bundle.zip"` builds
and validates deterministic output with Node.js and curl; failed builds preserve existing
output. CI builds without release credentials on PRs and publishes only on default-branch
pushes. See [`docs/cachyos-decky-installation.md`](cachyos-decky-installation.md).

After a refresh, run:

```bash
/bin/bash -n software/scripts/steamos/setup.bash
npx vitest run --config vitest.config.js software/tests/steamosSetup.cache.spec.js software/tests/steamosSetup.decky.spec.js software/tests/deckyZip.spec.js software/tests/deckyInstaller.spec.js
git diff --check
```

## Steam Deck preparation

These preparation steps support the retained manual SteamOS entry. SteamOS's root filesystem is immutable and resets after updates.

Reference: [Install Arch packages on a Steam Deck](https://www.reddit.com/r/SteamDeck/comments/t8al0i/install_arch_packages_on_your_steam_deck/).

Set an account password and unlock the root filesystem before package installation:

```bash
passwd
sudo btrfs property set -ts / ro false
```

Initialize the pacman keyring before installing packages:

```bash
sudo pacman-key --init
sudo pacman-key --populate archlinux
```

Optional manual package installs from the earlier Arch notes:

```bash
sudo pacman -Syu fzf
sudo pacman -Syu bat
```

For a persistent user Node.js installation, install fnm and yarn:

```bash
curl -fsSL https://fnm.vercel.app/install | bash
DEFAULT_FNM_NODE_VERSION=24
fnm install $DEFAULT_FNM_NODE_VERSION
npm install --global yarn
```

## SteamOS manual setup

`software/scripts/steamos/setup.bash` is an interactive post-install entry point, not a discoverable `./run --files=` script.
Run it from the checkout root in Desktop Mode/Konsole as the normal desktop user, never root or `sudo`:

```bash
/bin/bash software/scripts/steamos/setup.bash
```

After account validation and diagnostic logging, setup authenticates sudo and installs required system tools before optional prompts, downloads, or application work.

```bash
sudo pacman -S --needed --noconfirm vim tmux fuse2 p7zip syncthing
```

There is no yes/no prompt or package confirmation for required tools; existing sudo authentication may still request a password.
Missing pacman, failed authentication, or required installation failure stops setup before later work.
Setup clears `~/Desktop/decky/*` before Decky plugin work unless `STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP=0` (defaults to `1`, no prompt).
It exports validated selected plugin and theme archives to `~/Desktop/decky/<archive>.zip` only when `STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP=1` (defaults to `0`, no prompt).
The former `CLEAR_DECKY_PLUGINS_BACKUP_FROM_DESKTOP` and `DO_DECKY_PLUGINS_BACKUP_TO_DESKTOP` environment names remain accepted as fallbacks; canonical names take precedence.
Setup choices use these canonical flags:

- `STEAMOS_CLEAR_USER_STEAM_SHORTCUTS`: Clear user-defined Steam shortcuts.
- `STEAMOS_DECKY_SETUP_ENABLED`: Include Decky in the shared installer.
- `STEAMOS_DECKY_CLEAR_PLUGINS_DEPLOYED`: Clear deployed Decky plugins.
- `STEAMOS_PACKAGE_UPDATE_PACMAN`: Run the system package update.
- `STEAMOS_PACKAGE_UPDATE_FLATPAK`: Run Flatpak updates.
- `STEAMOS_SETUP_USB_KEEP_AWAKE`: Enable the USB wake service.

When archive export is off, setup removes the backup folder if it is empty after cleanup.
It then attempts the Loader and every staged package; a package failure is logged without stopping later package attempts.
Unavailable or invalid archives cannot be installed, but their failures do not block other selected packages.
When DeckyPlumber installs, setup attempts its `python-pip`, `python-yaml`, and plugin-local `pyyaml` dependencies after the package batch.
Dependency failures are logged but do not stop setup.
Setup then checks existing `~/.bashrc` and `~/.bash_profile` files independently.
For each file without an active direct `alias update=` definition, it saves original/latest backups and appends:

```bash
alias update='curl -fsSL https://raw.githubusercontent.com/synle/bashrc/HEAD/software/scripts/steamos/setup.bash | bash -'
```

Missing startup files are not created. Existing `update` aliases are preserved, even when their commands differ; commented-out aliases do not block installation.
Open a new Bash session to load the alias. It reruns the complete interactive setup, including its shortcut-clearing prompt; it is not package-update-only.
Later definitions from sourced profiles can override it, including the managed Arch Linux profile's existing pacman `update` alias.

Before final confirmation, setup moves top-level regular files containing the exact, case-sensitive text `- Update -` from `~/Emulation/roms/switch` into its `dlc` subfolder.
Hidden matching files are included; folders, symbolic links, nested files, and nonmatching files remain unchanged.
Setup creates `dlc` only when needed and skips an absent ROM folder.
Existing destination entries remain untouched with a diagnostic, including entries created during a no-clobber move regardless of GNU/BSD skip status.
Failed moves without a preserved conflict, failed folder creation, or a symlinked `dlc` stop setup.

Steam icon restoration selects the newest Desktop `grid*.tar.gz` by modification time, including plain `grid.tar.gz`.
It retains Desktop `grid` and then backs it up as `grid-YYYY-MM-DD.tar.gz`, adding a numeric suffix on same-day reruns.
The backup also runs when Desktop `grid` exists without an input archive.
Extraction or backup failures stop setup with an error; source icons remain available.

Close Steam before changing shortcuts. Setup writes hourly diagnostics to `~/Desktop/debug-logs/`.
Setup registers every top-level `~/Applications/*.AppImage` in Steam, making it executable when needed.
It creates `~/Desktop/EmuDeck.desktop` only when `~/Applications/EmuDeck.AppImage` exists and the launcher is absent.
It creates `~/Desktop/decky_installer.desktop` only when that launcher is absent.
It creates `~/Desktop/arch-update.desktop` only when `arch-update` is executable on `PATH` and the launcher is absent.
It creates `~/Desktop/steamos-gamemode.desktop` only when `steamos-session-select` is executable on `PATH` and the launcher is absent.
Existing Desktop entries and symlinks remain untouched.
Before downloads, setup moves legacy `~/Apps/*.AppImage` files into `~/Applications` without replacing existing destination files.
It removes `~/Apps` only when empty; conflicts and unrelated files remain in the legacy folder with diagnostics.
Ghostty, Moonlight, and ProtonUp-Qt downloads use `~/Applications`; the final AppImage registration pass retains established Steam titles and collections.
Ghostty uses the pinned x86_64 stable release `1.4.0`, installed as `~/Applications/Ghostty.AppImage` with executable permissions.
A nonempty existing Ghostty AppImage skips download; reruns repair executable permissions and reuse existing launcher entries.
Failed or empty Ghostty downloads never reach the AppImage registration pass.
The Ghostty URL uses the versioned `v1.4.0` release tag instead of `tip`, whose nightly publications replace versioned asset filenames.
Shortcut titles use filenames without `.AppImage`; `ES-DE.AppImage` retains the title `ES-DE Emulation Station`.
An existing `~/Applications/ES-DE.AppImage` skips the EmuDeck installer download.
Zed installs through its official installer in the background; setup waits before running both Zed configuration scripts, Ghostty config, browser extensions, tmux/vim, and DNS configuration.
Decky always joins the same shared-installer invocation; its selector runs last after the independent setup scripts.
Before installation, setup asks whether to clear Decky Loader plugins and CSS Loader plugins; the default is No.
A Yes answer removes top-level entries under `~/homebrew/plugins/` before reinstalling selected packages.
The clear does not remove CSS Loader themes under `~/homebrew/themes/`.
The Ghostty script reuses the pinned `~/Applications/Ghostty.AppImage` when it is nonempty, avoiding a second AppImage install.
Setup exports `is_os_steamos=1` and `_IS_OS_STEAMOS_OVERRIDE=1` to the single shared-installer call, including on Arch-derived handheld installations.
`run.sh` accepts only `0` or `1` for that explicit override before persisting OS flags; unset or invalid values retain normal detection.
`systemd-resolved-dns.su.js` uses private `_shouldUseAggressiveDNSHosts()` to select `DNS_GROUP_ADBLOCKING_AGGRESSIVE` when SteamOS or WSL is enabled.
The aggressive group uses the requested AdGuard Family primary addresses and CleanBrowsing Family fallback addresses, including IPv6.
Other supported systems retain `DNS_GROUP_DEFAULT`, with Quad9 primary and Cloudflare Family fallback addresses; native Windows remains unsupported.
DoH hostnames are informational comments, not encrypted-DNS configuration.
DNS setup remains one-time: absent configuration files and configurations carrying the existing Sy marker are left unchanged.
Unmarked existing configurations receive backups before replacement and a resolver-service restart; restart failures propagate.
DeckyPlumber still requires a running InputPlumber service; setup does not install or configure it.
Kate removal uses `sudo pacman -R --noconfirm kate` only when installed.
KDE favorites include Brave, Zed, Ghostty, EmuDeck, and ES-DE AppImage; taskbar pins include Brave, Zed, and Ghostty.
The Konsole selection remains commented out; setup does not add it to favorites or taskbar pins and does not remove existing entries.
Existing same-name entries are reused; favorites and taskbar pins are checked before additions.
New desktop entries use the requested executable paths and arguments; existing launch commands remain unchanged.
Absolute launcher icons are copied into persistent user icon storage; theme icons retain their installed theme references.
KDE integration requires a running Desktop Mode session, Python, qdbus, and kbuildsycoca; failed readback prints an incomplete-setup diagnostic.
Favorite calls use the `org.kde.ActivityManager.ResourcesLinking` interface at `/ActivityManager/Resources/Linking`; D-Bus failures retain their diagnostic output.
Steam `[DEBUG]` messages are silent unless `DEBUG=1`; normal progress, errors, and SteamTinkerLaunch output remain visible.
Use `DEBUG=1 /bin/bash software/scripts/steamos/setup.bash` or export `DEBUG=1` before running setup to enable them.
After required installation and before downloads, setup asks whether to clear user-defined shortcuts or Decky plugins, update software, and enable USB wake-up.
Decky package installation always runs; only plugin clearing requires confirmation.
One software-update prompt defaults to Yes and controls separate pacman and Flatpak update blocks.
Pacman runs only `sudo pacman -Syu --noconfirm`; Flatpak runs `flatpak update -y`.
Setup does not update AUR packages; use CachyOS System Update for a more comprehensive CachyOS update.
Both commands suppress package-manager confirmations; sudo may still request authentication.
The software-update choice does not gate required installation or Brave installation.
Every named setup section has matching `# --- BEGIN - <section> ---` and `# --- END - <section> ---` markers.
Each yes/no call includes `# --- prompt - <section> ---` on the same line to identify its execution section.
The final completion acknowledgment remains at the end.
Setup appends stdout/stderr to `<UTC-hour>-bashrc.txt` and package-manager output to `<UTC-hour>-bashrc-packages.txt` under `~/Desktop/debug-logs/`.
The shared Decky installer output uses `<UTC-hour>-decky.txt`; the Decky runtime uses `<UTC-hour>-decky-runtime.txt`.
The UTC-hour prefix uses `YYYYMMDD-HH`; repeated runs in the same hour append instead of overwriting.
Short progress, failure status, and log location remain visible.
The shortcut-clearing prompt defaults to Yes; declining preserves existing entries for title-based updates.
Clearing affects all user-defined non-Steam shortcuts in the selected account; review that prompt deliberately.

Brave Flatpak is a prerequisite for browser tiles. Fixed-site tiles use `--kiosk` with a direct HTTP or HTTPS URL.
Only Brave-backed tiles receive these browser flags; native application shortcuts and global Flatpak settings remain unchanged:

| Flag                         | Why it is included                                                                                                                                            |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--ozone-platform=x11`       | Request X11/XWayland instead of native Wayland as a compatibility workaround for reported SteamOS hangs. This is not a confirmed diagnosis or guaranteed fix. |
| `--disable-smooth-scrolling` | Disable animated scrolling as requested. This is a behavior preference, not a measured performance improvement.                                               |
| `--kiosk`                    | Keep fixed-site tiles fullscreen without browser chrome.                                                                                                      |

The [Chromium Ozone documentation](https://chromium.googlesource.com/chromium/src.git/+/HEAD/docs/ozone_overview.md) documents X11 platform selection.
The [Chromium switch definition](https://chromium.googlesource.com/chromium/src/+/HEAD/content/public/common/content_switches.cc) identifies `--disable-smooth-scrolling` as a testing switch.
GPU acceleration, hardware video decoding, and sandbox defaults remain intact. Do not add speculative rendering or performance switches without target-host measurements.
Exit Brave completely before testing new launch flags; also close Steam before updating its shortcuts.
Re-run setup with shortcut cleanup declined to refresh existing browser tiles by title without clearing unrelated entries.
Confirm X11 selection in `brave://gpu` and the applied command line in `brave://version`, then check scrolling, streaming playback, and stability on SteamOS.
These local fixture tests cannot prove that a reported browser hang is fixed.

The tile named Brave opens Fav in kiosk mode instead of launching a generic browser window.
Setup no longer registers a separate Fav tile. If shortcut cleanup is declined, previously saved Fav entries remain until manually removed.
Do not impose an HTTPS-only restriction on local HTTP services or replace kiosk launch options with `--app=` or URI forwarding.
The site registrations near the script's end are the authoritative title/URL inventory, including Plex, Apple TV+, and Crunchyroll.
URL helpers match exact titles, refresh existing entries, and refuse database changes while Steam runs.
The manual replacement helper also backs up the shortcut database and restores it if re-adding fails.

Validate changes without provisioning an unrelated host:

```bash
/bin/bash -n software/scripts/steamos/setup.bash
npx vitest run --config vitest.config.js software/tests/steamosSetup*.spec.js
```

The subprocess specs exercise isolated fixtures, not live Steam/Brave playback. Report a missing target-host run as a validation gap.

### USB wake-up

The prompt uses `STEAMOS_USB_WAKE_PROMPT_DEFAULT`, normalized to `0` or `1`. An explicit environment value wins, then a literal setting in an existing `.bashrc`, then hardware detection (`is_system_desktop=1` selects Yes).
Explicit values treat `1`, `true`, `y`, and `yes` as Yes, case-insensitively; all other values select No.
Setup persists the resolved numeric setting only when an existing `.bashrc` lacks it. Setup never sources `.bashrc` or creates a missing file.
Setup writes or refreshes `/etc/systemd/system/usb-wake-all.service` on every run, then reloads systemd.
A Yes answer enables and starts the oneshot service; a No answer disables and stops it. The unit file remains installed either way.
An existing unit receives `.bak_original` and `.bak_latest` backups before replacement; the original backup is never overwritten.
When started, the service enables wake-up only for USB devices exposing `power/wakeup`; hardware, firmware, and suspend mode still determine actual wake capability.
Enabling every supported USB device can cause accidental resumes. No actual wake behavior has been verified on the target host.
The boot-time service does not handle later hotplug automatically; restart it after connecting new devices:

```bash
sudo systemctl restart usb-wake-all.service
```

To stop future boot-time application without deleting the unit, answer No at the prompt or run:

```bash
sudo systemctl disable --now usb-wake-all.service
```

Disabling the service does not undo wake settings already applied; reboot to let the kernel and other power-management configuration establish their defaults.
The unit uses `$$` so systemd passes shell variables through correctly.
It orders after USB device triggering, not after `multi-user.target`, avoiding an ordering cycle with its installation target.

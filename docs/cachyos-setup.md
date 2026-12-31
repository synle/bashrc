# CachyOS setup reference

[Developer guide](../DEV.md). Run repository commands from the checkout root.

This page documents the CachyOS setup modules and their shared Decky and USB-wake workflows.

## CachyOS modular setup

Run the CachyOS entry as the normal desktop user, not root or `sudo`:

```bash
/bin/bash software/scripts/cachyos/setup.standalone.bash
```

The entry changes to the checkout root and delegates setup ordering to `./run --setup`.

### Required gaming setup

The setup keeps the required package baseline: `flatpak`, `vim`, `tmux`, `fuse2`, `p7zip`, and `syncthing`.
It installs Decky Loader with the configured pinned plugins and CSS Loader themes, plus Brave, Ghostty, Moonlight, and ProtonUp-Qt.
It stages an executable `~/Desktop/EmuDeck.desktop` installer unless `~/Applications/ES-DE.AppImage` already exists. It does not launch the interactive EmuDeck installer.
Required GUI apps need an active GUI session. Setup stops with an error when no GUI session is available.
Pacman and Flatpak updates remain optional. USB wake remains optional; No disables the managed service only when its regular unit file exists.
Decky plugin clearing remains a separate prompt with a No default. Setup preserves existing plugins unless you confirm clearing.

## Refreshing CachyOS Decky plugins

`software/metadata/decky-packages.json` declares an exact `decky_loader_version` and `decky_packages`.
Compact entries require `path`, `name`, `version`, `created_at`, and `updated_at`; approved hand-picked ZIPs live under `assets/steamos/decky_loader_plugins/`.
The shared Node runtime derives hashes, native roots, package kinds, and theme IDs, while retaining rich HTTPS/hash entry support.
The self-extracting installer includes those ZIPs. Missing or stale cached packages recover from selected repository bytes or pinned upstream URLs.
Reruns overwrite selected archive members, restart `plugin_loader.service`, and verify it is active; unrelated plugins and settings remain.
For a checked update of every package, use the repository's CachyOS Decky refresh skill. The skill checks live upstream records and validates artifacts before changing pins.
Keep newer verified releases; do not downgrade merely to match older store listings.
Use `<name>_v<version>.zip` filenames. Compact entries derive theme IDs and hashes from verified committed bytes; rich entries retain explicit pins.
Store metadata alone is not an archive. Preserve upstream attribution in `assets/steamos/README.md` and leave unverified candidates unchanged.

`make build_decky_bundle DECKY_BUNDLE_OUTPUT="$HOME/steamos-decky__bundle.zip"` builds and validates deterministic output with Node.js and curl; failed builds preserve existing output.
CI builds without release credentials on PRs and publishes only on default-branch pushes. See the [Decky installation reference](cachyos-decky-installation.md).

After a Decky runtime or CachyOS setup change, run:

```bash
npx vitest run --config vitest.config.js software/tests/decky*.spec.js software/tests/cachyos*.spec.js
```

## CachyOS USB wake-up

The CachyOS prompt defaults to Yes on desktop systems and No on systems classified as laptops. The choice applies only when an interactive prompt was available.
A Yes answer installs or refreshes `/etc/systemd/system/usb-wake-all.service`, reloads systemd, and enables and starts the service. A No answer disables and stops it only when the regular unit file exists.
The setup backs up an existing unit before replacement. Setup continues with a diagnostic if installation, service activation, or disablement fails.
The service enables wake-up only for USB devices that expose `power/wakeup`. Hardware, firmware, and suspend mode still determine whether wake-up works.
Enabling every supported USB device can cause accidental resumes. The boot-time service does not handle later hotplug automatically; restart it after connecting new devices:

```bash
sudo systemctl restart usb-wake-all.service
```

To stop future boot-time application without deleting the unit, run:

```bash
sudo systemctl disable --now usb-wake-all.service
```

Disabling the service does not undo wake settings already applied. Reboot to let the kernel and other power-management configuration establish their defaults.

#!/usr/bin/env bash
# SOURCE software/bootstrap/common-functions.bash
# SOURCE software/scripts/cachyos/setup/__helpers.bash

# software/scripts/cachyos/_full-setup.sh
# Install CachyOS base packages before its ordered setup scripts run.

if ! type -P pacman > /dev/null; then
  printf '%s\n' 'CachyOS setup stopped: pacman is required to install system tools.' >&2
  exit 1
fi

if ! declare -F installPacmanPackage > /dev/null; then
  CACHYOS_SETUP_ENTRYPOINT="${BASH_SOURCE[0]}"
  CACHYOS_SETUP_ENTRY_DIR="${CACHYOS_SETUP_ENTRYPOINT%/*}"
  [ "$CACHYOS_SETUP_ENTRY_DIR" != "$CACHYOS_SETUP_ENTRYPOINT" ] || CACHYOS_SETUP_ENTRY_DIR=.
  if ! declare -F safe_source > /dev/null; then
    # shellcheck disable=SC1091
    . "$CACHYOS_SETUP_ENTRY_DIR/../../bootstrap/common-functions.bash"
  fi
  safe_source "$CACHYOS_SETUP_ENTRY_DIR/setup/__helpers.bash" || exit 1
fi

_PACMAN_INSTALLED=$(pacman -Qq 2> /dev/null)
if is_bash_syle_stale; then
  if ! updatePackageIndex; then
    printf '%s\n' '>>> CachyOS setup stopped: pacman package index update failed.' >&2
    exit 1
  fi
else
  printf '%s\n' '>> Updating package index >> Skipped (not stale)'
fi

for package_name in flatpak vim tmux fuse2 p7zip shfmt syncthing; do
  if ! installPacmanPackage "$package_name"; then
    printf '%s\n' ">>> CachyOS setup stopped: required package installation failed: $package_name" >&2
    exit 1
  fi
done

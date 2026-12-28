#!/usr/bin/env bash
# SOURCE software/bootstrap/common-functions.bash

# software/scripts/cachyos/_full-setup.sh
# CachyOS packages and user applications.

################################################################################
# --- Package Install Functions ---
################################################################################

if ! type -P pacman > /dev/null; then
  printf '%s\n' 'CachyOS setup stopped: pacman is required to install system tools.' >&2
  exit 1
fi

# Cache installed packages once to avoid a pacman query for each dependency.
_PACMAN_INSTALLED=$(pacman -Qq 2> /dev/null)

# Install one system package when it is missing.
# Args: package name.
# Returns 0 when installed or already present; otherwise returns 1.
function installPacmanPackage() {
  local package_name="$1"
  printf '>> %s >> Installing with Pacman >> ' "$package_name"
  if printf '%s\n' "$_PACMAN_INSTALLED" | grep -qxF "$package_name"; then
    printf '%s\n' "Skipped"
    return 0
  fi

  local started_at=$SECONDS
  # Bash owns this user-writable log redirection; sudo applies only to pacman.
  # shellcheck disable=SC2024
  if sudo pacman -S --noconfirm --needed "$package_name" < /dev/null >> "$BASHRC_TEMP_DIR/fullsetup.log" 2>&1; then
    printf '%s\n' "Success ($((SECONDS - started_at))s)"
    return 0
  fi

  printf '%s\n' "Error ($((SECONDS - started_at))s)"
  return 1
}

# Sync package metadata before installs when the local bash profile is stale.
# Returns 0 on success; otherwise returns 1.
function updatePackageIndex() {
  printf '%s' '>> Updating package index >> '
  # Bash owns this user-writable log redirection; sudo applies only to pacman.
  # shellcheck disable=SC2024
  if sudo pacman -Sy --noconfirm < /dev/null >> "$BASHRC_TEMP_DIR/fullsetup.log" 2>&1; then
    printf '%s\n' 'Done'
    return 0
  fi

  printf '%s\n' 'Error'
  return 1
}

# Install one Flatpak for the current user from Flathub.
# Args: display name and Flatpak application ID.
# Returns 0 on success; otherwise returns 1.
function installFlatpakPackage() {
  local package_name="$1"
  local flatpak_id="$2"
  printf '>> %s >> Installing with Flatpak >> ' "$package_name"
  local started_at=$SECONDS
  if flatpak install --user -y flathub "$flatpak_id" < /dev/null >> "$BASHRC_TEMP_DIR/fullsetup.log" 2>&1; then
    printf '%s\n' "Success ($((SECONDS - started_at))s)"
    return 0
  fi

  printf '%s\n' "Error ($((SECONDS - started_at))s)"
  return 1
}

# Download an AppImage to a temporary file, then atomically replace its destination.
# Args: application name and pinned AppImage URL.
# Returns 0 on success; otherwise returns 1 and preserves any existing download.
function installAppImage() {
  local app_name="$1"
  local download_url="$2"
  local destination="$APPS_FOLDER/$app_name.AppImage"
  local temporary_file

  printf '%s\n' ">>> Downloading $app_name AppImage to $destination"
  if ! temporary_file=$(mktemp "$APPS_FOLDER/.$app_name.XXXXXX"); then
    printf '%s\n' ">>> $app_name AppImage download failed: could not create a temporary file." >&2
    return 1
  fi

  if ! curl -fsSL "$download_url" -o "$temporary_file" || [ ! -s "$temporary_file" ] || ! chmod a+x "$temporary_file" || ! mv -f "$temporary_file" "$destination"; then
    printf '%s\n' ">>> $app_name AppImage download or preparation failed." >&2
    if [ -e "$temporary_file" ]; then command rm -f -- "$temporary_file"; fi
    return 1
  fi

  printf '%s\n' ">>> $app_name AppImage installed."
}

################################################################################
# --- Install Required Dependencies ---
################################################################################
if is_bash_syle_stale; then
  if ! updatePackageIndex; then
    printf '%s\n' '>>> CachyOS setup stopped: pacman package index update failed.' >&2
    exit 1
  fi
else
  printf '%s\n' '>> Updating package index >> Skipped (not stale)'
fi

for package_name in flatpak vim tmux fuse2 p7zip syncthing; do
  if ! installPacmanPackage "$package_name"; then
    printf '%s\n' ">>> CachyOS setup stopped: required package installation failed: $package_name" >&2
    exit 1
  fi
done

################################################################################
# --- Install GUI Applications ---
################################################################################
if (( ${is_gui:-0} )); then
  APPS_FOLDER="$HOME/Applications"
  if ! safe_mkdir "$APPS_FOLDER"; then
    printf '%s\n' ">>> CachyOS setup stopped: could not create $APPS_FOLDER." >&2
    exit 1
  fi

  _APPLICATION_INSTALL_FAILED=0
  installFlatpakPackage "Brave Browser" com.brave.Browser || _APPLICATION_INSTALL_FAILED=1
  installAppImage "Moonlight" "https://github.com/moonlight-stream/moonlight-qt/releases/download/v6.2.0/Moonlight-6.2.0-x86_64.AppImage" || _APPLICATION_INSTALL_FAILED=1
  installAppImage "ProtonUp-Qt" "https://github.com/DavidoTek/ProtonUp-Qt/releases/download/v2.16.0/ProtonUp-Qt-2.16.0-x86_64.AppImage" || _APPLICATION_INSTALL_FAILED=1
  installAppImage "Ghostty" "https://github.com/pkgforge-dev/ghostty-appimage/releases/download/v1.4.0/Ghostty-1.4.0-x86_64.AppImage" || _APPLICATION_INSTALL_FAILED=1

  if ((_APPLICATION_INSTALL_FAILED)); then
    printf '%s\n' '>>> CachyOS setup finished with application installation errors; review fullsetup.log.' >&2
    exit 1
  fi
else
  printf '%s\n' '>>> Skipped GUI applications: no GUI display is available.'
fi

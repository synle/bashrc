#!/usr/bin/env bash

# Cache installed pacman packages once, after the caller verifies pacman exists.
_PACMAN_INSTALLED=""

# Install one system package when it is missing.
# Args: package name. Returns 0 when installed or present, otherwise returns 1.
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

# Synchronize pacman metadata before a package batch.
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
# Args: display name and Flatpak application ID. Returns 0 on success, otherwise 1.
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
# Args: application name and pinned AppImage URL. Returns 0 on success, otherwise 1.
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

# Disable the managed USB wake service only when its regular unit file exists.
# Args: absolute unit file path. Returns 0 when absent or disabled; otherwise returns 1.
function disable_cachyos_usb_wake_service() {
  local service_file="$1"
  case "$service_file" in
  /*) ;;
  *)
    printf '%s\n' '>>> USB wake disable refused: service path must be absolute.' >&2
    return 1
    ;;
  esac
  if [ -L "$service_file" ]; then
    printf '%s\n' '>>> USB wake disable refused: refusing a symlinked service path.' >&2
    return 1
  fi
  if [ ! -e "$service_file" ]; then
    printf '%s\n' '>>> USB wake service is absent; no changes made.'
    return 0
  fi
  if [ ! -f "$service_file" ]; then
    printf '%s\n' '>>> USB wake disable refused: service path is not a regular file.' >&2
    return 1
  fi
  if ! type -P systemctl > /dev/null; then
    printf '%s\n' '>>> USB wake disable failed: systemctl is unavailable.' >&2
    return 1
  fi
  sudo systemctl disable --now usb-wake-all.service
}

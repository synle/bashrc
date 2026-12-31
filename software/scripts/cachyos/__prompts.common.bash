#!/usr/bin/env bash
# SOURCE software/bootstrap/common-functions.bash

# Shared CachyOS setup prompts and per-run flag transport.

# Validate every CachyOS setup flag as numeric 0 or 1.
# Returns 0 when all values are valid; otherwise returns 1.
function setup_cachyos_validate_flags() {
  local flag
  for flag in \
    CACHYOS_UPDATE_PACMAN \
    CACHYOS_UPDATE_FLATPAK \
    CACHYOS_SETUP_USB_KEEP_AWAKE \
    CACHYOS_SETUP_USB_WAKE_CONFIGURE \
    CACHYOS_SETUP_APPS \
    CACHYOS_DECKY_SETUP_ENABLED \
    CACHYOS_DECKY_CLEAR_PLUGINS \
    CACHYOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP \
    CACHYOS_DECKY_CLEAR_DESKTOP_BACKUP; do
    case "${!flag:-}" in
    0 | 1) ;;
    *)
      printf 'CachyOS setup: %s must be 0 or 1.\n' "$flag" >&2
      return 1
      ;;
    esac
  done
}

# Persist validated numeric flags for the separate Bash process that runs each .sh module.
# Returns 0 on success; otherwise returns 1 without writing executable shell content.
function setup_cachyos_save_flags() {
  local flags_file temporary_file
  [ -n "${BASHRC_TEMP_DIR:-}" ] || return 1
  flags_file="$BASHRC_TEMP_DIR/cachyos_setup_flags"
  if [ -L "$flags_file" ] || { [ -e "$flags_file" ] && [ ! -f "$flags_file" ]; }; then
    printf '%s\n' 'CachyOS setup refused an unsafe prompt-state file.' >&2
    return 1
  fi
  temporary_file=$(mktemp "$BASHRC_TEMP_DIR/.cachyos_setup_flags.XXXXXX") || return 1
  if ! (
    umask 077
    printf '%s=%s\n' \
      CACHYOS_UPDATE_PACMAN "$CACHYOS_UPDATE_PACMAN" \
      CACHYOS_UPDATE_FLATPAK "$CACHYOS_UPDATE_FLATPAK" \
      CACHYOS_SETUP_USB_KEEP_AWAKE "$CACHYOS_SETUP_USB_KEEP_AWAKE" \
      CACHYOS_SETUP_USB_WAKE_CONFIGURE "$CACHYOS_SETUP_USB_WAKE_CONFIGURE" \
      CACHYOS_SETUP_APPS "$CACHYOS_SETUP_APPS" \
      CACHYOS_DECKY_SETUP_ENABLED "$CACHYOS_DECKY_SETUP_ENABLED" \
      CACHYOS_DECKY_CLEAR_PLUGINS "$CACHYOS_DECKY_CLEAR_PLUGINS" \
      CACHYOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP "$CACHYOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP" \
      CACHYOS_DECKY_CLEAR_DESKTOP_BACKUP "$CACHYOS_DECKY_CLEAR_DESKTOP_BACKUP" > "$temporary_file"
  ) || ! chmod 600 "$temporary_file" || ! command mv -f -- "$temporary_file" "$flags_file"; then
    command rm -f -- "$temporary_file"
    return 1
  fi
}

# Load the complete validated flag set from this run's private temporary folder.
# Returns 0 when all known values exist exactly once; otherwise returns 1.
function setup_cachyos_load_flags() {
  local flags_file name value
  local seen_update_pacman=0 seen_update_flatpak=0 seen_usb=0 seen_usb_configure=0 seen_apps=0
  local seen_decky=0 seen_clear=0 seen_backup=0 seen_desktop_backup=0
  [ -n "${BASHRC_TEMP_DIR:-}" ] || return 1
  flags_file="$BASHRC_TEMP_DIR/cachyos_setup_flags"
  if [ -L "$flags_file" ] || [ ! -f "$flags_file" ]; then
    printf '%s\n' 'CachyOS setup prompt state is missing or unsafe; run the setup prompt module first.' >&2
    return 1
  fi

  while IFS='=' read -r name value || [ -n "${name:-}" ]; do
    case "$value" in
    0 | 1) ;;
    *)
      printf 'CachyOS setup: invalid boolean value for %s.\n' "$name" >&2
      return 1
      ;;
    esac
    case "$name" in
    CACHYOS_UPDATE_PACMAN)
      [ "$seen_update_pacman" = 0 ] || return 1
      CACHYOS_UPDATE_PACMAN="$value"
      seen_update_pacman=1
      ;;
    CACHYOS_UPDATE_FLATPAK)
      [ "$seen_update_flatpak" = 0 ] || return 1
      CACHYOS_UPDATE_FLATPAK="$value"
      seen_update_flatpak=1
      ;;
    CACHYOS_SETUP_USB_KEEP_AWAKE)
      [ "$seen_usb" = 0 ] || return 1
      CACHYOS_SETUP_USB_KEEP_AWAKE="$value"
      seen_usb=1
      ;;
    CACHYOS_SETUP_USB_WAKE_CONFIGURE)
      [ "$seen_usb_configure" = 0 ] || return 1
      CACHYOS_SETUP_USB_WAKE_CONFIGURE="$value"
      seen_usb_configure=1
      ;;
    CACHYOS_SETUP_APPS)
      [ "$seen_apps" = 0 ] || return 1
      CACHYOS_SETUP_APPS="$value"
      seen_apps=1
      ;;
    CACHYOS_DECKY_SETUP_ENABLED)
      [ "$seen_decky" = 0 ] || return 1
      CACHYOS_DECKY_SETUP_ENABLED="$value"
      seen_decky=1
      ;;
    CACHYOS_DECKY_CLEAR_PLUGINS)
      [ "$seen_clear" = 0 ] || return 1
      CACHYOS_DECKY_CLEAR_PLUGINS="$value"
      seen_clear=1
      ;;
    CACHYOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP)
      [ "$seen_backup" = 0 ] || return 1
      CACHYOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP="$value"
      seen_backup=1
      ;;
    CACHYOS_DECKY_CLEAR_DESKTOP_BACKUP)
      [ "$seen_desktop_backup" = 0 ] || return 1
      CACHYOS_DECKY_CLEAR_DESKTOP_BACKUP="$value"
      seen_desktop_backup=1
      ;;
    *)
      printf 'CachyOS setup: unknown prompt flag: %s.\n' "$name" >&2
      return 1
      ;;
    esac
  done < "$flags_file"

  if [ "$seen_update_pacman$seen_update_flatpak$seen_usb$seen_usb_configure$seen_apps$seen_decky$seen_clear$seen_backup$seen_desktop_backup" != 111111111 ]; then
    printf '%s\n' 'CachyOS setup prompt state is incomplete.' >&2
    return 1
  fi
  setup_cachyos_validate_flags || return 1
  export CACHYOS_UPDATE_PACMAN CACHYOS_UPDATE_FLATPAK CACHYOS_SETUP_USB_KEEP_AWAKE
  export CACHYOS_SETUP_USB_WAKE_CONFIGURE CACHYOS_SETUP_APPS
  export CACHYOS_DECKY_SETUP_ENABLED CACHYOS_DECKY_CLEAR_PLUGINS
  export CACHYOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP CACHYOS_DECKY_CLEAR_DESKTOP_BACKUP
}

# Ask for interactive CachyOS setup choices; preserve install defaults in CI or without a TTY.
# Returns 0 after writing the flag file; otherwise returns 1.
function setup_cachyos_prompts() {
  local usb_default="${is_system_desktop:-0}"
  CACHYOS_UPDATE_PACMAN=0
  CACHYOS_UPDATE_FLATPAK=0
  CACHYOS_SETUP_USB_KEEP_AWAKE=0
  CACHYOS_SETUP_USB_WAKE_CONFIGURE=0
  CACHYOS_SETUP_APPS=1
  CACHYOS_DECKY_SETUP_ENABLED=0
  CACHYOS_DECKY_CLEAR_PLUGINS=0
  CACHYOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP="${CACHYOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP:-0}"
  CACHYOS_DECKY_CLEAR_DESKTOP_BACKUP="${CACHYOS_DECKY_CLEAR_DESKTOP_BACKUP:-1}"

  if [ "${IS_CI:-0}" != 1 ] && (: < /dev/tty) 2> /dev/null; then
    if prompt_yes_no "Update CachyOS packages and Flatpak apps/runtimes?" Y; then
      CACHYOS_UPDATE_PACMAN=1
      CACHYOS_UPDATE_FLATPAK=1
    fi
    CACHYOS_SETUP_USB_WAKE_CONFIGURE=1
    if prompt_yes_no "Enable wake-up for supported USB devices (may cause accidental wake-ups)?" "$usb_default"; then
      CACHYOS_SETUP_USB_KEEP_AWAKE=1
    fi
    if ! prompt_yes_no "Install CachyOS GUI applications?" Y; then
      CACHYOS_SETUP_APPS=0
    fi
    if prompt_yes_no "Install Decky Loader, plugins, and CSS Loader themes?" N; then
      CACHYOS_DECKY_SETUP_ENABLED=1
      if prompt_yes_no "Clear existing Decky plugins before installation?" N; then
        CACHYOS_DECKY_CLEAR_PLUGINS=1
      fi
    fi
  fi

  setup_cachyos_validate_flags || return 1
  export CACHYOS_UPDATE_PACMAN CACHYOS_UPDATE_FLATPAK CACHYOS_SETUP_USB_KEEP_AWAKE
  export CACHYOS_SETUP_USB_WAKE_CONFIGURE CACHYOS_SETUP_APPS
  export CACHYOS_DECKY_SETUP_ENABLED CACHYOS_DECKY_CLEAR_PLUGINS
  export CACHYOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP CACHYOS_DECKY_CLEAR_DESKTOP_BACKUP
  export DO_DECKY_PLUGINS_BACKUP_TO_DESKTOP="$CACHYOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP"
  export CLEAR_DECKY_PLUGINS_BACKUP_FROM_DESKTOP="$CACHYOS_DECKY_CLEAR_DESKTOP_BACKUP"
  setup_cachyos_save_flags
}

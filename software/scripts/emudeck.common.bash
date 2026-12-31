# Shared EmuDeck installer staging for CachyOS gaming and SteamOS setup.

# Stage the EmuDeck desktop installer unless ES-DE is already installed.
# No arguments. Returns 0 when staged or unnecessary; otherwise returns 1.
# Side effects: creates the Desktop folder and downloads an executable installer file.
function stage_emudeck_installer() {
  local applications_folder desktop_folder installer_file temporary_file
  case "${HOME:-}" in
  "" | /)
    printf '%s\n' '>>> EmuDeck staging refused: HOME must be a non-root absolute path.' >&2
    return 1
    ;;
  /*) ;;
  *)
    printf '%s\n' '>>> EmuDeck staging refused: HOME must be a non-root absolute path.' >&2
    return 1
    ;;
  esac
  applications_folder="$HOME/Applications"
  desktop_folder="$HOME/Desktop"
  installer_file="$desktop_folder/EmuDeck.desktop"

  if [ -f "$applications_folder/ES-DE.AppImage" ]; then
    printf '%s\n' '>>> ES-DE AppImage already present; skipping EmuDeck installer staging.'
    return 0
  fi
  if [ -L "$desktop_folder" ]; then
    printf '%s\n' '>>> EmuDeck staging refused: Desktop folder is a symlink.' >&2
    return 1
  fi
  if ! safe_mkdir "$desktop_folder"; then
    printf '%s\n' '>>> EmuDeck staging failed: could not create the Desktop folder.' >&2
    return 1
  fi
  if [ -L "$installer_file" ] || { [ -e "$installer_file" ] && [ ! -f "$installer_file" ]; }; then
    printf '%s\n' '>>> EmuDeck staging refused: installer destination is not a regular file.' >&2
    return 1
  fi
  if ! temporary_file=$(mktemp "$desktop_folder/.EmuDeck.desktop.XXXXXX"); then
    printf '%s\n' '>>> EmuDeck staging failed: could not create a temporary file.' >&2
    return 1
  fi

  if ! command curl -fsSL --connect-timeout 15 --max-time 120 \
    "https://www.emudeck.com/EmuDeck.desktop" -o "$temporary_file" \
    || [ ! -s "$temporary_file" ] \
    || ! command chmod a+x "$temporary_file"; then
    printf '%s\n' '>>> EmuDeck installer download or preparation failed.' >&2
    command rm -f -- "$temporary_file"
    return 1
  fi
  if [ -L "$installer_file" ] || { [ -e "$installer_file" ] && [ ! -f "$installer_file" ]; }; then
    printf '%s\n' '>>> EmuDeck staging refused: installer destination changed during download.' >&2
    command rm -f -- "$temporary_file"
    return 1
  fi
  if ! command mv -f -- "$temporary_file" "$installer_file"; then
    printf '%s\n' '>>> EmuDeck installer could not be placed on the Desktop.' >&2
    command rm -f -- "$temporary_file"
    return 1
  fi
  printf '%s\n' '>>> EmuDeck installer staged on the Desktop.'
}

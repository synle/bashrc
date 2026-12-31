#!/usr/bin/env bash

# setup.bash - SteamOS / Steam Deck post-install helpers
# Manual only: not run by default; run from Desktop Mode (Konsole) when needed.
# Setup-owned options use STEAMOS_; Decky options use STEAMOS_DECKY_; shared OS flags stay unchanged.
# User-specific paths must always derive from "$HOME"; never hardcode account names.
# Re-running overwrites existing downloads.
# Required Brave install, run before remaining setup. Use Flatpak's generated Steam fields:
# flatpak install --user flathub com.brave.Browser
# Target: /usr/bin/flatpak | Start In: /usr/bin/
# The Brave tile opens Fav through the same kiosk URL launcher as the other sites.
# Fixed site URLs open directly in kiosk mode; do not use "--app=" or URI forwarding.
# This manual entry point also targets Arch-derived handheld installations.
# Export identity for child installers; the explicit override survives run.sh detection.
export is_os_steamos=1 _IS_OS_STEAMOS_OVERRIDE=1

# --- BEGIN - Setup diagnostics ---
# Keep only helpers this standalone entry needs because it runs outside run.sh.
# Shared definitions live in software/bootstrap/common-env-helpers.bash.
# is_truthy <value>: recognize the standalone script's accepted true values.
# Returns 0 for 1, true, y, or yes, case-insensitively; otherwise returns 1.
function is_truthy() {
  local value
  value=$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')
  case "$value" in 1 | true | y | yes) return 0 ;; *) return 1 ;; esac
}

# Print a yes/no prompt with a blue question and gray options unless NO_COLOR is nonempty.
# The default choice is red; brackets and the alternate choice are gray.
# $1: prompt text; $2: optional default (Y/N or 1/0; defaults to N).
# Return 0 for Yes, 1 for No, invalid input, or unavailable terminal/input.
function prompt_yes_no() {
  local prompt="$1" default="${2:-N}" reply="" hint='[y/N]'
  local color_hint='\033[0;90m[y/\033[0;31mN\033[0;90m]\033[0m'
  case "$default" in
  [Yy]* | 1)
    hint='[Y/n]'
    color_hint='\033[0;90m[\033[0;31mY\033[0;90m/n]\033[0m'
    ;;
  esac
  (: < /dev/tty) 2> /dev/null || return 1
  if [ -n "${NO_COLOR:-}" ]; then
    printf '>>> %s %s ' "$prompt" "$hint" > /dev/tty
  else
    printf '>>> \033[0;34m%s\033[0m %b ' "$prompt" "$color_hint" > /dev/tty
  fi
  read -r reply < /dev/tty || return 1
  case "$reply" in
  [Yy] | [Yy][Ee][Ss]) return 0 ;;
  [Nn] | [Nn][Oo]) return 1 ;;
  "")
    is_truthy "$default"; return $?
    ;;
  esac
  return 1
}

# Validate the invoking account and persist setup diagnostics before any installation.
# No arguments. Returns nonzero on root invocation, HOME mismatch, or log setup failure.
# Redirects subsequent stdout/stderr to both the terminal and a private hourly Desktop log.
function _start_steamos_setup_log() {
  if [ "$(id -u)" -eq 0 ]; then
    printf '%s\n' ">>> SteamOS setup: run as your normal desktop user, not root or sudo; protected Decky writes elevate separately." >&2
    return 1
  fi
  local binary
  for binary in getent tee mktemp chmod date; do
    if ! type -P "$binary" > /dev/null; then
      printf '%s\n' ">>> SteamOS setup: required command unavailable: $binary" >&2
      return 1
    fi
  done
  local account_record account_home
  account_record=$(getent passwd "$(id -u)") || return 1
  IFS=: read -r _ _ _ _ _ account_home _ <<< "$account_record"
  if [ -z "$account_home" ] || [ "$(cd -- "$HOME" && pwd -P)" != "$(cd -- "$account_home" && pwd -P)" ]; then
    printf '%s\n' ">>> SteamOS setup: HOME does not match the invoking account; refusing installation." >&2
    return 1
  fi
  STEAMOS_DEBUG_LOG_FOLDER="$HOME/Desktop/debug-logs"
  mkdir -p "$STEAMOS_DEBUG_LOG_FOLDER" || return 1
  chmod 700 "$STEAMOS_DEBUG_LOG_FOLDER" || return 1
  STEAMOS_SETUP_STARTED=$(date -u '+%Y%m%d-%H') || return 1
  STEAMOS_SETUP_LOG="$STEAMOS_DEBUG_LOG_FOLDER/$STEAMOS_SETUP_STARTED-bashrc.txt"
  (
    umask 077
    : >> "$STEAMOS_SETUP_LOG"
  ) || return 1
  chmod 600 "$STEAMOS_SETUP_LOG" || return 1
  exec > >(tee -a "$STEAMOS_SETUP_LOG") 2>&1
  printf '%s\n' ">>> SteamOS setup log: $STEAMOS_SETUP_LOG"
  STEAMOS_PACKAGE_LOG=""
  date -u '+>>> SteamOS setup started: %Y-%m-%dT%H:%M:%SZ'
  printf '>>> SteamOS setup identity: '
  id
  printf '>>> SteamOS setup system: '
  uname -sr
  printf '>>> SteamOS setup runtime: '
  printf 'bash %s\n' "$BASH_VERSION"
  printf '>>> SteamOS setup source checksum: '
  # Reading a process-substitution pipe here would consume pending setup commands.
  if [ -f "${BASH_SOURCE[0]}" ]; then
    cksum "${BASH_SOURCE[0]}"
  else
    printf '%s\n' 'unavailable (streamed script input)'
  fi
  if [ -r /etc/os-release ]; then
    grep '^\(ID\|VERSION_ID\)=' /etc/os-release
  fi
  return 0
}

# Run a verbose installation with stdout/stderr appended to one private hourly log.
# $1: public operation label; remaining arguments: command and literal arguments. Returns the command's status.
# Prints progress and log location only; stdin is closed so package managers cannot consume streamed setup input.
function _run_long_install() {
  local label="$1" status started
  shift
  if [ -z "${STEAMOS_PACKAGE_LOG:-}" ]; then
    started="${STEAMOS_SETUP_STARTED:-$(date -u '+%Y%m%d-%H')}"
    STEAMOS_PACKAGE_LOG="$HOME/Desktop/debug-logs/$started-bashrc-packages.txt"
    (
      umask 077
      : >> "$STEAMOS_PACKAGE_LOG"
    ) || return 1
    chmod 600 "$STEAMOS_PACKAGE_LOG" || return 1
  fi
  printf '%s\n' ">>> $label; output log: $STEAMOS_PACKAGE_LOG"
  printf '\n>>> %s\n' "$label" >> "$STEAMOS_PACKAGE_LOG" || return 1
  "$@" < /dev/null >> "$STEAMOS_PACKAGE_LOG" 2>&1
  status=$?
  printf '>>> Exit status: %s\n' "$status" >> "$STEAMOS_PACKAGE_LOG" || return 1
  if [ "$status" -ne 0 ]; then
    printf '%s\n' ">>> $label failed (status $status); review $STEAMOS_PACKAGE_LOG" >&2
    return "$status"
  fi
  printf '%s\n' ">>> $label complete."
  return 0
}

_start_steamos_setup_log || exit 1

# --- END - Setup diagnostics ---

# --- BEGIN - Required system dependencies ---
# Install prerequisites on every run before optional prompts, downloads, or application setup.
# No opt-in or package confirmation; stop if authentication or required installation fails.
if ! sudo -v; then
  printf '%s\n' ">>> SteamOS setup stopped: sudo authentication failed." >&2
  exit 1
fi
if ! type -P pacman > /dev/null; then
  printf '%s\n' ">>> SteamOS setup stopped: pacman is required to install system tools." >&2
  exit 1
fi
printf '%s\n' ">>> Installing required tools: vim, tmux, fuse2, p7zip and syncthing"
if ! _run_long_install "Required system tools" sudo pacman -S --needed --noconfirm vim tmux fuse2 p7zip syncthing; then
  printf '%s\n' ">>> SteamOS setup stopped: required tool installation failed; review package log." >&2
  exit 1
fi

# --- END - Required system dependencies ---

# --- BEGIN - Shell update alias ---
# Save stable original/latest snapshots before changing an existing startup file.
# $1: existing Bash startup file. Returns nonzero when a required backup fails.
function _backup_startup_file() {
  local startup_file="$1"
  [ -f "$startup_file" ] || return 1
  if [ ! -e "${startup_file}.bak_original" ] && ! cp -p "$startup_file" "${startup_file}.bak_original"; then
    return 1
  fi
  cp -p "$startup_file" "${startup_file}.bak_latest"
}

# Append the setup alias only to existing Bash startup files without a direct update alias.
# No arguments. Returns nonzero on read, backup, or append failure; never creates startup files.
# Saves original/latest backups and logs each add or skip; existing aliases remain untouched.
function _register_setup_update_alias() {
  local startup_file lookup_status found=0 status=0
  local update_alias="alias update='curl -fsSL https://raw.githubusercontent.com/synle/bashrc/HEAD/software/scripts/steamos/setup.bash | bash -'"

  printf '%s\n' ">>> Shell update alias: checking existing .bashrc and .bash_profile files."
  for startup_file in "$HOME/.bashrc" "$HOME/.bash_profile"; do
    [ -f "$startup_file" ] || continue
    found=1
    grep -q '^[[:space:]]*alias[[:space:]][[:space:]]*update=' "$startup_file"
    lookup_status=$?
    if [ "$lookup_status" -eq 0 ]; then
      printf '%s\n' ">>> Shell update alias: keeping the existing update alias in $startup_file."
      continue
    fi
    if [ "$lookup_status" -ne 1 ]; then
      printf '%s\n' ">>> Shell update alias: cannot inspect $startup_file; leaving it unchanged." >&2
      status=1
      continue
    fi
    # The fetched standalone script cannot assume shared backup helpers are installed.
    if ! _backup_startup_file "$startup_file"; then
      printf '%s\n' ">>> Shell update alias: could not back up $startup_file; leaving it unchanged." >&2
      status=1
      continue
    fi
    printf '%s\n' ">>> Shell update alias: adding the full SteamOS setup command to $startup_file."
    if ! printf '\n# Re-run the complete interactive SteamOS setup.\n%s\n' "$update_alias" >> "$startup_file"; then
      printf '%s\n' ">>> Shell update alias: could not append to $startup_file." >&2
      status=1
    fi
  done
  if [ "$found" -eq 0 ]; then
    printf '%s\n' ">>> Shell update alias: no .bashrc or .bash_profile found; no startup file created."
  fi
  return "$status"
}

if ! _register_setup_update_alias; then
  printf '%s\n' ">>> Shell update alias setup incomplete; review the output above. Continuing setup." >&2
fi

# --- END - Shell update alias ---

# --- BEGIN - Initial setup choices ---
# Steam must be fully closed before setup changes its shortcut database.
if ! type -P pgrep > /dev/null; then
  printf '%s\n' ">>> Steam setup: cannot check whether Steam is running; pgrep is unavailable." >&2
  exit 1
fi

while pgrep -x steam > /dev/null 2>&1; do
  if ! prompt_yes_no "Steam is open. Close Steam now, then answer Yes to recheck; No aborts setup." Y; then # --- prompt - Steam shortcuts ---
    printf '%s\n' ">>> Steam setup stopped. Close Steam and re-run setup." >&2
    exit 1
  fi
done

if prompt_yes_no "Clear all user-defined non-Steam shortcuts from the active Steam account?" Y; then # --- prompt - Steam shortcuts ---
  STEAMOS_CLEAR_USER_STEAM_SHORTCUTS=1
else
  STEAMOS_CLEAR_USER_STEAM_SHORTCUTS=0
fi

STEAMOS_DECKY_SETUP_ENABLED=1
if prompt_yes_no "Do you want to clear Decky Loader plugins and CSS Loader plugins?" N; then # --- prompt - Decky plugins ---
  STEAMOS_DECKY_CLEAR_PLUGINS_DEPLOYED=1
else
  STEAMOS_DECKY_CLEAR_PLUGINS_DEPLOYED=0
fi
if [ -n "${STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP+x}" ]; then
  :
elif [ -n "${DO_DECKY_PLUGINS_BACKUP_TO_DESKTOP+x}" ]; then
  STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP="$DO_DECKY_PLUGINS_BACKUP_TO_DESKTOP"
else
  STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP=0
fi
if [ -n "${STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP+x}" ]; then
  :
elif [ -n "${CLEAR_DECKY_PLUGINS_BACKUP_FROM_DESKTOP+x}" ]; then
  STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP="$CLEAR_DECKY_PLUGINS_BACKUP_FROM_DESKTOP"
else
  STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP=1
fi
case "$STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP" in
0 | 1) ;;
*)
  printf '%s\n' ">>> Invalid STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP value: expected 0 or 1." >&2; exit 1
  ;;
esac
case "$STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP" in
0 | 1) ;;
*)
  printf '%s\n' ">>> Invalid STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP value: expected 0 or 1." >&2; exit 1
  ;;
esac
export STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP
# The bundled installer still reads this legacy environment name.
DO_DECKY_PLUGINS_BACKUP_TO_DESKTOP="$STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP"
export DO_DECKY_PLUGINS_BACKUP_TO_DESKTOP
if [ -n "${CLEAR_DECKY_PLUGINS_BACKUP_FROM_DESKTOP+x}" ]; then
  export CLEAR_DECKY_PLUGINS_BACKUP_FROM_DESKTOP="$STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP"
fi

if prompt_yes_no "Update system packages and Flatpak apps/runtimes?" Y; then # --- prompt - Optional system upgrades ---
  STEAMOS_PACKAGE_UPDATE_PACMAN=1
  STEAMOS_PACKAGE_UPDATE_FLATPAK=1
else
  STEAMOS_PACKAGE_UPDATE_PACMAN=0
  STEAMOS_PACKAGE_UPDATE_FLATPAK=0
fi

# Resolve an explicit setting, a literal saved setting, then the detected hardware default.
steamos_usb_wake_default_found=0
if [ -f "$HOME/.bashrc" ]; then
  while IFS= read -r steamos_bashrc_line || [ -n "$steamos_bashrc_line" ]; do
    case "$steamos_bashrc_line" in
    STEAMOS_USB_WAKE_PROMPT_DEFAULT=0 | STEAMOS_USB_WAKE_PROMPT_DEFAULT=1)
      steamos_usb_wake_default_found=1
      steamos_usb_wake_saved_default="${steamos_bashrc_line##*=}"
      break
      ;;
    esac
  done < "$HOME/.bashrc"
fi
if [ -n "${STEAMOS_USB_WAKE_PROMPT_DEFAULT+x}" ]; then
  if is_truthy "$STEAMOS_USB_WAKE_PROMPT_DEFAULT"; then
    STEAMOS_USB_WAKE_PROMPT_DEFAULT=1
  else
    STEAMOS_USB_WAKE_PROMPT_DEFAULT=0
  fi
elif [ "$steamos_usb_wake_default_found" -eq 1 ]; then
  STEAMOS_USB_WAKE_PROMPT_DEFAULT="$steamos_usb_wake_saved_default"
elif [ "${is_system_desktop:-0}" = "1" ]; then
  STEAMOS_USB_WAKE_PROMPT_DEFAULT=1
else
  STEAMOS_USB_WAKE_PROMPT_DEFAULT=0
fi
if [ -f "$HOME/.bashrc" ] && [ "$steamos_usb_wake_default_found" -eq 0 ]; then
  if _backup_startup_file "$HOME/.bashrc" \
    && printf '\nSTEAMOS_USB_WAKE_PROMPT_DEFAULT=%s\n' "$STEAMOS_USB_WAKE_PROMPT_DEFAULT" >> "$HOME/.bashrc"; then
    steamos_usb_wake_default_found=1
  else
    printf '%s\n' ">>> USB wake prompt default: could not persist the setting in $HOME/.bashrc." >&2
  fi
fi
if prompt_yes_no "Enable wake-up for all supported USB devices (may cause accidental wake-ups)?" "$STEAMOS_USB_WAKE_PROMPT_DEFAULT"; then # --- prompt - USB wake-up ---
  STEAMOS_SETUP_USB_KEEP_AWAKE=1
else
  STEAMOS_SETUP_USB_KEEP_AWAKE=0
fi

# --- END - Initial setup choices ---

# --- BEGIN - Application folders ---
DESKTOP_FOLDER="$HOME/Desktop"
APPS_FOLDER="$HOME/Applications"
mkdir -p "$DESKTOP_FOLDER" "$APPS_FOLDER"

# --- END - Application folders ---

# --- BEGIN - Legacy AppImage migration ---
# Move only top-level legacy AppImages without overwriting destination files; remove only an empty legacy folder.
if [ -d "$HOME/Apps" ] && [ ! -L "$HOME/Apps" ]; then
  for legacy_appimage in "$HOME/Apps/"*.AppImage; do
    [ -f "$legacy_appimage" ] || continue
    appimage_destination="$APPS_FOLDER/${legacy_appimage##*/}"
    if [ -e "$appimage_destination" ] || [ -L "$appimage_destination" ]; then
      printf '>>> AppImage migration: destination exists; keeping legacy file: %s\n' "$legacy_appimage" >&2
      continue
    fi
    if ! mv -n "$legacy_appimage" "$appimage_destination"; then
      printf '>>> AppImage migration failed: %s\n' "$legacy_appimage" >&2
      exit 1
    fi
  done
  if ! rmdir "$HOME/Apps"; then
    printf '%s\n' ">>> AppImage migration: keeping ~/Apps; folder is not empty or could not be removed." >&2
  fi
fi

# --- END - Legacy AppImage migration ---

# --- BEGIN - Desktop launchers ---
# Check that a launcher is absent and, when required, its command is executable on PATH.
# Args: launcher path; optional command name. Returns success when the shortcut can be added.
function _should_add_desktop_shortcut() {
  local launcher="$1"
  local required_command="${2:-}"
  [ ! -e "$launcher" ] && [ ! -L "$launcher" ] || return 1
  [ -z "$required_command" ] || type -P "$required_command" > /dev/null 2>&1
}

# Write and make one Desktop launcher executable without replacing a concurrent or existing file.
# Args: launcher path and content lines. Returns nonzero when writing or chmod fails.
function _create_desktop_shortcut() {
  local launcher="$1"
  shift
  if ! (
    set -o noclobber
    printf '%s\n' "$@" > "$launcher"
  ); then
    printf '>>> Desktop launcher creation failed: %s\n' "$launcher" >&2
    return 1
  fi
  chmod +x "$launcher"
}

# No arguments. Returns success when EmuDeck's AppImage exists and its shortcut is absent.
function _should_add_shortcut_emudeck() {
  local desktop_folder="${DESKTOP_FOLDER:-$HOME/Desktop}"
  local applications_folder="${APPS_FOLDER:-$HOME/Applications}"
  _should_add_desktop_shortcut "$desktop_folder/EmuDeck.desktop" \
    && [ -f "$applications_folder/EmuDeck.AppImage" ]
}

# No arguments. Returns success when the Decky shortcut is absent.
function _should_add_shortcut_decky_installer() {
  _should_add_desktop_shortcut "${DESKTOP_FOLDER:-$HOME/Desktop}/decky_installer.desktop"
}

# No arguments. Returns success when arch-update exists and its Desktop shortcut is absent.
function _should_add_shortcut_cachy_update() {
  _should_add_desktop_shortcut "${DESKTOP_FOLDER:-$HOME/Desktop}/arch-update.desktop" arch-update
}

# No arguments. Returns success when steamos-session-select exists and its shortcut is absent.
function _should_add_shortcut_return_to_gaming_mode() {
  _should_add_desktop_shortcut "${DESKTOP_FOLDER:-$HOME/Desktop}/steamos-gamemode.desktop" steamos-session-select
}

# Create eligible Desktop launchers and leave every existing entry untouched.
# No arguments. Returns nonzero when a launcher cannot be created safely.
function _install_steamos_desktop_launchers() {
  local desktop_folder="${DESKTOP_FOLDER:-$HOME/Desktop}"
  local emudeck_launcher="$desktop_folder/EmuDeck.desktop"
  local decky_launcher="$desktop_folder/decky_installer.desktop"
  local cachy_update_launcher="$desktop_folder/arch-update.desktop"
  local gaming_mode_launcher="$desktop_folder/steamos-gamemode.desktop"

  mkdir -p "$desktop_folder" || return 1
  # Desktop Entry does not reliably expand "$HOME"; embed its current value, never a hardcoded username.
  if _should_add_shortcut_emudeck; then
    _create_desktop_shortcut "$emudeck_launcher" \
      '#!/usr/bin/env xdg-open' \
      '[Desktop Entry]' \
      '' \
      'Name=EmuDeck' \
      "Exec=$HOME/Applications/EmuDeck.AppImage" \
      "Icon=$HOME/.local/share/icons/emudeck/EmuDeck.png" \
      'Terminal=false' \
      'Type=Application' \
      'Categories=Game;' \
      'StartupNotify=false' || return 1
  fi

  if _should_add_shortcut_decky_installer; then
    _create_desktop_shortcut "$decky_launcher" \
      '#!/usr/bin/env xdg-open' \
      '[Desktop Entry]' \
      'Name=Install Decky' \
      'Exec=sh -c "rm -f /tmp/user_install_script.sh; if curl -S -s -L -O --output-dir /tmp/ --connect-timeout 60 https://github.com/SteamDeckHomebrew/decky-installer/releases/latest/download/user_install_script.sh; then bash /tmp/user_install_script.sh; else echo '\''Something went wrong, please report this if it is a bug'\''; read; fi"' \
      'Icon=steamdeck-gaming-return' \
      'Terminal=true' \
      'Type=Application' \
      'StartupNotify=false' || return 1
  fi

  if _should_add_shortcut_cachy_update; then
    _create_desktop_shortcut "$cachy_update_launcher" \
      '[Desktop Entry]' \
      'Name=Cachy-Update' \
      'Comment=An interactive update notifier & applier for CachyOS' \
      'Icon=cachy-update-blue' \
      'Type=Application' \
      'Terminal=true' \
      'Exec=arch-update' \
      'Categories=Utility' || return 1
  fi

  if _should_add_shortcut_return_to_gaming_mode; then
    _create_desktop_shortcut "$gaming_mode_launcher" \
      '[Desktop Entry]' \
      'Name=Return to Gaming Mode' \
      'Exec=steamos-session-select gamescope' \
      'Icon=steamdeck-gaming-return' \
      'Terminal=false' \
      'Type=Application' \
      'StartupNotify=false' || return 1
  fi
}
_install_steamos_desktop_launchers || exit 1

# --- END - Desktop launchers ---

# --- BEGIN - Zed background installation ---
# Install the official Linux bundle concurrently; join before Zed configuration and desktop registration.
(
  set -o pipefail
  curl -fsSL --connect-timeout 15 --max-time 120 https://zed.dev/install.sh | sh
) < /dev/null &
ZED_INSTALL_PID=$!

# --- END - Zed background installation ---

# --- BEGIN - Brave prerequisite ---
# Install or confirm Flatpak Brave before downloads and Steam shortcut setup.
# No arguments. Returns nonzero if Flatpak is missing or installation fails; installs the user-scoped app.
function _install_flatpak_brave_prerequisite() {
  printf '%s\n' ">>> Brave prerequisite: checking for Flatpak."
  if ! type -P flatpak > /dev/null; then
    printf '%s\n' ">>> Brave prerequisite failed: flatpak command is unavailable." >&2
    return 1
  fi
  printf '%s\n' ">>> Brave prerequisite: installing or confirming com.brave.Browser from Flathub for the desktop user."
  if ! _run_long_install "Flatpak Brave installation" flatpak install --user -y flathub com.brave.Browser; then
    printf '%s\n' ">>> Brave prerequisite failed: could not install com.brave.Browser." >&2
    return 1
  fi
  printf '%s\n' ">>> Brave prerequisite: ready for browser shortcut registration."
}

BRAVE_FLATPAK_READY=0
if _install_flatpak_brave_prerequisite; then
  BRAVE_FLATPAK_READY=1
else
  printf '%s\n' ">>> Flatpak Brave setup failed; continuing with the remaining SteamOS setup." >&2
fi

# --- END - Brave prerequisite ---

# EmuDeck installer staging runs through the required shared setup module.

# --- BEGIN - SponsorBlock config (vendor-verified export for the YouTube blocker) ---
printf '%s\n' ">>> Downloading SponsorBlock config to $DESKTOP_FOLDER/sponsporblock.json"
curl -fsSL "https://raw.githubusercontent.com/synle/bashrc/HEAD/assets/steamos/sponsporblock.json" \
  -o "$DESKTOP_FOLDER/sponsporblock.json"

# --- END - SponsorBlock config (vendor-verified export for the YouTube blocker) ---

# --- BEGIN - Decky Loader + plugins + CSS Loader themes ---
# --- BEGIN - Decky logging and plugin cleanup ---
STEAMOS_SHARED_RUN_LOG=""

# Write one Decky checkpoint to the SteamOS setup log.
# Args: diagnostic message. Returns success so logging failures do not mask installer status.
function _decky_debug() {
  printf '>>> Decky %s\n' "$*"
}

# Create the hourly shared-installer log in the centralized Desktop diagnostics folder.
# No arguments. Uses /dev/null if the log cannot be opened; setup logging remains active.
function _initialize_decky_debug_logs() {
  local log_hour="${STEAMOS_SETUP_STARTED:-$(date -u '+%Y%m%d-%H')}"
  if ! mkdir -p "$HOME/Desktop/debug-logs"; then
    _decky_debug "Could not create log folder: $HOME/Desktop/debug-logs"
    STEAMOS_SHARED_RUN_LOG=/dev/null
    return 0
  fi
  STEAMOS_SHARED_RUN_LOG="$HOME/Desktop/debug-logs/$log_hour-decky.txt"
  if ! (
    umask 077
    : >> "$STEAMOS_SHARED_RUN_LOG"
  ) || ! chmod 600 "$STEAMOS_SHARED_RUN_LOG"; then
    _decky_debug "Could not create the shared-installer log; terminal output remains captured by the setup log."
    STEAMOS_SHARED_RUN_LOG=/dev/null
    return 0
  fi
  _decky_debug "Shared installer log: $STEAMOS_SHARED_RUN_LOG"
  _decky_debug "SteamOS setup log: ${STEAMOS_SETUP_LOG:-unavailable}"
}

# Run the selected scripts and preserve the installer exit status through tee.
# Args: executable installer path and comma-separated selector string. Returns the installer status.
function _run_shared_installer_with_log() {
  local installer="$1" selectors="$2" status=0 had_errexit=0
  local -a pipeline_status=()
  _decky_debug "Launching shared installer with selectors=$selectors"
  case "$-" in *e*)
    had_errexit=1
    set +e
    ;;
  esac
  "$installer" --skip-prompt --files="$selectors" < /dev/null 2>&1 | command tee -a "$STEAMOS_SHARED_RUN_LOG"
  pipeline_status=("${PIPESTATUS[@]}")
  [ "$had_errexit" -eq 0 ] || set -e
  status="${pipeline_status[0]:-1}"
  _decky_debug "Shared installer exit=$status tee_exit=${pipeline_status[1]:-unknown}"
  return "$status"
}

# Report installed paths, Loader service state, and shared-installer logs before the final prompt.
# No arguments. Reads only Decky paths and diagnostics; does not change installed state.
function _decky_final_diagnostics() {
  local path found=0 loader_version service_state journal_output journal_status line
  _decky_debug "Final Decky inspection begins; HOME=$HOME"

  for path in \
    "$HOME/homebrew/services/PluginLoader" \
    "$HOME/homebrew/services/.loader.version" \
    "$HOME/homebrew/plugins/HueSync" \
    "$HOME/homebrew/plugins/volume-boost" \
    "$HOME/homebrew/plugins/DeckyPlumber" \
    "$HOME/homebrew/themes" \
    "$HOME/Desktop/decky"; do
    if [ -e "$path" ]; then
      _decky_debug "Path present: $path"
    else
      _decky_debug "Path missing: $path"
    fi
  done

  for path in "$HOME"/homebrew/plugins/*; do
    [ -d "$path" ] || continue
    _decky_debug "Installed plugin folder: $path"
  done
  for path in "$HOME"/homebrew/themes/*; do
    [ -d "$path" ] || continue
    _decky_debug "Installed theme folder: $path"
  done

  if [ -r "$HOME/homebrew/services/.loader.version" ]; then
    if declare -F print_action_summary > /dev/null; then
      print_action_summary "$HOME/homebrew/services/.loader.version" cat
    fi
    loader_version=$(command cat "$HOME/homebrew/services/.loader.version" 2>&1)
    _decky_debug "Loader version stamp: $loader_version"
  fi

  if type -P systemctl > /dev/null 2>&1; then
    if service_state=$(systemctl show --no-pager --property=ActiveState --property=SubState --property=MainPID plugin_loader.service 2>&1); then
      while IFS= read -r line; do _decky_debug "Loader service: $line"; done <<< "$service_state"
    else
      _decky_debug "Loader service query failed: $service_state"
    fi
  else
    _decky_debug "systemctl is unavailable; Loader service state was not queried."
  fi

  if type -P journalctl > /dev/null 2>&1; then
    if journal_output=$(journalctl -u plugin_loader.service --no-pager -n 100 2>&1); then
      journal_status=0
    else
      journal_status=$?
    fi
    _decky_debug "Loader journal exit=$journal_status lines follow."
    while IFS= read -r line; do _decky_debug "Loader journal: $line"; done <<< "$journal_output"
  else
    _decky_debug "journalctl is unavailable; Loader service logs were not queried."
  fi

  [ -f "$STEAMOS_SHARED_RUN_LOG" ] && [ "$STEAMOS_SHARED_RUN_LOG" != /dev/null ] && found=1
  if [ "$found" -eq 0 ]; then
    _decky_debug "No shared-installer output log was found."
  fi
  _decky_debug "Shared-installer output dump begins before the final prompt."

  if [ -f "$STEAMOS_SHARED_RUN_LOG" ] && [ "$STEAMOS_SHARED_RUN_LOG" != /dev/null ]; then
    _decky_debug "Dumping shared installer output: $STEAMOS_SHARED_RUN_LOG"
    if declare -F print_action_summary > /dev/null; then print_action_summary "$STEAMOS_SHARED_RUN_LOG" cat; fi
    command cat "$STEAMOS_SHARED_RUN_LOG"
  fi
  _decky_debug "Shared-installer output dump finished."
}

# Run a DeckyPlumber dependency command without allowing its failure to stop setup.
# Args: diagnostic label and command with arguments. Returns the command status for caller-side logging.
function _run_decky_optional_dependency() {
  local label="$1" status had_errexit=0
  local -a pipeline_status=()
  shift
  _decky_debug "Optional dependency starts: $label; command=$*"
  case "$-" in *e*)
    had_errexit=1
    set +e
    ;;
  esac
  "$@" < /dev/null 2>&1 | command tee -a "$STEAMOS_SHARED_RUN_LOG"
  pipeline_status=("${PIPESTATUS[@]}")
  [ "$had_errexit" -eq 0 ] || set -e
  status="${pipeline_status[0]:-1}"
  _decky_debug "Optional dependency ends: $label; command_exit=$status; tee_exit=${pipeline_status[1]:-unknown}"
  return "$status"
}

# Attempt DeckyPlumber's optional Python dependencies only after every selected Decky package is installed.
# No arguments. Returns success after logging failed dependency attempts; other plugins remain installed.
function _install_optional_decky_plumber_dependencies() {
  local plugin_folder="$HOME/homebrew/plugins/DeckyPlumber"
  _decky_debug "Optional DeckyPlumber dependencies begin after the Decky package batch."
  if [ ! -d "$plugin_folder" ]; then
    _decky_debug "DeckyPlumber folder is absent; skipping python-pip, python-yaml, and plugin-local pyyaml."
    return 0
  fi
  if ! _run_decky_optional_dependency "python-pip system package" sudo pacman -S --needed --noconfirm python-pip; then
    _decky_debug "python-pip installation failed; continuing to other optional dependency attempts."
  fi
  if ! _run_decky_optional_dependency "python-yaml system package" sudo pacman -S --needed --noconfirm python-yaml; then
    _decky_debug "python-yaml installation failed; continuing to the plugin-local attempt."
  fi
  if ! _run_decky_optional_dependency "DeckyPlumber plugin-local pyyaml" sudo python3 -m pip install --target "$plugin_folder" pyyaml; then
    _decky_debug "Plugin-local pyyaml installation failed; continuing with the remaining SteamOS setup."
  fi
  _decky_debug "Optional DeckyPlumber dependency attempts finished; Decky package state remains unchanged."
  return 0
}
# Clear only top-level plugin entries after explicit confirmation; themes remain untouched.
# No arguments. Returns nonzero if the plugin folder is unsafe or any entry cannot be removed.
function _clear_decky_plugins() {
  local plugins_folder="$HOME/homebrew/plugins" entry
  if [ -L "$HOME/homebrew" ] || [ -L "$plugins_folder" ]; then
    printf '%s\n' ">>> Decky plugin clear refused: homebrew or plugins folder is a symlink." >&2
    return 1
  fi
  if [ ! -d "$plugins_folder" ]; then
    printf '%s\n' ">>> Decky plugin folder is absent; nothing to clear."
    return 0
  fi
  for entry in "$plugins_folder"/* "$plugins_folder"/.[!.]* "$plugins_folder"/..?*; do
    [ -e "$entry" ] || [ -L "$entry" ] || continue
    if ! command rm -rf -- "$entry"; then
      printf '%s\n' ">>> Decky plugin clear failed at: $entry" >&2
      return 1
    fi
  done
  printf '%s\n' ">>> Decky plugin folders cleared."
}
# Clear requested Desktop archives and remove an empty folder when no export will recreate it.
# No arguments. Returns nonzero if the backup folder is unsafe or required cleanup fails.
function _prepare_decky_plugins_backup_from_desktop() {
  local archive_root="$HOME/Desktop/decky" entry has_entries=0
  if [ "$STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP" -eq 0 ] && [ "$STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP" -eq 1 ]; then
    return 0
  fi
  if [ -L "$HOME/Desktop" ] || [ -L "$archive_root" ]; then
    printf '%s\n' ">>> Decky Desktop backup preparation refused: Desktop or decky folder is a symlink." >&2
    return 1
  fi
  if [ "$STEAMOS_DECKY_CLEAR_DESKTOP_BACKUP" -eq 1 ] && [ -d "$archive_root" ]; then
    for entry in "$archive_root"/* "$archive_root"/.[!.]* "$archive_root"/..?*; do
      [ -e "$entry" ] || [ -L "$entry" ] || continue
      if ! command rm -rf -- "$entry"; then
        printf '%s\n' ">>> Decky Desktop backup clear failed at: $entry" >&2
        return 1
      fi
    done
    printf '%s\n' ">>> Decky Desktop backup entries cleared."
  fi
  if [ "$STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP" -eq 0 ] && [ -d "$archive_root" ]; then
    for entry in "$archive_root"/* "$archive_root"/.[!.]* "$archive_root"/..?*; do
      if [ -e "$entry" ] || [ -L "$entry" ]; then
        has_entries=1
        break
      fi
    done
    if [ "$has_entries" -eq 0 ] && ! rmdir -- "$archive_root"; then
      printf '%s\n' ">>> Decky Desktop backup folder is empty but could not be removed: $archive_root" >&2
      return 1
    fi
  fi
}
# --- END - Decky logging and plugin cleanup ---

# Download the shared installer once, stage required EmuDeck, then run optional selected scripts.
# No arguments. Returns nonzero on required EmuDeck staging or optional bundle failure.
function _run_steamos_shared_installer() {
  local installer_folder status=0 download_bytes selectors emudeck_selector
  STEAMOS_REQUIRED_EMUDECK_FAILED=0
  emudeck_selector="software/scripts/cachyos/emudeck.sh"
  selectors="url-porter,skippy-ff,software/scripts/advanced/lsp/zed.js,software/scripts/advanced/zed.js,software/scripts/advanced/ghostty.js,tmux,vim-config,vim-jetpack,systemd-resolved-dns.su.js"
  if [ "$STEAMOS_DECKY_SETUP_ENABLED" -eq 1 ]; then
    _initialize_decky_debug_logs
    selectors="$selectors,~refresh-source.standalone.js,software/scripts/decky-and-css-loader.standalone.js"
    _decky_debug "Decky installation runs after the other selected scripts; Desktop archive export=$STEAMOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP."
  fi

  printf '%s\n' ">>> Downloading the shared SteamOS installer once."
  if ! installer_folder=$(mktemp -d); then
    STEAMOS_REQUIRED_EMUDECK_FAILED=1
    printf '%s\n' '>>> Required EmuDeck setup stopped: could not create a temporary installer folder.' >&2
    return 1
  fi
  if curl -fsSL --connect-timeout 15 --max-time 120 \
    "https://github.com/synle/bashrc/releases/download/binary-cache/bashrc-installer__install-bashrc.sh" \
    -o "$installer_folder/run" \
    && chmod +x "$installer_folder/run"; then
    download_bytes=$(wc -c < "$installer_folder/run")
    printf '>>> Shared installer downloaded: %s bytes.\n' "$download_bytes"
    if "$installer_folder/run" --skip-prompt --files="$emudeck_selector" < /dev/null; then
      printf '%s\n' '>>> Required EmuDeck installer staging completed.'
    else
      status=$?
      STEAMOS_REQUIRED_EMUDECK_FAILED=1
      printf '>>> Required EmuDeck staging failed (status %s).\n' "$status" >&2
    fi
    if [ "$STEAMOS_REQUIRED_EMUDECK_FAILED" -eq 0 ]; then
      if [ "$STEAMOS_DECKY_SETUP_ENABLED" -eq 1 ]; then
        if _run_shared_installer_with_log "$installer_folder/run" "$selectors"; then
          status=0
        else
          status=$?
        fi
      elif "$installer_folder/run" --skip-prompt --files="$selectors" < /dev/null; then
        status=0
      else
        status=$?
      fi
    fi
  else
    status=$?
    STEAMOS_REQUIRED_EMUDECK_FAILED=1
    printf '>>> Shared installer download or executable preparation failed (status %s).\n' "$status" >&2
    [ "$STEAMOS_DECKY_SETUP_ENABLED" -eq 1 ] && _decky_debug "Shared installer download failed; status=$status"
  fi

  rm -f "$installer_folder/run"
  rmdir "$installer_folder"
  [ "$STEAMOS_DECKY_SETUP_ENABLED" -eq 1 ] && _decky_debug "Shared installer finished; exit=$status"
  return "$status"
}
# --- END - Decky Loader + plugins + CSS Loader themes ---

# --- BEGIN - Steam shortcuts ---
# Locate the single local Steam account's shortcut file.
# Prints path; returns nonzero if the account cannot be identified safely.
function _steam_shortcuts_file() {
  local steam_userdata account_folder
  local -a accounts=()

  steam_userdata="$HOME/.steam/steam/userdata"
  if [ ! -d "$steam_userdata" ]; then
    steam_userdata="$HOME/.local/share/Steam/userdata"
  fi
  if [ ! -d "$steam_userdata" ]; then
    printf '%s\n' ">>> Steam: userdata not found. Sign in to Steam first." >&2
    return 1
  fi
  for account_folder in "$steam_userdata"/[0-9]*; do
    [ -d "$account_folder/config" ] && accounts+=("$account_folder")
  done
  if [ "${#accounts[@]}" -ne 1 ]; then
    (
      set -- ">>> Steam: expected one Steam account in $steam_userdata, found ${#accounts[@]}."
      IFS=' '
      printf '%s\n' "$*"
    ) >&2
    return 1
  fi
  [ "${DEBUG:-}" != 1 ] || printf '%s\n' "[DEBUG] Steam shortcuts: account ${accounts[0]##*/}; userdata $steam_userdata" >&2
  printf '%s\n' "${accounts[0]}/config/shortcuts.vdf"
}

# Remove every non-Steam shortcut for the active account after backing up its VDF.
# Prints removed names and an exact restore command; refuses to run while Steam is open.
function _clear_user_steam_shortcuts() {
  local shortcuts desktop_folder="${1:-$HOME/Desktop}"
  if pgrep -x steam > /dev/null 2>&1; then
    printf '%s\n' ">>> Steam cleanup: close Steam completely before clearing shortcuts." >&2
    return 1
  fi
  if ! shortcuts=$(_steam_shortcuts_file); then
    return 1
  fi
  if [ -L "$shortcuts" ] || { [ -e "$shortcuts" ] && [ ! -f "$shortcuts" ]; }; then
    printf '%s\n' ">>> Steam cleanup: refusing non-regular shortcuts file: $shortcuts" >&2
    return 1
  fi
  if [ ! -e "$shortcuts" ]; then
    printf '%s\n' ">>> Steam cleanup: no user-defined non-Steam shortcuts found; nothing removed."
    return 0
  fi
  mkdir -p "$desktop_folder" || return 1
  python3 - "$shortcuts" "$desktop_folder" << 'PY'
import json
import os
import shlex
import stat
import sys
import tempfile
from datetime import datetime

path, desktop_folder = sys.argv[1:]

def parse(data):
    offset = 0

    def read(size):
        nonlocal offset
        if offset + size > len(data):
            raise ValueError("truncated VDF")
        value = data[offset:offset + size]
        offset += size
        return value

    def string():
        nonlocal offset
        end = data.find(b"\0", offset)
        if end < 0:
            raise ValueError("unterminated VDF string")
        value = data[offset:end].decode("utf-8")
        offset = end + 1
        return value

    def fields():
        nonlocal offset
        result = {}
        while True:
            kind = read(1)[0]
            if kind == 8:
                return result
            key = string()
            if key in result:
                raise ValueError("duplicate VDF field")
            if kind == 0:
                value = fields()
            elif kind == 1:
                value = string()
            elif kind == 5:
                start = offset
                end = start
                while end + 1 < len(data) and data[end:end + 2] != b"\0\0":
                    end += 2
                if end + 1 >= len(data):
                    raise ValueError("unterminated VDF wide string")
                value = data[start:end].decode("utf-16-le")
                offset = end + 2
            elif kind in (2, 3, 4, 6):
                value = read(4)
            elif kind in (7, 9, 10):
                value = read(8)
            else:
                raise ValueError(f"unsupported VDF field type: {kind}")
            result[key] = value

    root = fields()
    if offset != len(data) or set(root) != {"shortcuts"} or not isinstance(root["shortcuts"], dict):
        raise ValueError("invalid shortcuts.vdf root")
    shortcuts = root["shortcuts"]
    names = []
    for key, shortcut in shortcuts.items():
        if not key.isdigit() or not isinstance(shortcut, dict):
            raise ValueError("invalid shortcut entry")
        name = shortcut.get("AppName", shortcut.get("appname", ""))
        if not isinstance(name, str):
            raise ValueError("invalid shortcut name")
        names.append(name or "(unnamed shortcut)")
    return names

try:
    with open(path, "rb") as source:
        original = source.read()
    names = parse(original)
    if not names:
        print(">>> Steam cleanup: no user-defined non-Steam shortcuts found; nothing removed.")
        sys.exit(0)
    if os.path.islink(path):
        raise ValueError("shortcuts.vdf became a symlink")
    with open(path, "rb") as current:
        if current.read() != original:
            raise ValueError("shortcuts changed during cleanup")
    mode = stat.S_IMODE(os.stat(path).st_mode)
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
    backup = os.path.join(desktop_folder, f"shortcuts.vdf.bak_{timestamp}")
    backup_fd = os.open(backup, os.O_WRONLY | os.O_CREAT | os.O_EXCL, mode)
    with os.fdopen(backup_fd, "wb") as output:
        output.write(original)
        output.flush()
        os.fsync(output.fileno())
    os.chmod(backup, mode)
    restore_script = backup + ".restore.sh"
    restore_contents = (
        "#!/usr/bin/env bash\n"
        "# Restore Steam non-Steam shortcuts. Exit Steam before running this file.\n"
        "set -e\n"
        "if pgrep -x steam >/dev/null 2>&1; then\n"
        '  echo ">>> Steam is running. Exit Steam completely, then re-run this restore script." >&2\n'
        "  exit 1\n"
        "fi\n"
        f"cp -- {shlex.quote(backup)} {shlex.quote(path)}\n"
        'echo ">>> Restored Steam shortcuts. Restart Steam to reload the library."\n'
    )
    restore_fd = os.open(restore_script, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o700)
    with os.fdopen(restore_fd, "w", encoding="utf-8") as output:
        output.write(restore_contents)
        output.flush()
        os.fsync(output.fileno())
    folder = os.path.dirname(path)
    staged_fd, staged = tempfile.mkstemp(prefix=".shortcuts-clear-", dir=folder)
    try:
        with os.fdopen(staged_fd, "wb") as output:
            output.write(b"\0shortcuts\0\x08\x08")
            output.flush()
            os.fsync(output.fileno())
        os.chmod(staged, mode)
        os.replace(staged, path)
    finally:
        if os.path.exists(staged):
            os.unlink(staged)
    print(f">>> Steam cleanup: removed {len(names)} non-Steam shortcut(s) from {path}:")
    for name in names:
        print(f"  - {json.dumps(name, ensure_ascii=False)}")
    print(f">>> Steam cleanup backup: {backup}")
    print(f">>> Restore instructions: {restore_script}")
    print(f">>> To restore: close Steam, then run: bash {restore_script}")
    print(">>> Restart Steam after restoring the backup.")
except (OSError, UnicodeError, ValueError) as error:
    print(f">>> Steam cleanup: could not clear shortcuts: {error}", file=sys.stderr)
    sys.exit(1)
PY
}

if [ "$STEAMOS_CLEAR_USER_STEAM_SHORTCUTS" -eq 1 ]; then
  if ! _clear_user_steam_shortcuts "$HOME/Desktop"; then
    printf '%s\n' ">>> Steam shortcut cleanup failed; continuing without clearing shortcuts." >&2
    STEAMOS_CLEAR_USER_STEAM_SHORTCUTS=0
  fi
fi

shared_installer_failed=0

# Check local Steam shortcuts by exact executable or title without modifying them.
# $1: "path" or "title"; $2: exact value. Returns 0 for found, 1 for absent, 2 on error.
function _steam_shortcut_exists() {
  local mode="$1" target="$2" shortcuts

  if ! shortcuts=$(_steam_shortcuts_file); then
    return 2
  fi
  [ "${DEBUG:-}" != 1 ] || printf '%s\n' "[DEBUG] Steam shortcuts: checking $mode match in $shortcuts" >&2
  if [ -e "$shortcuts" ] && [ ! -f "$shortcuts" ]; then
    printf '%s\n' ">>> Steam: shortcut data is not a regular file: $shortcuts" >&2
    return 2
  fi
  if [ ! -e "$shortcuts" ]; then
    [ "${DEBUG:-}" != 1 ] || printf '%s\n' "[DEBUG] Steam shortcuts: no shortcuts.vdf yet" >&2
    return 1
  fi
  if ! type -P python3 > /dev/null; then
    printf '%s\n' ">>> Steam: python3 required to inspect shortcuts.vdf." >&2
    return 2
  fi
  DEBUG="${DEBUG:-}" python3 - "$shortcuts" "$mode" "$target" << 'PY'
import os
import sys

try:
    with open(sys.argv[1], "rb") as shortcuts_file:
        data = shortcuts_file.read()
    offset = 0

    def read_bytes(size):
        global offset
        if offset + size > len(data):
            raise ValueError("truncated Steam shortcut data")
        result = data[offset:offset + size]
        offset += size
        return result

    def read_string():
        global offset
        end = data.find(b"\0", offset)
        if end < 0:
            raise ValueError("unterminated Steam shortcut string")
        value = data[offset:end].decode("utf-8")
        offset = end + 1
        return value

    def read_object():
        entries = {}
        while True:
            kind = read_bytes(1)[0]
            if kind == 8:
                return entries
            key = read_string()
            if kind == 0:
                value = read_object()
            elif kind == 1:
                value = read_string()
            elif kind in (2, 3, 4, 6):
                value = read_bytes(4)
            elif kind in (7, 10):
                value = read_bytes(8)
            else:
                raise ValueError("unsupported Steam shortcut field type")
            entries[key] = value

    root = read_object()
    if offset != len(data) or "shortcuts" not in root or not isinstance(root["shortcuts"], dict):
        raise ValueError("invalid Steam shortcut structure")
    mode, target = sys.argv[2:4]
    if os.environ.get("DEBUG") == "1":
        print(f"[DEBUG] Steam shortcuts: parsed {len(root['shortcuts'])} entries for {mode} lookup", file=sys.stderr)
    if mode not in ("path", "title"):
        raise ValueError("invalid shortcut lookup mode")
    for shortcut in root["shortcuts"].values():
        if not isinstance(shortcut, dict):
            raise ValueError("invalid Steam shortcut entry")
        executable = shortcut.get("Exe", shortcut.get("exe", ""))
        title = shortcut.get("AppName", shortcut.get("appname", ""))
        if not isinstance(executable, str) or not isinstance(title, str):
            raise ValueError("invalid Steam shortcut fields")
        if mode == "path" and executable.strip('"') == target:
            if os.environ.get("DEBUG") == "1":
                print("[DEBUG] Steam shortcuts: exact executable match", file=sys.stderr)
            sys.exit(0)
        if mode == "title" and title == target:
            if os.environ.get("DEBUG") == "1":
                print("[DEBUG] Steam shortcuts: exact title match", file=sys.stderr)
            sys.exit(0)
    if os.environ.get("DEBUG") == "1":
        print(f"[DEBUG] Steam shortcuts: no {mode} match", file=sys.stderr)
    sys.exit(1)
except (OSError, UnicodeError, ValueError) as error:
    print(f">>> Steam: cannot inspect shortcuts.vdf: {error}", file=sys.stderr)
    sys.exit(2)
PY
}

# Configure SteamTinkerLaunch to regenerate its path cache for the verified account.
# $1: numeric Steam account ID. Returns nonzero when its config cannot be updated safely.
function _configure_steamtinkerlaunch_account() {
  local account_id="$1" config_folder global_config staged_config

  if [[ ! "$account_id" =~ ^[0-9]+$ ]]; then
    printf '%s\n' ">>> Steam: refusing invalid Steam account ID: $account_id" >&2
    return 1
  fi
  config_folder="${XDG_CONFIG_HOME:-$HOME/.config}/steamtinkerlaunch"
  global_config="$config_folder/global.conf"
  if [ -e "$global_config" ] && { [ -L "$global_config" ] || [ ! -f "$global_config" ]; }; then
    printf '%s\n' ">>> Steam: SteamTinkerLaunch config is not a regular file: $global_config" >&2
    return 1
  fi
  mkdir -p "$config_folder" || return 1
  if ! grep -Fxq "STEAMUSERID=\"$account_id\"" "$global_config" 2> /dev/null; then
    if [ -f "$global_config" ]; then
      [ -f "$global_config.bak_original" ] || cp -p "$global_config" "$global_config.bak_original" || return 1
      cp -p "$global_config" "$global_config.bak_latest" || return 1
    fi
    staged_config=$(mktemp "$config_folder/.global.conf.XXXXXX") || return 1
    if [ -f "$global_config" ]; then
      grep -v '^STEAMUSERID=' "$global_config" > "$staged_config" || true
    fi
    printf 'STEAMUSERID="%s"\n' "$account_id" >> "$staged_config"
    mv "$staged_config" "$global_config" || return 1
  fi
  rm -f "/dev/shm/steamtinkerlaunch/steampaths.txt"
}

# Run SteamTinkerLaunch for the verified account after checking executable exists.
# Arguments: addnonsteamgame options including --exepath=<executable>.
# Returns 1 on preflight failure, otherwise the command's exit status; updates account config/cache.
# Logs phases, exit status, and elapsed seconds to stderr only with DEBUG=1, without dumping raw arguments.
function _steamtinkerlaunch_add() {
  local shortcuts account_folder account_id argument executable_path="" status started_seconds
  [ "${DEBUG:-}" != 1 ] || printf '%s\n' "[DEBUG] SteamTinkerLaunch add: validating executable" >&2
  for argument in "$@"; do
    case "$argument" in
    --exepath=*) executable_path=${argument#--exepath=} ;;
    esac
  done
  if [ -z "$executable_path" ] || [ ! -x "$executable_path" ]; then
    printf '%s\n' ">>> Steam: binary or AppImage path not found or not present: ${executable_path:-<missing --exepath>}" >&2
    return 1
  fi

  [ "${DEBUG:-}" != 1 ] || printf '%s\n' "[DEBUG] SteamTinkerLaunch add: resolving Steam account" >&2
  if ! shortcuts=$(_steam_shortcuts_file); then
    printf '%s\n' ">>> SteamTinkerLaunch add: account resolution failed; command not started" >&2
    return 1
  fi
  account_folder=${shortcuts%/config/shortcuts.vdf}
  account_id=${account_folder##*/}
  [ "${DEBUG:-}" != 1 ] || printf '%s\n' "[DEBUG] SteamTinkerLaunch add: preparing account config and refreshing path cache" >&2
  if ! _configure_steamtinkerlaunch_account "$account_id"; then
    printf '%s\n' ">>> SteamTinkerLaunch add: account config or path-cache refresh failed; command not started" >&2
    return 1
  fi
  [ "${DEBUG:-}" != 1 ] || printf '%s\n' "[DEBUG] SteamTinkerLaunch add: starting addnonsteamgame; command output follows" >&2
  started_seconds=$SECONDS
  if steamtinkerlaunch addnonsteamgame "$@"; then
    status=0
  else
    status=$?
  fi
  [ "${DEBUG:-}" != 1 ] || printf '[DEBUG] SteamTinkerLaunch add: command finished; exit status %s; elapsed %ss\n' "$status" "$((SECONDS - started_seconds))" >&2
  return "$status"
}

# Update one same-name shortcut while preserving unrelated Steam metadata.
# Arguments: title, executable, start directory, launch options. Returns nonzero on unsafe update.
function _steam_shortcut_update_by_name() {
  local title="$1" executable="$2" startdir="${3:-}" launchoptions="${4:-}" shortcuts
  if ! shortcuts=$(_steam_shortcuts_file) || [ -L "$shortcuts" ] || [ ! -f "$shortcuts" ]; then
    printf '%s\n' ">>> Steam: cannot update $title; regular shortcuts.vdf required." >&2
    return 1
  fi
  python3 - "$shortcuts" "$title" "$executable" "$startdir" "$launchoptions" << 'PY'
import os
import stat
import sys
import tempfile

path, title, executable, startdir, launchoptions = sys.argv[1:]
updates = {"Exe": f'"{executable}"'}
if startdir:
    updates["StartDir"] = f'"{startdir}"'
if launchoptions:
    updates["LaunchOptions"] = launchoptions

def parse(data):
    offset = 0

    def read(size):
        nonlocal offset
        if offset + size > len(data):
            raise ValueError("truncated VDF")
        value = data[offset:offset + size]
        offset += size
        return value

    def string():
        nonlocal offset
        end = data.find(b"\0", offset)
        if end < 0:
            raise ValueError("unterminated VDF string")
        value = data[offset:end].decode("utf-8")
        start = offset
        offset = end + 1
        return value, start, end

    def fields():
        nonlocal offset
        result = {}
        while True:
            kind = read(1)[0]
            if kind == 8:
                return result, offset - 1
            key, _, _ = string()
            if key in result:
                raise ValueError("duplicate VDF field")
            if kind == 0:
                value, end = fields()
                result[key] = {"kind": kind, "value": value, "end": end}
            elif kind == 1:
                value, start, end = string()
                result[key] = {"kind": kind, "value": value, "start": start, "end": end}
            elif kind == 5:
                end = offset
                while end + 1 < len(data) and data[end:end + 2] != b"\0\0":
                    end += 2
                if end + 1 >= len(data):
                    raise ValueError("unterminated VDF wide string")
                value = data[offset:end].decode("utf-16-le")
                offset = end + 2
                result[key] = {"kind": kind, "value": value}
            elif kind in (2, 3, 4, 6):
                result[key] = {"kind": kind, "value": read(4)}
            elif kind in (7, 9, 10):
                result[key] = {"kind": kind, "value": read(8)}
            else:
                raise ValueError(f"unsupported VDF field type: {kind}")

    if read(1) != b"\0" or string()[0] != "shortcuts":
        raise ValueError("unexpected VDF root")
    entries = []
    while offset < len(data) and data[offset] != 8:
        start = offset
        if read(1) != b"\0":
            raise ValueError("unexpected shortcut entry type")
        key, _, _ = string()
        shortcut_fields, end = fields()
        name = shortcut_fields.get("AppName", shortcut_fields.get("appname", {})).get("value", "")
        if not key.isdigit() or not isinstance(name, str):
            raise ValueError("invalid shortcut entry")
        entries.append({"name": name, "start": start, "end": offset, "fields_end": end, "fields": shortcut_fields})
    if read(2) != b"\x08\x08" or offset != len(data):
        raise ValueError("invalid VDF terminator")
    return entries

try:
    with open(path, "rb") as source:
        original = source.read()
    entries = parse(original)
    matches = [entry for entry in entries if entry["name"] == title]
    if not matches:
        raise ValueError("shortcut name disappeared before update")
    chosen = matches[0]
    already_current = len(matches) == 1
    for key, value in updates.items():
        field_name = next((name for name in chosen["fields"] if name.lower() == key.lower()), key)
        field = chosen["fields"].get(field_name)
        if field is None or field["kind"] != 1 or field["value"] != value:
            already_current = False
    if already_current:
        print(f">>> Steam: {title} already current.")
        sys.exit(0)
    if os.path.islink(path):
        raise ValueError("shortcuts.vdf became a symlink")
    with open(path, "rb") as source:
        if source.read() != original:
            raise ValueError("shortcuts changed during update")
    result = bytearray(b"\0shortcuts\0")
    index = 0
    for entry in entries:
        if entry["name"] == title and entry is not chosen:
            continue
        raw = bytearray(original[entry["start"]:entry["end"]])
        prefix_end = original.find(b"\0", entry["start"] + 1) + 1
        if entry is chosen:
            inserted = bytearray()
            edits = []
            for key, value in updates.items():
                field_name = next((name for name in entry["fields"] if name.lower() == key.lower()), key)
                field = entry["fields"].get(field_name)
                if field is None:
                    inserted.extend(b"\x01" + field_name.encode() + b"\0" + value.encode() + b"\0")
                elif field["kind"] != 1:
                    raise ValueError(f"{key} is not a string field")
                else:
                    edits.append((field["start"] - entry["start"], field["end"] - entry["start"], value.encode()))
            for start, end, value in sorted(edits, reverse=True):
                raw[start:end] = value
            if inserted:
                raw[entry["fields_end"] - entry["start"]:entry["fields_end"] - entry["start"]] = inserted
        old_prefix = original[entry["start"]:prefix_end]
        result.extend(b"\0" + str(index).encode() + b"\0" + raw[len(old_prefix):])
        index += 1
    result.extend(b"\x08\x08")
    parse(result)
    mode = stat.S_IMODE(os.stat(path).st_mode)
    backup_fd, backup = tempfile.mkstemp(prefix="shortcuts.vdf.backup.", dir=os.path.dirname(path))
    with os.fdopen(backup_fd, "wb") as backup_file:
        backup_file.write(original)
        backup_file.flush()
        os.fsync(backup_file.fileno())
    os.chmod(backup, mode)
    fd, staged = tempfile.mkstemp(prefix=".shortcuts-update-", dir=os.path.dirname(path))
    try:
        with os.fdopen(fd, "wb") as output:
            output.write(result)
            output.flush()
            os.fsync(output.fileno())
        os.chmod(staged, mode)
        os.replace(staged, path)
    finally:
        if os.path.exists(staged):
            os.unlink(staged)
    print(f">>> Steam: updated {title}; removed {len(matches) - 1} same-name duplicate(s). Backup: {backup}")
except (OSError, UnicodeError, ValueError) as error:
    print(f">>> Steam: could not update {title}: {error}", file=sys.stderr)
    sys.exit(1)
PY
}

# Add or refresh a native app shortcut by app name.
# $1: label; $2: absolute executable; $3: optional comma-separated Steam collections.
# $4: optional registered exepath (defaults to $2); $5: optional start directory.
# Returns nonzero when shortcut inspection or registration fails.
function _add_steam_shortcut() {
  local name="$1" executable="$2" collections="${3:-}" registered_exepath="${4:-$2}" startdir="${5:-}" launchoptions="${6:-}" status
  local -a shortcut_args=()

  [ "${DEBUG:-}" != 1 ] || printf '%s\n' "[DEBUG] Steam add: $name; executable $executable; registered $registered_exepath; collections ${collections:-none}"
  if [[ "$executable" == *.AppImage ]] && [ -f "$executable" ] && [ ! -x "$executable" ]; then
    printf '%s\n' ">>> Steam: making $name AppImage executable: $executable"
    if ! chmod +x "$executable"; then
      printf '%s\n' ">>> Steam: skipping $name; could not make AppImage executable."
      return 1
    fi
  fi
  if [ ! -x "$executable" ]; then
    printf '%s\n' ">>> Steam: binary or AppImage path not found or not present: $executable"
    return 1
  fi
  _steam_shortcut_exists title "$name"
  status=$?
  [ "${DEBUG:-}" != 1 ] || printf '%s\n' "[DEBUG] Steam add: $name title lookup status $status"
  if [ "$status" -eq 0 ]; then
    if pgrep -x steam > /dev/null 2>&1; then
      printf '%s\n' ">>> Steam: skipping $name; exit Steam before updating shortcuts, then re-run setup."
      return 1
    fi
    _steam_shortcut_update_by_name "$name" "$registered_exepath" "$startdir" "$launchoptions"
    return $?
  fi
  if [ "$status" -ne 1 ]; then
    printf '%s\n' ">>> Steam: skipping $name; cannot safely check existing shortcuts."
    return 1
  fi
  if ! type -P steamtinkerlaunch > /dev/null; then
    printf '%s\n' ">>> Steam: skipping $name; install SteamTinkerLaunch via ProtonUp-Qt, then re-run setup."
    return 1
  fi
  if pgrep -x steam > /dev/null 2>&1; then
    printf '%s\n' ">>> Steam: skipping $name; exit Steam before adding shortcuts, then re-run setup."
    return 1
  fi
  [ "${DEBUG:-}" != 1 ] || printf '%s\n' "[DEBUG] Steam add: $name prerequisites passed; invoking SteamTinkerLaunch"
  if [ -n "$startdir" ]; then
    shortcut_args+=("--startdir=$startdir")
  fi
  if [ -n "$launchoptions" ]; then
    shortcut_args+=("--launchoptions=$launchoptions")
  fi
  if [ -n "$collections" ]; then
    printf '%s\n' ">>> Steam: adding $name ($registered_exepath) to collections: $collections"
    shortcut_args+=("--tags=$collections")
  else
    printf '%s\n' ">>> Steam: adding $name ($registered_exepath) without collections"
  fi
  if ! _steamtinkerlaunch_add --appname="$name" --exepath="$registered_exepath" "${shortcut_args[@]}"; then
    printf '%s\n' ">>> Steam: failed to add $name; check SteamTinkerLaunch output."
    return 1
  fi
  if ! _steam_shortcut_exists path "$registered_exepath"; then
    printf '%s\n' ">>> Steam: failed to add $name; SteamTinkerLaunch returned success but shortcut is absent."
    return 1
  fi
  printf '%s\n' ">>> Steam: added $name. Restart Steam to see it in the library."
}

# Add or refresh a Brave site as a Steam tile, deduplicating by exact shortcut title.
# $1: Steam title; $2: HTTP or HTTPS URL. Trailing slashes are stripped before opening the site in kiosk mode.
# Uses X11 and disables smooth scrolling for Brave-backed tiles only; native shortcuts are unchanged.
# Returns nonzero if inspection or registration fails; writes shortcuts.vdf on registration or update.
function _add_url_steam_shortcut() {
  local title="$1" url="$2" flatpak_executable launchoptions status

  [ "${DEBUG:-}" != 1 ] || printf '%s\n' "[DEBUG] Steam URL add: $title; checking existing title"
  if [ -z "$title" ] || [[ "$url" != http://* && "$url" != https://* ]]; then
    printf '%s\n' ">>> Steam: skipping URL shortcut; title and HTTP or HTTPS URL required."
    return 1
  fi
  while [[ "$url" == */ ]]; do
    url=${url%/}
  done
  flatpak_executable=$(type -P flatpak)
  if [ -z "$flatpak_executable" ]; then
    printf '%s\n' ">>> Steam: skipping $title; flatpak executable not found."
    return 1
  fi
  # --ozone-platform=x11: request X11/XWayland instead of native Wayland as a compatibility workaround for reported hangs.
  # --disable-smooth-scrolling: turn off scrolling animations as requested; no measured speedup is claimed.
  # --kiosk: keep fixed-site tiles fullscreen without browser chrome.
  # Keep GPU acceleration and sandbox defaults; verify playback and stability on the target SteamOS host.
  launchoptions="\"run\" \"--command=brave\" \"com.brave.Browser\" \"--ozone-platform=x11\" \"--disable-smooth-scrolling\" \"--kiosk\" \"$url\""
  _steam_shortcut_exists title "$title"
  status=$?
  [ "${DEBUG:-}" != 1 ] || printf '%s\n' "[DEBUG] Steam URL add: $title title lookup status $status"
  if [ "$status" -eq 0 ]; then
    if pgrep -x steam > /dev/null 2>&1; then
      printf '%s\n' ">>> Steam: skipping $title; exit Steam before updating shortcuts, then re-run setup."
      return 1
    fi
    _steam_shortcut_update_by_name "$title" "/usr/bin/flatpak" "/usr/bin/" "$launchoptions"
    return $?
  fi
  if [ "$status" -ne 1 ]; then
    printf '%s\n' ">>> Steam: skipping $title; cannot safely check existing shortcuts."
    return 1
  fi
  if ! type -P steamtinkerlaunch > /dev/null; then
    printf '%s\n' ">>> Steam: skipping $title; install SteamTinkerLaunch via ProtonUp-Qt, then re-run setup."
    return 1
  fi
  if pgrep -x steam > /dev/null 2>&1; then
    printf '%s\n' ">>> Steam: skipping $title; exit Steam before adding shortcuts, then re-run setup."
    return 1
  fi
  [ "${DEBUG:-}" != 1 ] || printf '%s\n' "[DEBUG] Steam URL add: $title prerequisites passed; Flatpak $flatpak_executable"
  printf '%s\n' ">>> Steam: adding $title in Brave ($url) to collections: Streaming,Apps"
  if ! _steamtinkerlaunch_add --appname="$title" --exepath="/usr/bin/flatpak" --startdir="/usr/bin/" \
    --launchoptions="$launchoptions" --tags="Streaming,Apps"; then
    printf '%s\n' ">>> Steam: failed to add $title; check SteamTinkerLaunch output."
    return 1
  fi
  if ! _steam_shortcut_exists title "$title"; then
    printf '%s\n' ">>> Steam: failed to add $title; SteamTinkerLaunch returned success but shortcut is absent."
    return 1
  fi
  printf '%s\n' ">>> Steam: added $title. Restart Steam to see it in the library."
}

# Replace all shortcuts with an exact title, then add the Brave Flatpak URL shortcut.
# $1: Steam title; $2: HTTP or HTTPS URL. Not called during automatic setup.
# Returns nonzero on failure. Backs up shortcuts.vdf and restores it if SteamTinkerLaunch fails to add.
function _upsert_url_steam_shortcut() {
  local title="$1" url="$2" shortcuts backup status

  [ "${DEBUG:-}" != 1 ] || printf '%s\n' "[DEBUG] Steam URL upsert: $title; preflight"
  if [ -z "$title" ] || [[ "$url" != http://* && "$url" != https://* ]]; then
    printf '%s\n' ">>> Steam: skipping URL shortcut; title and HTTP or HTTPS URL required."
    return 1
  fi
  if ! type -P steamtinkerlaunch > /dev/null; then
    printf '%s\n' ">>> Steam: skipping $title; SteamTinkerLaunch not installed."
    return 1
  fi
  if pgrep -x steam > /dev/null 2>&1; then
    printf '%s\n' ">>> Steam: skipping $title; exit Steam before replacing shortcuts."
    return 1
  fi
  if ! shortcuts=$(_steam_shortcuts_file) || [ -L "$shortcuts" ] || [ ! -f "$shortcuts" ]; then
    printf '%s\n' ">>> Steam: skipping $title; regular shortcuts.vdf required."
    return 1
  fi
  [ "${DEBUG:-}" != 1 ] || printf '%s\n' "[DEBUG] Steam URL upsert: $title; target $shortcuts"
  _steam_shortcut_exists title "$title"
  status=$?
  [ "${DEBUG:-}" != 1 ] || printf '%s\n' "[DEBUG] Steam URL upsert: $title title lookup status $status"
  if [ "$status" -eq 1 ]; then
    _add_url_steam_shortcut "$title" "$url"
    return $?
  fi
  if [ "$status" -ne 0 ]; then
    printf '%s\n' ">>> Steam: skipping $title; cannot safely inspect shortcuts."
    return 1
  fi
  backup=$(mktemp "${shortcuts}.backup.XXXXXX") || return 1
  [ "${DEBUG:-}" != 1 ] || printf '%s\n' "[DEBUG] Steam URL upsert: $title; backup $backup"
  if ! cp -p "$shortcuts" "$backup"; then
    printf '%s\n' ">>> Steam: failed to back up $shortcuts; skipping $title."
    return 1
  fi
  printf '%s\n' ">>> Steam: backing up shortcuts to $backup; replacing entries titled $title"
  if ! DEBUG="${DEBUG:-}" python3 - "$shortcuts" "$backup" "$title" << 'PY'
import os
import stat
import sys
import tempfile

path, backup, title = sys.argv[1:]

def parse(data):
    offset = 0

    def read(size):
        nonlocal offset
        if offset + size > len(data):
            raise ValueError("truncated VDF")
        value = data[offset:offset + size]
        offset += size
        return value

    def string():
        nonlocal offset
        end = data.find(b"\0", offset)
        if end < 0:
            raise ValueError("unterminated VDF string")
        value = data[offset:end].decode("utf-8")
        offset = end + 1
        return value

    def obj():
        fields = {}
        while True:
            kind = read(1)[0]
            if kind == 8:
                return fields
            key = string()
            if kind == 0:
                value = obj()
            elif kind == 1:
                value = string()
            elif kind in (2, 3, 4, 6):
                value = read(4)
            elif kind in (7, 10):
                value = read(8)
            else:
                raise ValueError("unsupported VDF field type")
            if key in fields:
                raise ValueError("duplicate VDF field")
            fields[key] = value

    if read(1) != b"\0" or string() != "shortcuts":
        raise ValueError("unexpected VDF root")
    entries = []
    while offset < len(data) and data[offset] != 8:
        start = offset
        if read(1) != b"\0":
            raise ValueError("unexpected VDF entry type")
        key = string()
        fields = obj()
        name = fields.get("AppName", fields.get("appname", ""))
        if not key.isdigit() or not isinstance(name, str):
            raise ValueError("invalid shortcut entry")
        entries.append((name, data[start:offset], key))
    if read(2) != b"\x08\x08" or offset != len(data):
        raise ValueError("invalid VDF terminator")
    return entries

try:
    with open(backup, "rb") as source:
        original = source.read()
    entries = parse(original)
    retained = [entry for entry in entries if entry[0] != title]
    if os.environ.get("DEBUG") == "1":
        print(f"[DEBUG] Steam URL upsert: parsed {len(entries)} entries; matching title count {len(entries) - len(retained)}")
    if len(retained) == len(entries):
        raise ValueError("title disappeared before replacement")
    # Keep the surviving entry bytes intact; renumber only the outer numeric keys.
    result = bytearray(b"\0shortcuts\0")
    for index, (_, raw, key) in enumerate(retained):
        old_prefix = b"\0" + key.encode() + b"\0"
        if not raw.startswith(old_prefix):
            raise ValueError("invalid entry boundary")
        result += b"\0" + str(index).encode() + b"\0" + raw[len(old_prefix):]
    result += b"\x08\x08"
    parse(result)
    if os.environ.get("DEBUG") == "1":
        print(f"[DEBUG] Steam URL upsert: validated {len(retained)} retained entries")
    if os.path.islink(path):
        raise ValueError("shortcut file became a symlink")
    with open(path, "rb") as source:
        if source.read() != original:
            raise ValueError("shortcuts changed during replacement")
    mode = stat.S_IMODE(os.stat(path).st_mode)
    fd, staged = tempfile.mkstemp(prefix=".shortcuts-upsert-", dir=os.path.dirname(path))
    try:
        with os.fdopen(fd, "wb") as output:
            output.write(result)
            output.flush()
            os.fsync(output.fileno())
        os.chmod(staged, mode)
        os.replace(staged, path)
    finally:
        if os.path.exists(staged):
            os.unlink(staged)
    print(f">>> Steam: removed {len(entries) - len(retained)} matching shortcut(s): {title}")
except (OSError, UnicodeError, ValueError) as error:
    print(f">>> Steam: could not replace {title}: {error}", file=sys.stderr)
    sys.exit(1)
PY
  then
    printf '%s\n' ">>> Steam: $title unchanged; backup at $backup"
    return 1
  fi
  if ! _add_url_steam_shortcut "$title" "$url"; then
    [ "${DEBUG:-}" != 1 ] || printf '%s\n' "[DEBUG] Steam URL upsert: $title add failed; restoring backup"
    printf '%s\n' ">>> Steam: re-add failed; restoring $shortcuts from $backup"
    cp -p "$backup" "$shortcuts" || printf '%s\n' ">>> Steam: restore failed; recover manually from $backup" >&2
    return 1
  fi
  printf '%s\n' ">>> Steam: replaced $title; previous shortcuts backed up at $backup"
}

# Install SteamTinkerLaunch runtime dependencies before invoking it.
function _install_steamtinkerlaunch_dependencies() {
  local binary yad_version yad_major yad_minor
  local -a missing=()

  for binary in xdotool xwininfo yad; do
    type -P "$binary" > /dev/null || missing+=("$binary")
  done
  if [ "${#missing[@]}" -gt 0 ]; then
    if ! type -P pacman > /dev/null; then
      printf '%s\n' ">>> SteamTinkerLaunch dependencies missing: ${missing[*]}"
      return 1
    fi
    printf '%s\n' ">>> Installing SteamTinkerLaunch dependencies: xdotool xorg-xwininfo yad"
    if ! _run_long_install "SteamTinkerLaunch dependencies" sudo pacman -S --needed --noconfirm xdotool xorg-xwininfo yad; then
      printf '%s\n' ">>> SteamTinkerLaunch dependency installation failed."
      return 1
    fi
  else
    printf '%s\n' ">>> SteamTinkerLaunch dependencies already installed"
  fi
  for binary in xdotool xwininfo yad; do
    if ! type -P "$binary" > /dev/null; then
      printf '%s\n' ">>> SteamTinkerLaunch dependency still missing after installation: $binary"
      return 1
    fi
  done
  yad_version=$(yad --version 2> /dev/null | awk '{print $1}')
  yad_major=${yad_version%%.*}
  yad_minor=${yad_version#*.}
  yad_minor=${yad_minor%%.*}
  if [[ "$yad_version" != *.* ]] || [[ ! "$yad_major" =~ ^[0-9]+$ ]] || [[ ! "$yad_minor" =~ ^[0-9]+$ ]] \
    || [ "$yad_major" -lt 7 ] || { [ "$yad_major" -eq 7 ] && [ "$yad_minor" -lt 2 ]; }; then
    printf '%s\n' ">>> SteamTinkerLaunch requires Yad 7.2 or newer; found ${yad_version:-unknown}."
    return 1
  fi
}

# Install SteamTinkerLaunch using its upstream Steam Deck layout when missing.
function _install_steamtinkerlaunch() {
  local install_folder="$HOME/stl/prefix" launcher="$HOME/.local/bin/steamtinkerlaunch"
  local staging_folder extracted_folders

  if type -P steamtinkerlaunch > /dev/null; then
    printf '%s\n' ">>> SteamTinkerLaunch already installed: $(type -P steamtinkerlaunch)"
    return 0
  fi
  if [ ! -x "$install_folder/steamtinkerlaunch" ]; then
    if [ -e "$install_folder" ]; then
      printf '%s\n' ">>> SteamTinkerLaunch install incomplete at $install_folder; move it aside and re-run setup."
      return 1
    fi
    staging_folder=$(mktemp -d) || return 1
    printf '%s\n' ">>> Installing SteamTinkerLaunch to $install_folder"
    if ! curl -fsSL "https://github.com/sonic2kk/steamtinkerlaunch/archive/refs/heads/master.tar.gz" \
      -o "$staging_folder/steamtinkerlaunch.tar.gz" \
      || ! tar -xzf "$staging_folder/steamtinkerlaunch.tar.gz" -C "$staging_folder"; then
      printf '%s\n' ">>> SteamTinkerLaunch download or extraction failed."
      rm -rf "$staging_folder"
      return 1
    fi
    extracted_folders=("$staging_folder"/steamtinkerlaunch-*)
    if [ "${#extracted_folders[@]}" -ne 1 ] || [ ! -d "${extracted_folders[0]}" ]; then
      printf '%s\n' ">>> SteamTinkerLaunch archive had an unexpected layout."
      rm -rf "$staging_folder"
      return 1
    fi
    mkdir -p "$HOME/stl"
    mv "${extracted_folders[0]}" "$install_folder"
    rm -rf "$staging_folder"
    chmod +x "$install_folder/steamtinkerlaunch"
    if ! (cd "$install_folder" && ./steamtinkerlaunch); then
      printf '%s\n' ">>> SteamTinkerLaunch initial setup failed."
      rm -rf "$install_folder"
      return 1
    fi
    if ! (cd "$install_folder" && ./steamtinkerlaunch compat add); then
      printf '%s\n' ">>> SteamTinkerLaunch compatibility-tool registration failed."
      rm -rf "$install_folder"
      return 1
    fi
  fi
  mkdir -p "$HOME/.local/bin"
  if [ -e "$launcher" ] && [ "$(readlink "$launcher" 2> /dev/null)" != "$install_folder/steamtinkerlaunch" ]; then
    printf '%s\n' ">>> SteamTinkerLaunch launcher already exists and is not managed by this setup: $launcher"
    return 1
  fi
  ln -sfn "$install_folder/steamtinkerlaunch" "$launcher"
  export PATH="$HOME/.local/bin:$PATH"
  printf '%s\n' ">>> SteamTinkerLaunch installed: $launcher"
}

if ! _install_steamtinkerlaunch_dependencies || ! _install_steamtinkerlaunch; then
  printf '%s\n' ">>> Steam shortcuts need SteamTinkerLaunch; fix installation output above and re-run setup."
fi

# --- END - Steam shortcuts ---

# --- BEGIN - Ghostty (AppImage) ---
# Pin the stable x86_64 release; rolling tip builds replace their versioned filenames.
GHOSTTY_VERSION="1.4.0"
if [ -s "$APPS_FOLDER/Ghostty.AppImage" ]; then
  printf '%s\n' ">>> Ghostty AppImage already present; skipping download."
else
  printf '%s\n' ">>> Downloading Ghostty AppImage to $APPS_FOLDER/Ghostty.AppImage"
  # Keep partial downloads outside the existing *.AppImage registration pass.
  if ghostty_download=$(mktemp "$APPS_FOLDER/.ghostty-download.XXXXXX"); then
    if ! curl -fsSL --connect-timeout 15 --max-time 120 \
      "https://github.com/pkgforge-dev/ghostty-appimage/releases/download/v$GHOSTTY_VERSION/Ghostty-$GHOSTTY_VERSION-x86_64.AppImage" \
      -o "$ghostty_download" || [ ! -s "$ghostty_download" ] || ! mv "$ghostty_download" "$APPS_FOLDER/Ghostty.AppImage"; then
      printf '%s\n' ">>> Ghostty AppImage download or preparation failed." >&2
    fi
    rm -f "$ghostty_download"
  else
    printf '%s\n' ">>> Ghostty AppImage download or preparation failed; could not create a temporary file." >&2
  fi
fi
if [ -s "$APPS_FOLDER/Ghostty.AppImage" ] && ! chmod a+x "$APPS_FOLDER/Ghostty.AppImage"; then
  printf '%s\n' ">>> Ghostty AppImage executable preparation failed." >&2
fi

# --- END - Ghostty (AppImage) ---

# --- BEGIN - Moonlight (AppImage) ---
MOONLIGHT_VERSION="6.2.0"
printf '%s\n' ">>> Downloading Moonlight AppImage to $APPS_FOLDER/Moonlight.AppImage"
if ! curl -fsSL "https://github.com/moonlight-stream/moonlight-qt/releases/download/v$MOONLIGHT_VERSION/Moonlight-$MOONLIGHT_VERSION-x86_64.AppImage" \
  -o "$APPS_FOLDER/Moonlight.AppImage"; then
  printf '%s\n' ">>> Moonlight AppImage download failed."
fi

# --- END - Moonlight (AppImage) ---

# --- BEGIN - ProtonUp-Qt (AppImage) ---
printf '%s\n' ">>> Downloading ProtonUp-Qt AppImage to $APPS_FOLDER/ProtonUp-Qt.AppImage"
if ! curl -fsSL "https://github.com/DavidoTek/ProtonUp-Qt/releases/download/v2.16.0/ProtonUp-Qt-2.16.0-x86_64.AppImage" \
  -o "$APPS_FOLDER/ProtonUp-Qt.AppImage"; then
  printf '%s\n' ">>> ProtonUp-Qt AppImage download failed."
fi

# --- END - ProtonUp-Qt (AppImage) ---

# --- BEGIN - Optional system upgrades ---
if [ "$STEAMOS_PACKAGE_UPDATE_PACMAN" -eq 1 ]; then
  printf '%s\n' ">>> Updating system (pacman -Syu)"
  _run_long_install "System upgrade" sudo pacman -Syu --noconfirm
else
  printf '%s\n' ">>> Skipped system upgrade: sudo pacman -Syu --noconfirm"
fi
# --- END - Optional system upgrades ---

# --- BEGIN - Optional Flatpak updates ---
if [ "$STEAMOS_PACKAGE_UPDATE_FLATPAK" -eq 1 ]; then
  _run_long_install "Flatpak update" flatpak update -y
else
  printf '%s\n' ">>> Skipped Flatpak update: flatpak update -y"
fi

# --- END - Optional Flatpak updates ---

# --- BEGIN - Brave and URL shortcuts (Flatpak prerequisite installed at startup) ---
if [ "$BRAVE_FLATPAK_READY" -eq 1 ] && type -P flatpak > /dev/null; then
  _add_url_steam_shortcut "Brave" "https://synle.github.io/fav/?tv"
  _add_url_steam_shortcut "Netflix" "https://www.netflix.com/"
  _add_url_steam_shortcut "Disney+" "https://www.disneyplus.com/"
  _add_url_steam_shortcut "Prime Video" "https://www.primevideo.com/"
  _add_url_steam_shortcut "Apple TV+" "https://tv.apple.com/"
  _add_url_steam_shortcut "Crunchyroll" "https://www.crunchyroll.com/"
  _add_url_steam_shortcut "YouTube" "https://www.youtube.com/"
  _add_url_steam_shortcut "Plex" "http://192.168.1.45:32400/web/index.html/"
else
  printf '%s\n' ">>> Steam: Brave shortcuts skipped; Flatpak Brave prerequisite is missing. Continuing setup." >&2
fi

# --- END - Brave and URL shortcuts (Flatpak prerequisite installed at startup) ---

# --- BEGIN - Browser Extensions + editors (via the synle/bashrc installer) ---
# Join the background install before the single shared installer configures Zed and Ghostty.
if ! wait "$ZED_INSTALL_PID"; then
  printf '%s\n' ">>> Zed installation failed; review installer output." >&2
fi
if [ -x "$HOME/.local/zed.app/bin/zed" ]; then
  mkdir -p "$HOME/.config/zed"
fi
if ! _prepare_decky_plugins_backup_from_desktop; then
  shared_installer_failed=1
  STEAMOS_DECKY_SETUP_ENABLED=0
  STEAMOS_DECKY_CLEAR_PLUGINS_DEPLOYED=0
fi
if [ "$STEAMOS_DECKY_CLEAR_PLUGINS_DEPLOYED" -eq 1 ] && ! _clear_decky_plugins; then
  shared_installer_failed=1
fi
# --- BEGIN - Required EmuDeck staging ---
# Run required EmuDeck staging before optional browser, editor, and Decky setup.
if ! _run_steamos_shared_installer; then
  shared_installer_failed=1
  if [ "${STEAMOS_REQUIRED_EMUDECK_FAILED:-0}" = 1 ]; then
    printf '%s\n' '>>> SteamOS setup stopped: required EmuDeck staging failed.' >&2
    exit 1
  fi
  printf '%s\n' ">>> Shared SteamOS installer failed; continuing with remaining setup steps." >&2
fi
# --- END - Required EmuDeck staging ---
if [ "$STEAMOS_DECKY_SETUP_ENABLED" -eq 1 ]; then
  _install_optional_decky_plumber_dependencies
fi

# --- END - Browser Extensions + editors (via the synle/bashrc installer) ---

# --- BEGIN - Syncthing ---
printf '%s\n' ">>> Syncthing: enabling systemd service for user $USER"
sudo systemctl enable --now syncthing@$USER.service 2> /dev/null || true
printf '%s\n' ">>> Syncthing: user systemd service status check"
systemctl --user enable --now syncthing.service 2> /dev/null || true
systemctl --user status syncthing.service --no-pager || true
printf '%s\n' ">>> Syncthing: enabling lingering for $USER (service runs without active session)"
sudo loginctl enable-linger --show-format '{{.Lingering}}' "$USER" 2> /dev/null || true
# --- END - Syncthing ---

# --- BEGIN - Remove Kate ---
if type -P pacman > /dev/null && pacman -Q kate > /dev/null 2>&1; then
  if ! _run_long_install "Kate removal" sudo pacman -R --noconfirm kate; then
    printf '%s\n' ">>> Kate removal failed; review package log." >&2
  fi
fi

# --- END - Remove Kate ---

# --- BEGIN - USB wake-up ---
# Install or refresh the USB wake unit and reload systemd without changing its enabled state.
# No arguments. Returns nonzero on missing prerequisites, backup, write, or reload failure.
# Backs up an existing unit before replacing /etc/systemd/system/usb-wake-all.service.
function _install_usb_wake_service() {
  local service_file="/etc/systemd/system/usb-wake-all.service"
  printf '%s\n' ">>> USB wake: checking systemd and the Linux USB device tree."
  if ! type -P systemctl > /dev/null || [ ! -d /sys/bus/usb/devices ]; then
    printf '%s\n' ">>> USB wake: systemd and the Linux USB device tree are required." >&2
    return 1
  fi
  # Keep the first pre-setup unit and the most recent unit for manual recovery.
  if [ -e "$service_file" ]; then
    if [ ! -e "${service_file}.bak_original" ]; then
      printf '%s\n' ">>> USB wake: saving the original unit to ${service_file}.bak_original."
      sudo cp -p "$service_file" "${service_file}.bak_original" || return 1
    fi
    printf '%s\n' ">>> USB wake: saving the current unit to ${service_file}.bak_latest."
    sudo cp -p "$service_file" "${service_file}.bak_latest" || return 1
  fi
  printf '%s\n' ">>> USB wake: writing $service_file; the service applies wake settings when started."
  # systemd needs $$ to pass literal dollar signs through to the shell.
  # The oneshot skips unsupported devices; later hotplug needs a service restart.
  if ! sudo tee "$service_file" > /dev/null << 'USB_WAKE_SERVICE'
[Unit]
Description=Enable wake-up for supported USB devices
After=systemd-udev-trigger.service

[Service]
Type=oneshot
# Only kernel-exposed wake controls are writable; log each attempted device for journalctl.
ExecStart=/bin/sh -c 'status=0; for device in /sys/bus/usb/devices/*/power/wakeup; do [ -e "$$device" ] || continue; printf "USB wake: enabling %s\\n" "$$device"; if ! printf "enabled\\n" > "$$device"; then printf "USB wake: failed to enable %s\\n" "$$device" >&2; status=1; fi; done; exit "$$status"'

[Install]
WantedBy=multi-user.target
USB_WAKE_SERVICE
  then
    return 1
  fi
  printf '%s\n' ">>> USB wake: reloading systemd to pick up the unit."
  sudo systemctl daemon-reload || return 1
}

# Keep the unit installed while applying the user's enable/disable choice.
if _install_usb_wake_service; then
  if [ "$STEAMOS_SETUP_USB_KEEP_AWAKE" -eq 1 ]; then
    printf '%s\n' ">>> USB wake: enabling the service now and at boot."
    USB_WAKE_SYSTEMD_ACTION=enable
  else
    printf '%s\n' ">>> USB wake: disabling the service now and at boot."
    USB_WAKE_SYSTEMD_ACTION=disable
  fi
  if sudo systemctl "$USB_WAKE_SYSTEMD_ACTION" --now usb-wake-all.service; then
    if [ "$STEAMOS_SETUP_USB_KEEP_AWAKE" -eq 1 ]; then
      printf '%s\n' ">>> USB wake: enabled now and at boot for devices exposing power/wakeup."
    else
      printf '%s\n' ">>> USB wake: disabled; the service file remains installed."
    fi
  else
    printf '%s\n' ">>> USB wake service $USB_WAKE_SYSTEMD_ACTION failed; review the output above. Continuing setup." >&2
  fi
else
  printf '%s\n' ">>> USB wake setup failed; review the output above. Continuing setup." >&2
fi

# --- END - USB wake-up ---

# --- BEGIN - Limine bootloader: set menu timeout + quiet boot ---
LIMINE_CONF="/boot/limine.conf"
if [ -f "$LIMINE_CONF" ]; then
  printf '%s\n' ">>> Limine config found: $LIMINE_CONF"

  # Normalize quiet boot directly below the first timeout entry.
  printf '%s\n' ">>> Limine: setting timeout to 2 with quiet boot"
  sudo awk -v timeout=2 '
		/^[[:space:]]*quiet:/ { next }
		!done && /^[[:space:]]*timeout:/ { print "timeout: " timeout; print "quiet: yes"; done = 1; next }
		{ print }
		END { if (!done) { print "timeout: " timeout; print "quiet: yes" } }
	' "$LIMINE_CONF" | sudo tee "$LIMINE_CONF.tmp" > /dev/null && sudo mv "$LIMINE_CONF.tmp" "$LIMINE_CONF"
fi

# --- END - Limine bootloader: set menu timeout + quiet boot ---

# --- BEGIN - Setting up the icons for SteamOS ---
_STEAM_ICONS_ARCHIVE=""
for _STEAM_ICONS_CANDIDATE in "$HOME/Desktop"/grid*.tar.gz; do
  [ -f "$_STEAM_ICONS_CANDIDATE" ] || continue
  if [ -z "$_STEAM_ICONS_ARCHIVE" ] || [ "$_STEAM_ICONS_CANDIDATE" -nt "$_STEAM_ICONS_ARCHIVE" ]; then
    _STEAM_ICONS_ARCHIVE="$_STEAM_ICONS_CANDIDATE"
  fi
done
_STEAM_ICONS_EXTRACT_DIR="$HOME/Desktop/grid"
_STEAM_ICONS_STEAM_PATTERN="$HOME/.local/share/Steam/userdata"

# Select by modification time, including the original grid.tar.gz without a timestamp.
if [ -n "$_STEAM_ICONS_ARCHIVE" ]; then
  printf '>>> Steam icons archive found: %s. Extracting...\n' "$_STEAM_ICONS_ARCHIVE"
  tar -xzf "$_STEAM_ICONS_ARCHIVE" -C "$HOME/Desktop/" || exit 1

  # 2. Check if the extracted 'grid' folder is present (nested inside)
  if [ -d "$_STEAM_ICONS_EXTRACT_DIR" ]; then
    printf '%s\n' ">>> Steam icons folder found. Checking Steam userdata paths..."

    # Check if any valid Steam config directories match the wildcard
    _STEAM_ICONS_MATCH_FOUND=false
    for _STEAM_ICONS_TARGET_DIR in "$_STEAM_ICONS_STEAM_PATTERN"/*/config; do
      if [ -d "$_STEAM_ICONS_TARGET_DIR" ]; then
        _STEAM_ICONS_MATCH_FOUND=true
        printf '%s\n' ">>> Copying grid files to: ${_STEAM_ICONS_TARGET_DIR}/grid"
        mkdir -p "$_STEAM_ICONS_TARGET_DIR/grid"
        cp -r "$_STEAM_ICONS_EXTRACT_DIR"/* "$_STEAM_ICONS_TARGET_DIR/grid/"
      fi
    done

    if [ "$_STEAM_ICONS_MATCH_FOUND" = false ]; then
      printf '%s\n' ">>> No matching Steam userdata config directories found. Skipping copy."
    fi

    # Keep the Desktop source for the dated backup below and later reruns.
  else
    printf '%s\n' ">>> Extracted directory ${_STEAM_ICONS_EXTRACT_DIR} does not exist. Skipping copy."
  fi
else
  printf '>>> No Steam icons archive matching %s/grid*.tar.gz. Skipping restore.\n' "$HOME/Desktop"
fi

# --- END - Setting up the icons for SteamOS ---

# --- BEGIN - Backing up the icons for SteamOS ---
if [ -d "$_STEAM_ICONS_EXTRACT_DIR" ]; then
  _STEAM_ICONS_BACKUP_BASE="$HOME/Desktop/grid-$(command date +%Y-%m-%d)"
  _STEAM_ICONS_BACKUP="$_STEAM_ICONS_BACKUP_BASE.tar.gz"
  _STEAM_ICONS_BACKUP_NUMBER=0
  while [ -e "$_STEAM_ICONS_BACKUP" ] || [ -L "$_STEAM_ICONS_BACKUP" ]; do
    _STEAM_ICONS_BACKUP_NUMBER=$((_STEAM_ICONS_BACKUP_NUMBER + 1))
    _STEAM_ICONS_BACKUP="$_STEAM_ICONS_BACKUP_BASE-$_STEAM_ICONS_BACKUP_NUMBER.tar.gz"
  done
  printf '>>> Backing up Steam icons to: %s\n' "$_STEAM_ICONS_BACKUP"
  # Exclusive creation also protects an existing backup if another setup races this run.
  if (
    set -o noclobber
    tar -czf - -C "$HOME/Desktop" grid > "$_STEAM_ICONS_BACKUP"
  ); then
    printf '>>> Steam icons backup saved: %s\n' "$_STEAM_ICONS_BACKUP"
  else
    printf '>>> Steam icons backup failed: %s. Desktop grid retained; archive may be incomplete.\n' "$_STEAM_ICONS_BACKUP" >&2
    exit 1
  fi
else
  printf '>>> Steam icons folder not found at %s. Skipping backup.\n' "$_STEAM_ICONS_EXTRACT_DIR"
fi

# --- END - Backing up the icons for SteamOS ---

# --- BEGIN - Applications AppImages ---
# Register after all downloads and installation steps, preserving established titles and collections.
# The shared shortcut helper makes files executable; failed registrations do not block remaining apps.
for appimage in "$APPS_FOLDER/"*.AppImage; do
  [ -f "$appimage" ] || continue
  appimage_name="${appimage##*/}"
  appimage_name="${appimage_name%.AppImage}"
  appimage_collections=""
  case "$appimage_name" in
  ES-DE) appimage_name="ES-DE Emulation Station" ;;
  Moonlight) appimage_collections="Streaming,Apps" ;;
  ProtonUp-Qt) appimage_collections="Utilities,Apps" ;;
  esac
  if ! _add_steam_shortcut "$appimage_name" "$appimage" "$appimage_collections"; then
    printf '%s\n' ">>> Steam: could not register Applications AppImage: $appimage" >&2
  fi
done

# --- END - Applications AppImages ---

# --- BEGIN - KDE favorites and taskbar pins ---
# Create durable desktop entries and update the live KDE session through its public D-Bus interfaces.
# No arguments. Returns nonzero on launcher, database, or D-Bus failure; preserves existing same-name launchers and pins.
function _configure_kde_launchers() {
  local dbus_binary candidate
  for candidate in qdbus6 qdbus-qt6 qdbus qdbus-qt5; do
    if type -P "$candidate" > /dev/null; then
      dbus_binary="$candidate"
      break
    fi
  done
  if [ -z "$dbus_binary" ] || ! type -P python3 > /dev/null; then
    printf '%s\n' ">>> KDE favorites/pins: Python and qdbus required; re-run in Desktop Mode." >&2
    return 1
  fi
  python3 - "$dbus_binary" << 'KDE_LAUNCHERS_PY'
import configparser
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
from urllib.parse import unquote, urlparse

home = Path.home()
data = Path(os.environ.get("XDG_DATA_HOME", home / ".local/share"))
applications = data / "applications"
applications.mkdir(parents=True, exist_ok=True)
icons = data / "icons/steamos-setup"
icons.mkdir(parents=True, exist_ok=True)
dbus = sys.argv[1]
agent = "org.kde.plasma.favorites.applications"
link_path = "/ActivityManager/Resources/Linking"
link_interface = "org.kde.ActivityManager.ResourcesLinking"
desktop_roots = [applications, home / ".local/share/flatpak/exports/share/applications", Path("/var/lib/flatpak/exports/share/applications")]
desktop_roots += [Path(root) / "applications" for root in os.environ.get("XDG_DATA_DIRS", "/usr/local/share:/usr/share").split(":")]


def desktop_entry(path):
    """Read one desktop entry without interpolation; return its fields or an empty mapping when absent."""
    parser = configparser.ConfigParser(interpolation=None, strict=False)
    parser.optionxform = str
    parser.read(path, encoding="utf-8")
    return dict(parser["Desktop Entry"]) if parser.has_section("Desktop Entry") else {}


def call(service, path, method, *args):
    """Return a session D-Bus reply with a deadline; raise ValueError with captured diagnostics on command failure."""
    result = subprocess.run([dbus, service, path, method, *args], capture_output=True, text=True, timeout=30)
    if result.returncode != 0:
        raise ValueError(f"{method} failed (exit {result.returncode}): {result.stderr.strip() or result.stdout.strip() or 'no D-Bus diagnostic'}")
    return result.stdout.strip()


def persistent_icon(icon):
    """Copy absolute icons into durable user storage; retain theme names and return the persisted reference."""
    source = Path(icon)
    if not source.is_absolute():
        return icon
    if not source.is_file():
        raise ValueError(f"launcher icon missing: {source}")
    identity = hashlib.sha256(str(source).encode("utf-8")).hexdigest()[:12]
    destination = icons / (identity + "-" + source.name)
    if source.parent == icons:
        return str(source)
    if source.resolve() != destination.resolve():
        shutil.copy2(source, destination)
    return str(destination)


try:
    catalog = {}
    by_name = {}
    for root in desktop_roots:
        for path in sorted(root.glob("*.desktop")):
            fields = desktop_entry(path)
            if fields.get("Hidden") == "true":
                continue
            if path.name in catalog:
                continue
            catalog[path.name] = (path, fields)
            name = fields.get("Name", "").casefold()
            if name:
                by_name.setdefault(name, path.name)

    # Desktop Exec field codes are literal; HOME is resolved before writing the entry.
    desired = [
        ("Brave", "com.brave.Browser.desktop", "/usr/bin/flatpak run --branch=stable --arch=x86_64 --command=brave --file-forwarding com.brave.Browser @@u %U @@", "com.brave.Browser", True),
        ("Zed", "dev.zed.Zed.desktop", f'"{home}/.local/zed.app/bin/zed" %U', str(home / ".local/zed.app/share/icons/hicolor/512x512/apps/zed.png"), True),
        # ("Konsole", "org.kde.konsole.desktop", "konsole", "utilities-terminal", True),  # Do not add Konsole to favorites or taskbar pins.
        ("Ghostty", "steamos-setup-ghostty.desktop", f'"{home}/Applications/Ghostty.AppImage"', "utilities-terminal", True),
        ("EmuDeck", "steamos-setup-emudeck.desktop", f'"{home}/Applications/EmuDeck.AppImage"', "applications-games", False),
        ("ES-DE AppImage", "steamos-setup-es-de.desktop", f'"{home}/Emulation/tools/launchers/es-de/es-de.sh"', "applications-games", False),
    ]
    resolved = []
    for name, desktop_id, executable, icon, pin in desired:
        aliases = {name.casefold()}
        if name == "ES-DE AppImage":
            aliases.update(["es-de", "es-de emulation station", "emulationstation desktop edition"])
        existing = next((by_name[alias] for alias in sorted(aliases) if alias in by_name), None)
        if existing:
            desktop_id = existing
            path, fields = catalog[desktop_id]
            # Keep native launcher identity and all vendor fields; persist absolute icons before pinning.
            icon = fields.get("Icon", icon)
            stable_icon = persistent_icon(icon)
            if stable_icon != icon:
                local = applications / desktop_id
                if local.exists():
                    original = local.read_text(encoding="utf-8")
                else:
                    original = path.read_text(encoding="utf-8")
                updated = original.replace("Icon=" + icon + "\n", "Icon=" + stable_icon + "\n", 1)
                if local.exists():
                    backup = Path(str(local) + ".bak_original")
                    if not backup.exists():
                        shutil.copy2(local, backup)
                    shutil.copy2(local, str(local) + ".bak_latest")
                local.write_text(updated, encoding="utf-8")
                catalog[desktop_id] = (local, desktop_entry(local))
        else:
            program = executable.split('"')[1] if executable.startswith('"') else executable.split()[0]
            if not (Path(program).is_file() if program.startswith("/") else shutil.which(program)):
                print(f">>> KDE: skipping {name}; program missing: {program}", file=sys.stderr)
                continue
            icon = persistent_icon(icon)
            path = applications / desktop_id
            content = f"[Desktop Entry]\nType=Application\nName={name}\nExec={executable}\nIcon={icon}\nTerminal=false\n"
            with path.open("x", encoding="utf-8") as output:
                output.write(content)
            catalog[desktop_id] = (path, desktop_entry(path))
        resolved.append({"name": name, "id": desktop_id, "aliases": sorted(aliases), "pin": pin})

    # Refresh KDE's application cache before Activity Manager resolves the desktop IDs.
    cache = next((shutil.which(tool) for tool in ["kbuildsycoca6", "kbuildsycoca5"] if shutil.which(tool)), None)
    if not cache:
        raise ValueError("kbuildsycoca required to refresh launcher metadata")
    subprocess.run([cache], check=True, timeout=60)
    database = data / "kactivitymanagerd/resources/database"
    if not database.is_file():
        raise ValueError("Activity Manager database unavailable; run setup in Desktop Mode")
    with sqlite3.connect(database.as_uri() + "?mode=ro", uri=True) as connection:
        linked = [row[0] for row in connection.execute("SELECT targettedResource FROM ResourceLink WHERE initiatingAgent = ?", (agent,))]

    def resource_name(resource):
        """Resolve a favorite resource to its desktop display name; return an empty name for unknown resources."""
        if resource.startswith("applications:"):
            item = catalog.get(resource[13:])
            return item[1].get("Name", "").casefold() if item else ""
        path = Path(unquote(urlparse(resource).path)) if resource.startswith("file:") else Path(resource)
        return desktop_entry(path).get("Name", "").casefold() if path.is_file() else ""

    favorite_names = {resource_name(resource) for resource in linked}
    for app in resolved:
        resource = "applications:" + app["id"]
        if favorite_names.intersection(app["aliases"]):
            print(f">>> KDE favorite already present: {app['name']}")
            continue
        if call("org.kde.ActivityManager", link_path, link_interface + ".IsResourceLinkedToActivity", agent, resource, ":global") != "true":
            call("org.kde.ActivityManager", link_path, link_interface + ".LinkResourceToActivity", agent, resource, ":global")
        if call("org.kde.ActivityManager", link_path, link_interface + ".IsResourceLinkedToActivity", agent, resource, ":global") != "true":
            raise ValueError(f"favorite readback failed: {app['name']}")
        favorite_names.update(app["aliases"])

    names = {desktop_id: fields.get("Name", "").casefold() for desktop_id, (_, fields) in catalog.items()}
    script = "var desired = " + json.dumps([app for app in resolved if app["pin"]]) + "; var names = " + json.dumps(names) + ";\n" + r'''
var managers = 0;
panels().forEach(function(panel) {
    panel.widgets().forEach(function(widget) {
        if (widget.type !== "org.kde.plasma.icontasks" && widget.type !== "org.kde.plasma.taskmanager") return;
        managers++;
        widget.currentConfigGroup = ["General"];
        var value = widget.readConfig("launchers", []);
        var launchers = Array.isArray(value) ? value.slice() : (value ? String(value).split(",") : []);
        desired.forEach(function(app) {
            var exists = launchers.some(function(url) {
                var id = String(url).replace(/^applications:/, "");
                if (String(url).indexOf("file:") === 0) id = decodeURIComponent(String(url).split("/").pop());
                if (String(url).indexOf("preferred:") === 0) id = defaultApplication(String(url).replace(/^preferred:\/\//, ""), true);
                var name = names[id] || "";
                return id === app.id || app.aliases.indexOf(name) !== -1;
            });
            if (!exists) launchers.push("applications:" + app.id);
        });
        if (JSON.stringify(launchers) !== JSON.stringify(Array.isArray(value) ? value : (value ? String(value).split(",") : []))) {
            widget.writeConfig("launchers", launchers);
            widget.reloadConfig();
        }
        var readback = widget.readConfig("launchers", []);
        if (JSON.stringify(readback) !== JSON.stringify(launchers) && String(readback) !== launchers.join(",")) throw new Error("Task Manager pin readback failed");
    });
});
if (!managers) throw new Error("No Task Manager widget found");
print("KDE taskbar pins verified: " + managers + " task manager(s)");
'''
    output = call("org.kde.plasmashell", "/PlasmaShell", "org.kde.PlasmaShell.evaluateScript", script)
    if "KDE taskbar pins verified:" not in output:
        raise ValueError("Plasma did not confirm taskbar pin readback: " + output)
    print(output)
except (OSError, ValueError, configparser.Error, sqlite3.Error, subprocess.SubprocessError) as error:
    print(f">>> KDE favorites/pins failed: {error}", file=sys.stderr)
    sys.exit(1)
KDE_LAUNCHERS_PY
}
if ! _configure_kde_launchers; then
  printf '%s\n' ">>> KDE launcher setup incomplete; re-run in Desktop Mode after fixing output above." >&2
fi

# --- END - KDE favorites and taskbar pins ---

# --- BEGIN - Switch update files ---
# Move matching top-level regular files, including hidden files; preserve existing destination entries.
# No arguments. Creates dlc only when needed; failed folder creation or moves stop setup.
# Keep glob options and temporary variables inside this subshell; do not follow file or dlc symlinks.
(
  # Source ROM folder and its update-file destination.
  switch_roms_folder="$HOME/Emulation/roms/switch"
  switch_dlc_folder="$switch_roms_folder/dlc"
  [ -d "$switch_roms_folder" ] || exit 0
  if [ -L "$switch_dlc_folder" ]; then
    printf '%s\n' ">>> Switch updates: dlc must not be a symbolic link: $switch_dlc_folder" >&2
    exit 1
  fi
  shopt -s nullglob dotglob
  for switch_update_file in "$switch_roms_folder/"*"- Update -"*; do
    [ -f "$switch_update_file" ] && [ ! -L "$switch_update_file" ] || continue
    switch_update_destination="$switch_dlc_folder/${switch_update_file##*/}"
    if [ -e "$switch_update_destination" ] || [ -L "$switch_update_destination" ]; then
      printf '>>> Switch updates: destination exists; keeping source: %s\n' "$switch_update_file" >&2
      continue
    fi
    if ! mkdir -p "$switch_dlc_folder"; then
      printf '>>> Switch updates: could not create dlc folder: %s\n' "$switch_dlc_folder" >&2
      exit 1
    fi
    switch_move_status=0
    mv -n "$switch_update_file" "$switch_dlc_folder/" || switch_move_status=$?
    # GNU/BSD no-clobber exit statuses differ; a preserved source and destination prove a conflict.
    if [ -f "$switch_update_file" ] && [ ! -L "$switch_update_file" ] && { [ -e "$switch_update_destination" ] || [ -L "$switch_update_destination" ]; }; then
      printf '>>> Switch updates: destination exists; keeping source: %s\n' "$switch_update_file" >&2
      continue
    fi
    if [ "$switch_move_status" -ne 0 ] || [ -e "$switch_update_file" ] || [ -L "$switch_update_file" ]; then
      printf '>>> Switch update move failed: %s\n' "$switch_update_file" >&2
      exit 1
    fi
    printf '>>> Switch update moved: %s\n' "$switch_update_destination"
  done
) || exit 1

# --- END - Switch update files ---

# --- BEGIN - Done - Final clean up and confirmation ---
_decky_final_diagnostics
if [ "$shared_installer_failed" -eq 1 ]; then
  printf '%s\n' ">>> One or more shared installer scripts failed; review the setup log and re-run this script after fixing them."
fi
printf '%s\n' ">>> Done. Launch each .desktop file from Desktop Mode to start installation."
printf '%s\n' ">>> AppImages live in $APPS_FOLDER/ - run them directly."
until prompt_yes_no "Finish and exit setup?"; do # --- prompt - Done - Final clean up and confirmation ---
  :
done
# --- END - Done - Final clean up and confirmation ---

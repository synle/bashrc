#!/usr/bin/env bash
# DEPRECATED: TO BE REMOVED after LM Studio has been fully removed.
# Run manually from an interactive shell with SY_ROOT_FOLDER set by bashrc.

set -eu

function confirm() {
  local answer
  printf '%s [y/N] ' "$1"
  IFS= read -r answer </dev/tty || return 1
  case "$answer" in
    y | Y | yes | YES) return 0 ;;
    *) return 1 ;;
  esac
}

if [ ! -t 0 ] || [ ! -r /dev/tty ]; then
  printf '%s\n' 'Refusing cleanup without an interactive terminal.' >&2
  exit 2
fi

if [ -z "${SY_ROOT_FOLDER:-}" ]; then
  printf '%s\n' 'SY_ROOT_FOLDER is unset. Open a configured shell, then run this script.' >&2
  exit 2
fi

case "$SY_ROOT_FOLDER" in
  "$HOME"/*) ;;
  *)
    printf '%s\n' 'Refusing cleanup: SY_ROOT_FOLDER must be inside HOME.' >&2
    exit 2
    ;;
esac

app_folder="$SY_ROOT_FOLDER/lm-studio"
app_bin="$HOME/.local/bin/lm-studio"
desktop_file="$HOME/.local/share/applications/lm-studio.desktop"
icon_file="$HOME/.local/share/icons/hicolor/256x256/apps/lm-studio.png"

printf '%s\n' 'This cleanup removes the bashrc-managed LM Studio app and launcher files.'
printf '%s\n' "App folder: $app_folder"
printf '%s\n' "Launcher: $app_bin"
printf '%s\n' "Desktop entry: $desktop_file"
printf '%s\n' "Icon: $icon_file"
printf '%s\n' 'It does not remove downloaded models or user settings unless you confirm separately.'

if ! confirm 'Continue with app removal?'; then
  printf '%s\n' 'Cleanup cancelled.'
  exit 0
fi

if [ -L "$app_folder" ]; then
  printf '%s\n' "Refusing to remove symlinked app folder: $app_folder" >&2
  exit 2
fi
if [ -d "$app_folder" ]; then rm -rf "$app_folder"; fi
if [ -f "$app_bin" ] || [ -L "$app_bin" ]; then rm -f "$app_bin"; fi
if [ -f "$desktop_file" ] || [ -L "$desktop_file" ]; then rm -f "$desktop_file"; fi
if [ -f "$icon_file" ] || [ -L "$icon_file" ]; then rm -f "$icon_file"; fi

case "$(uname -s)" in
  Darwin)
    if brew list --cask lm-studio >/dev/null 2>&1; then
      brew uninstall --cask lm-studio
    else
      printf '%s\n' 'No Homebrew LM Studio cask found, or Homebrew is unavailable.'
    fi
    ;;
  MINGW* | MSYS* | CYGWIN*)
    if winget.exe list --id ElementLabs.LMStudio --exact >/dev/null 2>&1; then
      winget.exe uninstall --id ElementLabs.LMStudio --exact
    else
      printf '%s\n' 'No winget LM Studio package found, or winget is unavailable.'
    fi
    ;;
esac

if [ -L "$HOME/.lmstudio" ]; then
  printf '%s\n' "User data path is a symlink; leaving it untouched: $HOME/.lmstudio"
elif [ -d "$HOME/.lmstudio" ]; then
  printf '%s\n' "User data folder may contain models and settings: $HOME/.lmstudio"
  if confirm 'Permanently remove this folder and its contents?'; then
    rm -rf "$HOME/.lmstudio"
  else
    printf '%s\n' 'Kept user data.'
  fi
fi

printf '%s\n' 'LM Studio cleanup finished. Rerun editor setup scripts to clear managed provider entries.'

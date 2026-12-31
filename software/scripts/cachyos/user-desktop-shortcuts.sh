#!/usr/bin/env bash
# SOURCE software/bootstrap/common-functions.bash
# SOURCE software/scripts/cachyos/__prompts.common.bash

if [ "${IS_SETUP:-0}" = 1 ]; then
  setup_cachyos_load_flags || exit 1
  if [ "$CACHYOS_SETUP_APPS" = 1 ] && ((${is_gui:-0})); then
    function _create_cachyos_desktop_shortcut() {
      local launcher="$1"
      shift
      [ ! -e "$launcher" ] && [ ! -L "$launcher" ] || return 0

      if ! (
        set -o noclobber
        printf '%s\n' "$@" > "$launcher"
      ); then
        printf '>>> CachyOS desktop shortcut creation failed: %s\n' "$launcher" >&2
        return 1
      fi
      chmod +x "$launcher"
    }

    CACHYOS_DESKTOP_APPS="$HOME/.local/share/applications"
    if ! safe_mkdir "$CACHYOS_DESKTOP_APPS"; then
      printf '%s\n' '>>> CachyOS desktop shortcuts skipped: cannot create applications folder.' >&2
      exit 1
    fi

    _create_cachyos_desktop_shortcut "$CACHYOS_DESKTOP_APPS/cachyos-brave.desktop" \
      '[Desktop Entry]' \
      'Type=Application' \
      'Name=Brave Browser' \
      'Exec=flatpak run --command=brave com.brave.Browser %U' \
      'Icon=com.brave.Browser' \
      'Terminal=false' \
      'Categories=Network;WebBrowser;' || exit 1

    for app_name in Ghostty Moonlight ProtonUp-Qt; do
      appimage_path="$HOME/Applications/$app_name.AppImage"
      [ -s "$appimage_path" ] || continue
      _create_cachyos_desktop_shortcut "$CACHYOS_DESKTOP_APPS/cachyos-$app_name.desktop" \
        '[Desktop Entry]' \
        'Type=Application' \
        "Name=$app_name" \
        "Exec=$appimage_path" \
        'Terminal=false' \
        'Categories=Utility;' || exit 1
    done
  fi
fi

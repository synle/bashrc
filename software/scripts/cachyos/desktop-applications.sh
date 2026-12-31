#!/usr/bin/env bash
# SOURCE software/bootstrap/common-functions.bash
# SOURCE software/scripts/cachyos/__prompts.common.bash
# SOURCE software/scripts/cachyos/setup/__helpers.bash

if [ "${IS_SETUP:-0}" = 1 ]; then
  setup_cachyos_load_flags || exit 1
  if [ "$CACHYOS_SETUP_APPS" != 1 ]; then
    printf '%s\n' '>>> CachyOS setup stopped: required GUI applications are disabled in prompt state.' >&2
    exit 1
  fi
  if ! ((${is_gui:-0})); then
    printf '%s\n' '>>> CachyOS setup stopped: required GUI applications need a GUI session.' >&2
    exit 1
  fi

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
    printf '%s\n' '>>> CachyOS setup finished with required application installation errors; review fullsetup.log.' >&2
    exit 1
  fi
fi

#!/usr/bin/env bash
# SOURCE software/bootstrap/common-functions.bash
# SOURCE software/scripts/cachyos/__prompts.common.bash

if [ "${IS_SETUP:-0}" = 1 ]; then
  setup_cachyos_load_flags || exit 1
  if [ "$CACHYOS_UPDATE_PACMAN" = 1 ]; then
    printf '%s\n' '>>> Updating CachyOS packages (pacman -Syu).'
    if ! sudo pacman -Syu --noconfirm < /dev/null >> "$BASHRC_TEMP_DIR/fullsetup.log" 2>&1; then
      printf '%s\n' '>>> CachyOS system update failed; review fullsetup.log.' >&2
      exit 1
    fi
  else
    printf '%s\n' '>>> Skipped CachyOS system update.'
  fi
fi

#!/usr/bin/env bash
# SOURCE software/bootstrap/common-functions.bash
# SOURCE software/scripts/cachyos/__prompts.common.bash

if [ "${IS_SETUP:-0}" = 1 ]; then
  setup_cachyos_load_flags || exit 1
  if [ "$CACHYOS_DECKY_SETUP_ENABLED" = 1 ] && [ "$CACHYOS_DECKY_CLEAR_PLUGINS" = 1 ]; then
    plugins_folder="$HOME/homebrew/plugins"
    if [ -L "$HOME/homebrew" ] || [ -L "$plugins_folder" ]; then
      printf '%s\n' '>>> Decky plugin clear refused: homebrew or plugins folder is a symlink.' >&2
      exit 1
    fi
    if [ -d "$plugins_folder" ]; then
      for plugin in "$plugins_folder"/* "$plugins_folder"/.[!.]* "$plugins_folder"/..?*; do
        [ -e "$plugin" ] || [ -L "$plugin" ] || continue
        if ! command rm -rf -- "$plugin"; then
          printf '>>> Decky plugin clear failed at: %s\n' "$plugin" >&2
          exit 1
        fi
      done
      printf '%s\n' '>>> Decky plugin folders cleared.'
    else
      printf '%s\n' '>>> Decky plugin folder is absent; nothing to clear.'
    fi
  fi
fi

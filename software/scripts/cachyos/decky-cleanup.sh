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
      case "${HOME:-}" in
      /*) ;;
      *)
        printf '%s\n' '>>> Decky plugin clear refused: HOME must be absolute.' >&2
        exit 1
        ;;
      esac
      home_root=$(cd -P -- "$HOME" 2> /dev/null && pwd -P) || {
        printf '%s\n' '>>> Decky plugin clear refused: could not resolve HOME.' >&2
        exit 1
      }
      if [ "$home_root" = "/" ]; then
        printf '%s\n' '>>> Decky plugin clear refused: HOME resolves to filesystem root.' >&2
        exit 1
      fi
      home_owner=$(command stat -c '%u' "$home_root" 2> /dev/null || command stat -f '%u' "$home_root" 2> /dev/null) || {
        printf '%s\n' '>>> Decky plugin clear refused: could not verify HOME ownership.' >&2
        exit 1
      }
      current_uid=$(command id -u) || {
        printf '%s\n' '>>> Decky plugin clear refused: could not determine current user.' >&2
        exit 1
      }
      if [ "$home_owner" != "$current_uid" ]; then
        printf '%s\n' '>>> Decky plugin clear refused: HOME is not owned by the current user.' >&2
        exit 1
      fi

      expected_plugins_root="$home_root/homebrew/plugins"
      plugins_root=$(cd -P -- "$plugins_folder" 2> /dev/null && pwd -P) || {
        printf '%s\n' '>>> Decky plugin clear refused: could not resolve the plugins folder.' >&2
        exit 1
      }
      if [ "$plugins_root" != "$expected_plugins_root" ]; then
        printf '%s\n' '>>> Decky plugin clear refused: plugins folder is outside HOME.' >&2
        exit 1
      fi

      # Use a verified one-level child name, then pin the working folder before sudo.
      for plugin in "$plugins_folder"/* "$plugins_folder"/.[!.]* "$plugins_folder"/..?*; do
        [ -e "$plugin" ] || [ -L "$plugin" ] || continue
        if [ -L "$plugin" ]; then
          printf '>>> Decky plugin clear refused: plugin entry is a symlink: %s\n' "$plugin" >&2
          exit 1
        fi
        plugin_name="${plugin##*/}"
        case "$plugin_name" in
        "" | . | ..)
          printf '>>> Decky plugin clear refused: invalid child name: %s\n' "$plugin_name" >&2
          exit 1
          ;;
        esac
        if ! (
          cd -P -- "$plugins_root" 2> /dev/null &&
            [ "$(pwd -P)" = "$plugins_root" ] &&
            [ ! -L "$plugin_name" ] &&
            sudo rm -rf -- "$plugin_name"
        ); then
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

#!/usr/bin/env bash
# SOURCE software/bootstrap/common-functions.bash
# SOURCE software/scripts/cachyos/__prompts.common.bash

if [ "${IS_SETUP:-0}" = 1 ]; then
  setup_cachyos_load_flags || exit 1
  if [ "$CACHYOS_DECKY_SETUP_ENABLED" = 1 ] && [ -d "$HOME/homebrew/plugins/DeckyPlumber" ]; then
    for package_name in python-pip python-yaml; do
      printf '>>> DeckyPlumber: installing optional system package %s.\n' "$package_name"
      # shellcheck disable=SC2024
      if ! sudo pacman -S --needed --noconfirm "$package_name" < /dev/null >> "$BASHRC_TEMP_DIR/fullsetup.log" 2>&1; then
        printf '>>> DeckyPlumber: optional package install failed: %s.\n' "$package_name" >&2
      fi
    done

    # shellcheck disable=SC2024
    if ! sudo python3 -m pip install --target "$HOME/homebrew/plugins/DeckyPlumber" pyyaml < /dev/null >> "$BASHRC_TEMP_DIR/fullsetup.log" 2>&1; then
      printf '%s\n' '>>> DeckyPlumber: optional plugin-local pyyaml install failed.' >&2
    fi
  fi
fi

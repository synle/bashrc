#!/usr/bin/env bash
# SOURCE software/bootstrap/common-functions.bash
# SOURCE software/scripts/cachyos/__prompts.common.bash

if [ "${IS_SETUP:-0}" = 1 ]; then
  setup_cachyos_load_flags || exit 1
  if [ "$CACHYOS_DECKY_SETUP_ENABLED" = 1 ]; then
    if [ -f software/index.js ] && [ -x ./run ]; then
      if ! ./run --skip-prompt --files=software/scripts/cachyos/decky-and-css-loader.standalone.js; then
        printf '%s\n' '>>> Decky Loader or plugin installation failed.' >&2
        exit 1
      fi
    elif ! (
      set -o pipefail
      curl -fsSL https://raw.githubusercontent.com/synle/bashrc/HEAD/run.sh | bash -s -- --skip-prompt --files=software/scripts/cachyos/decky-and-css-loader.standalone.js
    ); then
      printf '%s\n' '>>> Decky Loader or plugin installation failed.' >&2
      exit 1
    fi
  fi
fi

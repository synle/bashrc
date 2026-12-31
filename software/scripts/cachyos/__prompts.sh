#!/usr/bin/env bash
# SOURCE software/bootstrap/common-functions.bash
# SOURCE software/scripts/cachyos/__prompts.common.bash

if [ "${IS_SETUP:-0}" = 1 ]; then
  if ! setup_cachyos_prompts; then
    printf '%s\n' '>>> CachyOS setup could not save prompt choices.' >&2
    exit 1
  fi
fi

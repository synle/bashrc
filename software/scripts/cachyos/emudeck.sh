#!/usr/bin/env bash
# SOURCE software/bootstrap/common-functions.bash
# SOURCE software/scripts/emudeck.common.bash

if [ "${is_system_gaming:-0}" != 1 ] && [ "${is_os_steamos:-0}" != 1 ]; then
  printf '%s\n' '>>> EmuDeck staging skipped: unsupported system.'
  exit 0
fi

if ! stage_emudeck_installer; then
  printf '%s\n' '>>> Required EmuDeck installer staging failed.' >&2
  exit 1
fi

#!/usr/bin/env bash
# SOURCE software/bootstrap/common-functions.bash
# SOURCE software/scripts/emudeck.common.bash

if [ "${is_system_gaming:-0}" != 1 ] && [ "${is_os_steamos:-0}" != 1 ]; then
  skip_script "EmuDeck staging requires a gaming system or SteamOS"
fi

if ! stage_emudeck_installer; then
  printf '%s\n' '>>> Required EmuDeck installer staging failed.' >&2
  exit 1
fi

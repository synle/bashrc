#!/usr/bin/env bash
# SOURCE software/bootstrap/common-functions.bash

exit_if_game_system

# install opencode - terminal-based AI coding agent (https://opencode.ai)
#
# Uses npm_install_global (not the curl|bash native installer at opencode.ai/install)
# so that on WSL we get a side-by-side install on both the Linux side and the
# Windows host — `npm_install_global` auto-mirrors via `cmd.exe /c npm install -g`.
# A curl|bash install would only land on the current OS, forcing a separate winget
# step for the Windows side. See CLAUDE.md "LLM CLIs" exception for the policy.
printf '%s\n' '> Installing opencode'

# Require the pinned package tree so a v2 launcher cannot satisfy the freshness gate.
npm_install_global opencode-ai@1.19.6 opencode opencode-ai true || exit "$?"
opencode_binary=$(has_persistent_binary opencode) || exit 1
opencode_version=$("$opencode_binary" --version < /dev/null) || exit "$?"
case "$opencode_version" in
1.19.6 | v1.19.6 | "opencode 1.19.6" | "opencode v1.19.6") ;;
*)
  printf '%s\n' ">> opencode >> OpenCode 1.19.6 verification failed: $opencode_version" >&2
  exit 1
  ;;
esac

# Refresh the model catalog only when explicitly requested.
if ((IS_REFRESH_MODE)) && has_persistent_binary opencode > /dev/null; then
  printf '%s' '>> opencode >> Refreshing model catalog >> '
  if opencode models --refresh < /dev/null >> "$BASHRC_TEMP_DIR/fullsetup.log" 2>&1; then
    printf '%s\n' 'Success'
  else
    printf '%s\n' 'Error (non-fatal)'
  fi
fi

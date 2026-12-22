#!/usr/bin/env bash
# SOURCE software/bootstrap/common-functions.bash

# install opencode - terminal-based AI coding agent (https://opencode.ai)
#
# Uses npm_install_global (not the curl|bash native installer at opencode.ai/install)
# so that on WSL we get a side-by-side install on both the Linux side and the
# Windows host — `npm_install_global` auto-mirrors via `cmd.exe /c npm install -g`.
# A curl|bash install would only land on the current OS, forcing a separate winget
# step for the Windows side. See CLAUDE.md "LLM CLIs" exception for the policy.
printf '%s\n' '> Installing opencode'

# OpenCode 2 uses cli.json; discard only the old V1 TUI config and its known backups.
legacy_tui_config="$HOME/.config/opencode/tui.json"
for legacy_path in "$legacy_tui_config" "${legacy_tui_config}.bak_original" "${legacy_tui_config}.bak_latest"; do
  if [ -f "$legacy_path" ] || [ -L "$legacy_path" ]; then
    if ! rm -f "$legacy_path"; then
      printf '%s\n' ">> opencode >> Could not remove legacy V1 config: $legacy_path" >&2
      exit 1
    fi
    printf '%s\n' ">> opencode >> Removed legacy V1 config: $legacy_path"
  fi
done

printf '%s' '>> opencode >> Installing OpenCode 2.5.1 as canonical command >> '
npm_install_global @opencode/cli@2.5.1 opencode @opencode/cli true

opencode_binary=$(type -P opencode 2> /dev/null || true)
opencode_version=''
if [ -n "$opencode_binary" ]; then
  opencode_version=$("$opencode_binary" --version 2> /dev/null || true)
fi
case "$opencode_version" in
2.* | v2.* | "opencode 2."* | "opencode v2."*)
  printf '%s\n' ">> opencode >> Verified OpenCode 2: $opencode_version"
  if npm_uninstall_global opencode-ai; then
    printf '%s\n' '>> opencode >> Removed legacy OpenCode 1 package'
  else
    printf '%s\n' '>> opencode >> Legacy OpenCode 1 package removal failed' >&2
  fi
  ;;
*)
  printf '%s\n' ">> opencode >> OpenCode 2 verification failed; kept legacy package: ${opencode_version:-unavailable}" >&2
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

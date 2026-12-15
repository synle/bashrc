#!/usr/bin/env bash
# SOURCE software/bootstrap/common-functions.bash

# macOS 27 "Golden Gate" only hacks/tweaks.
# Wrapper detects the macOS major version before running Golden Gate-specific behavior.
MACOS_MAJOR_VERSION=$(sw_vers -productVersion 2> /dev/null | cut -d. -f1)
MACOS_GOLDEN_GATE_MAJOR="27"

if [ "$MACOS_MAJOR_VERSION" != "$MACOS_GOLDEN_GATE_MAJOR" ]; then
  printf '%s\n' ">> Skipped macOS Golden Gate hacks: macOS $MACOS_MAJOR_VERSION is not macOS $MACOS_GOLDEN_GATE_MAJOR (Golden Gate)"
  exit 0
fi

# --- Disable Apple Intelligence (RemoveMacAI) ---
# Disables Apple Intelligence (Siri, Writing Tools, Genmoji, summaries, models, ...)
# on macOS 27 ("Golden Gate") only, via RemoveMacAI:
# https://github.com/omlahore/RemoveMacAI
# Interactive: the tool confirms first and macOS requires approving its configuration profile.
# Usage: ./run --files="mac/_only_macosx_27_golden_gate.personal.sh"
# Undo:  curl -fsSL https://raw.githubusercontent.com/omlahore/RemoveMacAI/main/install.sh | bash -s revert

REMOVE_MAC_AI_URL="https://raw.githubusercontent.com/omlahore/RemoveMacAI/main/install.sh"
REMOVE_MAC_AI_MARKER="$HOME/.config/removemacai/applied"

if [ "$(get_native_arch)" != "arm64" ]; then
  printf '%s\n' ">> Skipped RemoveMacAI: Apple Intelligence only runs on Apple silicon"
  exit 0
fi

if ((IS_CI)); then
  printf '%s\n' ">> Skipped RemoveMacAI: requires interactive profile approval, not available in CI"
  exit 0
fi

if [ -f "$REMOVE_MAC_AI_MARKER" ] && ! is_force_refresh_stale "$REMOVE_MAC_AI_MARKER"; then
  printf '%s\n' ">> Skipped RemoveMacAI: already applied ($REMOVE_MAC_AI_MARKER)"
  exit 0
fi

printf '%s\n' ">> Disabling Apple Intelligence on macOS $MACOS_GOLDEN_GATE_MAJOR (Golden Gate) via RemoveMacAI"
if curl -fsSL "$REMOVE_MAC_AI_URL" | bash; then
  safe_mkdir "$(dirname "$REMOVE_MAC_AI_MARKER")"
  safe_touch "$REMOVE_MAC_AI_MARKER"
  printf '%s\n' ">> RemoveMacAI applied"
else
  printf '%s\n' ">> Warning: RemoveMacAI did not complete; re-run to retry"
fi

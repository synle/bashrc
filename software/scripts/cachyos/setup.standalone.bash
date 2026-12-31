#!/usr/bin/env bash
# TODO: Deprecate and remove this wrapper; use the individual CachyOS scripts instead.

# Manual CachyOS entrypoint. Delegate discovery, prompts, and setup ordering to run.sh.
CACHYOS_SETUP_ENTRY_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
CACHYOS_REPO_ROOT="$(cd -- "$CACHYOS_SETUP_ENTRY_DIR/../../.." && pwd -P)"

if [ "$(id -u)" -eq 0 ]; then
  printf '%s\n' 'CachyOS setup must run as the normal desktop user, not root or sudo.' >&2
  exit 1
fi

if [ ! -x "$CACHYOS_REPO_ROOT/run" ]; then
  printf '%s\n' 'CachyOS setup requires the checkout run entrypoint.' >&2
  exit 1
fi

cd -- "$CACHYOS_REPO_ROOT" || exit 1
exec ./run --setup

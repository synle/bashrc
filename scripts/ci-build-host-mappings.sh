#!/usr/bin/env bash
git update-index --no-skip-worktree software/metadata/autocomplete-complete-spec/docker

# Dispatch the formatting and host-mappings workflow with its default inputs.
SCRIPT_FOLDER="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_FOLDER="$(cd "$SCRIPT_FOLDER/.." && pwd)"
cd "$REPO_FOLDER" || exit "$?"
exec gh workflow run format-and-build-host-mappings-pr.yml

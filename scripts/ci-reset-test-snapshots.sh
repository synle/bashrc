
#!/usr/bin/env bash
# Dispatch the all-test-snapshots workflow with its default inputs.
SCRIPT_FOLDER="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_FOLDER="$(cd "$SCRIPT_FOLDER/.." && pwd)"
cd "$REPO_FOLDER" || exit "$?"
exec gh workflow run reset-test-snapshots-pr.yml

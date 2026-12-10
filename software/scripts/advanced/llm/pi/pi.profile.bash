# pi: wrapper around the `pi` minimal agent-harness binary (https://pi.dev).
#
# Ergonomic shortcut: when called with exactly one argument that resolves to a
# readable file, rewrite to `pi @<file>` so the file contents are attached as
# the initial message instead of pi treating the path as a bare positional
# message. All other invocations passthrough.
# SOURCE | software/bootstrap/common-functions.bash
function pi() {
  if ! type -P pi > /dev/null 2>&1; then
    printf '%s\n' "pi is not installed" >&2
    return 1
  fi

  # Activate node once per shell session (no-op on later calls).
  if ! llm_setup_activate; then
    printf '%s\n' "node activation failed: llm_setup_activate/activate_node is missing" >&2
    return 1
  fi

  # Refresh the model catalog at most once every 8 hours before file-backed prompts.
  local _PI_MODELS_REFRESH_INTERVAL_SECONDS=28800

  # Single-arg + arg is a readable file -> attach it as the initial message.
  if [ "$#" -eq 1 ] && [ -f "$1" ] && [ -r "$1" ]; then
    if cache_lastrun_due pi-models-refresh "$_PI_MODELS_REFRESH_INTERVAL_SECONDS"; then
      command pi update --models || return $?
      cache_lastrun_mark pi-models-refresh
    fi

    command pi "@$1"
    return
  fi

  command pi "$@"
}

# pi_edit: open the ~/.pi/agent/ config dir (settings.json, models.json, AGENTS.md, APPEND_SYSTEM.md) in the editor
function pi_edit() {
  if is_help_arg "${1:-}"; then
    printf '%s\n' "pi_edit: open ~/.pi/agent/ in the editor via view_file
  Usage: pi_edit

Opens the whole ~/.pi/agent/ config dir so settings.json, models.json,
AGENTS.md, and APPEND_SYSTEM.md are all reachable in the same session.

Files inside ~/.pi/agent/ worth knowing about:
  settings.json   - global settings: defaultProvider/defaultModel, theme,
                    compaction, skills/prompts/extensions resource paths.
                    Managed defaults (grep/find/ls tools, quiet startup,
                    120-cell images, terminal progress on, hyperlinks forced
                    on, autocomplete 10 rows, image sending allowed, changelog
                    collapse on, install telemetry off, thinking blocks hidden)
                    are seeded by pi/setup.js. Schema: https://pi.dev/docs.
  models.json     - custom provider/model definitions (local Ollama hosts,
                    discovered and merged in by pi/setup.js). GitHub Copilot is
                    a built-in subscription provider reached via /login, not a
                    models.json entry.
  AGENTS.md       - user-level engineering rules (sourced from
                    software/scripts/advanced/llm/_common/v_current/instructions.md).
  APPEND_SYSTEM.md - short tail-position system-prompt reminder that
                    reinforces caveman reply style every run.
  auth.json       - provider credential store (OAuth tokens from /login),
                    0600. Not opened here.

Shared /sy-* skills are not stored under ~/.pi/agent/: they live once at
\$LLM_ROOT_FOLDER/skills and are symlinked into ~/.agents/skills, which pi
scans by default and exposes as /skill:<name> commands."
    return 0
  fi
  view_file "$HOME/.pi/agent"
}

# pi_edit_rule_global: open the global pi rules file (~/.pi/agent/AGENTS.md) in the editor
function pi_edit_rule_global() {
  if is_help_arg "${1:-}"; then
    printf '%s\n' "pi_edit_rule_global: open the global pi rules file in the editor via view_file
  Usage: pi_edit_rule_global

Opens ~/.pi/agent/AGENTS.md — the user-level instructions loaded into every session.
The managed block is generated from
software/scripts/advanced/llm/_common/v_current/instructions.md; edit that source for
changes that survive a re-run. See also: pi_edit (whole folder),
pi_edit_config (settings file)."
    return 0
  fi
  view_file "$HOME/.pi/agent/AGENTS.md"
}

# pi_edit_config: open the main pi settings file (~/.pi/agent/settings.json) in the editor
function pi_edit_config() {
  if is_help_arg "${1:-}"; then
    printf '%s\n' "pi_edit_config: open the main pi settings file in the editor via view_file
  Usage: pi_edit_config

Opens ~/.pi/agent/settings.json. Managed defaults are seeded by pi/setup.js; edit that
script for changes that survive a re-run. See also: pi_edit (whole
folder), pi_edit_rule_global (global rules file)."
    return 0
  fi
  view_file "$HOME/.pi/agent/settings.json"
}

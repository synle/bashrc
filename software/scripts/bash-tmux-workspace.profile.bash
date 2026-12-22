#!/usr/bin/env bash
################################################################################
# --- tmux Workspaces ---
# build, snapshot, and tear down named tmux sessions from a small JSON file.
#
# schema (a tmuxp subset - JSON only, tmuxp is NOT required):
#   {
#     "session": "my_project_session",
#     "start_directory": "~/git/my_project",
#     "active_window": 2,
#     "windows": [
#       { "name": "shell",  "command": "git status --short --branch" },
#       { "name": "logs",   "command": "tail -f logs/app.log", "start_directory": "/var/log",
#         "sleep_before": 30 },
#       { "name": "split",  "layout": "even-horizontal", "focus": true,
#         "panes": [
#           { "name": "editor", "shell_command": ["cd src", "vim"], "focus": true },
#           { "name": "tests", "command": "npm test", "start_directory": "web", "sleep_before": 5 },
#           "pane"
#         ] }
#     ]
#   }
#
# start_directory (alias folder) works at session, window, and pane level: a
# relative value joins onto its parent, ~ is $HOME, empty inherits, and the
# session itself falls back to $PWD.
# panes follow tmuxp: a string is the command, null / "pane" / "blank" is an
# empty shell, an object takes shell_command (string or list) or command, and
# an optional "name" shown as the pane-title badge (@pane_name). A
# window without panes is one pane running its own command.
# layout: even-horizontal | even-vertical | main-horizontal | main-vertical | tiled.
# sleep_before / sleep_after: whole seconds (0-3600) slept INSIDE the pane around
# its command - on a pane, or on a window that has no panes. The build never waits.
# the selected window follows tmuxp: a window carrying "focus": true wins, else
# the 1-based "active_window" at the top, else the first window. Inside a window
# the pane carrying "focus": true is selected, else the first pane.
# a per-project launcher is a heredoc plus one call - see docs/tmux.md. Either
# spool the config to a file, or hand it to workspace_create on stdin with "-":
#   function my_workspace() {
#     ## option 1 - config on disk
#     local config="${TMPDIR:-/tmp}/my_workspace.json"
#     command cat > "$config" << 'JSON_EOF'
#   { "session": "my_project_session",
#     "windows": [ { "name": "Build the App", "command": "build_project" } ] }
#   JSON_EOF
#     workspace_create "$config" "$@"
#   }
#
#   function my_workspace_no_temp_file() {
#     ## option 2 - same thing, straight down stdin, nothing written anywhere
#     workspace_create - "$@" << 'JSON_EOF'
#   { "session": "my_project_session",
#     "active_window": 1,
#     "windows": [ { "name": "Build the App", "command": "build_project" } ] }
#   JSON_EOF
#   }
#
# jq does the parsing (installed by every _full-setup.sh); tmuxp is NOT required.
# docs/tmux.md carries the full key table, the tmuxp comparison, and the older
# design variants kept as history.
#
# --- Temp workspaces ---
# For a single throwaway command that should outlive the shell that started it,
# skip the config entirely - workspace_temp_create is a thin alias into tmux
# against one hardcoded session name ($_WORKSPACE_TEMP_SESSION):
#   workspace_temp_create --force --detach long_running_job
#   workspace_temp_open      # watch it
#   workspace_temp_close     # kill every temp session
################################################################################

## $SY_ROOT_FOLDER comes from common-env.sh, the single place the personal root
## is named, and run.sh re-exports it into ~/.bash_syle_common so every shell
## that sources this partial already has it. Read it DIRECTLY — no `:-` default
## here, because a per-consumer default is a second declaration that silently
## disagrees with the real one the day the root moves. If it is empty, the env
## is broken and an obviously-wrong path is the correct, visible outcome.
WORKSPACE_CONFIG_FOLDER="${SY_ROOT_FOLDER}/workspaces_tmux"

## every workspace_temp_* helper shares ONE hardcoded session name, so a
## throwaway job always lands in the same place and `workspace_temp_open` needs
## no argument. Also the PREFIX workspace_temp_close matches on, so a suffixed
## variant would still be reaped.
## underscore-prefixed and personally namespaced on purpose: this is internal,
## and a bare name like "workspace_temp" is common enough to collide with a
## session someone else (or another tool) created.
_WORKSPACE_TEMP_SESSION="syle_temp_workspace"

# echo the controlling terminal's REAL device path (/dev/ttys004, /dev/pts/3)
## deliberately NOT "/dev/tty". tmux takes the client's identity from
## ttyname(stdin) (client.c), and an fd opened on the /dev/tty alias reports back
## as "/dev/tty" verbatim on macOS - which the server rejects outright with
## "open terminal failed: can't use /dev/tty" (server-client.c,
## server_client_open). ps names the underlying device, so redirecting from it
## lands fd 0 on the same pty a login shell would already have had.
function _workspace_terminal_path() {
  local device
  device=$(ps -o tty= -p $$ 2> /dev/null | tr -d '[:space:]')
  case "$device" in
  '' | '?' | '??' | '-') return 1 ;;
  /dev/*) ;;
  *) device="/dev/$device" ;;
  esac
  ## the node existing is not enough - a detached session still names its old
  ## pty, and opening it is the only thing that proves it is still usable.
  ## probe read-WRITE: tmux draws the UI back down the same descriptor it reads
  ## keys from, so a terminal we can only read is useless to it
  [ -c "$device" ] || return 1
  (: <> "$device") 2> /dev/null || return 1
  printf '%s\n' "$device"
}

# the tmux half of _workspace_attach, split out so the caller can hand it a
# terminal on fd 0 via redirect - bash has no conditional-redirect syntax
function _workspace_attach_here() {
  if [ -n "${TMUX:-}" ]; then
    tmux switch-client -t "=$1"
  else
    tmux attach-session -t "=$1"
  fi
}

# attach from outside tmux, switch from inside it (attach errors when $TMUX is set)
## stdin is re-pointed at the real terminal device whenever it is not already a
## terminal: the documented `workspace_create - << 'JSON_EOF'` form leaves the
## heredoc on fd 0, and tmux then dies with "open terminal failed: not a
## terminal". Without a controlling terminal at all there is nothing to attach
## to, so say so instead.
## the redirect is `<>` (read-WRITE), never `<`: the server draws the whole UI
## back down the descriptor it got from the client's fd 0, so a read-only open
## attaches successfully and then renders nothing - a blank, frozen-looking
## terminal that only ends when the session is detached from elsewhere.
function _workspace_attach() {
  if [ -t 0 ]; then
    _workspace_attach_here "$1"
    return $?
  fi
  local device
  device=$(_workspace_terminal_path)
  if [ -z "$device" ]; then
    printf '%s\n' "workspace: no terminal available to attach '$1' - workspace_open $1 from a shell" >&2
    return 1
  fi
  _workspace_attach_here "$1" <> "$device"
}

# _workspace_attach, unless the caller passed --detach. $1 = the detach flag,
# $2 = the session. Attaching blocks a script until a human detaches, so every
# public builder ends here rather than calling _workspace_attach directly.
function _workspace_attach_unless_detached() {
  if is_truthy "$1"; then
    printf '%s\n' "workspace: '$2' left running detached - workspace_open $2 to attach"
    return 0
  fi
  _workspace_attach "$2"
}

# guard: jq present, tmux present
function _workspace_require() {
  if ! type -P tmux > /dev/null 2>&1; then
    printf '%s\n' "workspace: tmux is not installed" >&2
    return 1
  fi
  if ! type -P jq > /dev/null 2>&1; then
    printf '%s\n' "workspace: jq is required to read the config" >&2
    return 1
  fi
}

# resolve a bare name to a config file, echoing the path it settled on
function _workspace_resolve_config() {
  local name="$1" candidate
  [ -n "$name" ] || return 1
  for candidate in \
    "$name" \
    "$name.json" \
    "$PWD/$name.json" \
    "$WORKSPACE_CONFIG_FOLDER/$name.json"; do
    if [ -f "$candidate" ]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  return 1
}

# resolve a config folder against its parent, tmuxp style. $1 = parent (already
# absolute), $2 = the folder from the config. Echoes the result.
## empty -> the parent; leading ~ -> $HOME; absolute -> as-is; anything else is
## joined onto the parent, so a window "start_directory": "log" under a session
## at /var lands in /var/log, and a pane's relative folder hangs off its window
function _workspace_join_folder() {
  local parent="$1" folder="$2"
  folder=${folder/#\~/$HOME}
  case "$folder" in
  '') printf '%s\n' "$parent" ;;
  /*) printf '%s\n' "$folder" ;;
  *) printf '%s\n' "${parent%/}/$folder" ;;
  esac
}

# build the shell text one pane runs. $1 = command, $2 = sleep_before seconds,
# $3 = sleep_after seconds (both already validated digits or empty by jq).
# $4 = optional close-on-success boolean; preserves command status across sleep_after.
# Echoes shell text (string), or nothing for a plain shell; performs no external side effects.
## the sleeps run INSIDE the pane, so a delayed pane never holds up the build of
## the rest of the session (tmuxp sleeps in the loader and blocks it)
function _workspace_pane_body() {
  local cmd="$1" before="$2" after="$3" closing="${4:-false}" body=""
  if [ -n "$before" ] && [ "$before" != "0" ]; then
    body="echo 'workspace: starting in $before seconds'; sleep $before"
  fi
  if [ -n "$cmd" ]; then
    if [ "$closing" = "true" ]; then
      body="${body:+$body; }( $cmd ); "'_workspace_command_status=$?'
    else
      body="${body:+$body; }$cmd"
    fi
  fi
  if [ -n "$after" ] && [ "$after" != "0" ]; then
    body="${body:+$body; }sleep $after"
  fi
  if [ -n "$cmd" ] && [ "$closing" = "true" ]; then
    body="$body; "'exit "$_workspace_command_status"'
  fi
  printf '%s\n' "$body"
}

# apply a finished window's layout and pane focus. $1 = window id (empty = no
# window yet, a no-op), $2 = layout, $3 = 1-based pane to focus (0 = first).
## layout is allowlisted to tmux's five presets - anything else is warned about
## and skipped rather than passed to tmux. Without an explicit select-pane the
## LAST split stays active, which is never what a launcher wants.
function _workspace_finish_window() {
  local win_id="$1" layout="$2" focus="$3" target
  [ -n "$win_id" ] || return 0
  case "$layout" in
  '') ;;
  even-horizontal | even-vertical | main-horizontal | main-vertical | tiled)
    tmux select-layout -t "$win_id" "$layout" > /dev/null 2>&1
    ;;
  *) printf '%s\n' "workspace_create: unknown layout '$layout' ignored" >&2 ;;
  esac
  case "$focus" in
  '' | *[!0-9]* | 0) focus=1 ;;
  esac
  target=$(tmux list-panes -t "$win_id" -F '#{pane_id}' 2> /dev/null | sed -n "${focus}p")
  [ -n "$target" ] || target=$(tmux list-panes -t "$win_id" -F '#{pane_id}' 2> /dev/null | sed -n 1p)
  [ -z "$target" ] || tmux select-pane -t "$target" > /dev/null 2>&1
}

# Build or attach a JSON workspace; arguments are a config and optional force/--detach flags.
# Returns 1 on validation/build/attach errors, otherwise 0; creates tmux windows and temporary files.
# close_on_success (boolean, session/window/pane) closes successful commands and retains failed shells.
function workspace_create() {
  if is_help_arg "${1:-}"; then
    (
      set -- "workspace_create: build or attach a tmux session described by a JSON file
  Usage: workspace_create <name|path.json|-> [-f|-fy|--force|--force-yes|-fn|--force-no] [--detach]

  Ways to call it:
    workspace_create my_project.json         # a file path (relative or absolute)
    workspace_create my_project              # a bare name, found via the lookup order
    workspace_create ~/tmux_workspace_2026-10-07_16-05-39.json   # reopen an export
    workspace_create - < my_project.json     # config on stdin - no file lookup
    workspace_create - \"\$@\" << 'JSON_EOF'   # inline heredoc, the launcher form
      { \"session\": \"my_project\", \"windows\": [ ... ] }
    JSON_EOF
    ./my_project.sh --force                  # launcher written by workspace_sample_json
  Lookup order for a bare <name> (first hit wins):
    <name>  <name>.json  \$PWD/<name>.json  $WORKSPACE_CONFIG_FOLDER/<name>.json

  Flags (anywhere on the line - the first non-flag argument is the config):
    -f, -fy, --force, --force-yes
               if the session exists, kill it and rebuild - no prompt
    -fn, --force-no
               if the session exists, keep it and attach - no prompt
    --detach   build (or find) the session and return instead of attaching
    yes/no force options cannot be combined

  When the session already exists (matched by the config's \"session\" name,
  exactly - 'api' never matches 'api_staging'), NO second session is created:
    interactive, answer no / Enter   attach to the RUNNING session as-is -
                                     nothing is rebuilt, no command re-runs
    interactive, answer yes          kill it (and everything running in it),
                                     then rebuild from the config
    -f / -fy / --force / --force-yes
                                     kill and rebuild, no prompt
    -fn / --force-no                 keep the running session, no prompt
    no force flag                    ask; Enter, No, or no terminal keeps the session
  To run two copies side by side, change \"session\" in the config.

  Config keys (a tmuxp subset, JSON only):
    session level: session (alias session_name), start_directory (alias folder),
      active_window (1-based), windows[], close_on_success (boolean, default false)
    window level: name (alias window_name), command, start_directory, layout,
      focus, panes[], close_on_success, sleep_before / sleep_after (used when there are no panes)
    pane entries: a command string; null / \"pane\" / \"blank\" for an empty
      shell; or an object with shell_command (string or list) or command,
      name (shown as the pane-title badge), start_directory, focus,
      sleep_before / sleep_after, close_on_success
  Rules:
    close_on_success: inherits session -> window -> pane; explicit false keeps the shell.
      True closes successful commands; failures retain output and @workspace_exit_status.
      Commands wait until construction finishes, preventing fast jobs from closing a partial session.
    start_directory: relative values join onto the parent's, ~ is \$HOME, empty
      inherits; the session falls back to \$PWD
    layout: even-horizontal even-vertical main-horizontal main-vertical tiled
    sleep_before / sleep_after: whole seconds 0-3600, slept INSIDE the pane -
      the build never waits
    selected window: \"focus\": true wins, else active_window, else the first;
      inside a window the pane with \"focus\": true, else the first pane

  Related:
    workspace_temp_create <cmd>   one command in a fixed shared temp session -
                                  no config file; same exists / --force rules
    workspace_export [session]    save a running session to
                                  \$HOME/tmux_workspace_<stamp>.json for reopening
    workspace_freeze, workspace_sample_json, workspace_open, workspace_list

  Examples:
    workspace_create my_project                     # build, then attach
    workspace_create my_project --force             # rebuild the running session, no prompt
    workspace_create my_project -fn --detach        # keep it and stay in this shell
    workspace_create \"\$(workspace_export)\" --force   # snapshot this session, rebuild from it
    workspace_sample_json && workspace_create \$(ls -t *.json | head -1)   # scaffold, then build it"
      IFS=' '
      printf '%s\n' "$*"
    )
    return 1
  fi

  _workspace_require || return 1

  local config_file="" force_action="" detach=false arg
  for arg in "$@"; do
    case "$arg" in
    -f | -fy | --force | --force-yes)
      if [ "$force_action" = no ]; then
        printf '%s\n' "workspace_create: yes and no force options cannot be used together" >&2
        return 2
      fi
      force_action=yes
      ;;
    -fn | --force-no)
      if [ "$force_action" = yes ]; then
        printf '%s\n' "workspace_create: yes and no force options cannot be used together" >&2
        return 2
      fi
      force_action=no
      ;;
    --detach) detach=true ;;
    *) [ -n "$config_file" ] || config_file="$arg" ;;
    esac
  done

  ## "-" reads the config from stdin, so a launcher can pipe a heredoc straight
  ## in and never own a temp file. jq is asked for several fields at different
  ## points, and stdin can only be read once, so it is spooled to a temp file
  ## here and removed on every exit path below.
  local tmp_config=""
  if [ "$config_file" = "-" ]; then
    tmp_config=$(mktemp "${TMPDIR:-/tmp}/workspace_stdin.XXXXXX") || return 1
    command cat > "$tmp_config"
    config_file="$tmp_config"
  else
    local found
    found=$(_workspace_resolve_config "$config_file")
    if [ -z "$found" ]; then
      printf '%s\n' "workspace_create: config not found: ${config_file:-<none>}" >&2
      return 1
    fi
    config_file="$found"
  fi

  if ! jq -e . "$config_file" > /dev/null 2>&1; then
    printf '%s\n' "workspace_create: invalid JSON: ${tmp_config:-$config_file}" >&2
    [ -z "$tmp_config" ] || command rm -f "$tmp_config"
    return 1
  fi

  if ! jq -e '
    [ ., .windows[]?, (.windows[]? | .panes[]? | select(type == "object")) ]
    | all(.[]; if has("close_on_success") then (.close_on_success | type == "boolean") else true end)
  ' "$config_file" > /dev/null 2>&1; then
    printf '%s\n' "workspace_create: close_on_success must be a boolean at session, window, or pane level" >&2
    [ -z "$tmp_config" ] || command rm -f "$tmp_config"
    return 1
  fi

  local session
  session=$(jq -r '.session // .session_name // empty' "$config_file")
  if [ -z "$session" ]; then
    printf '%s\n' "workspace_create: config has no .session" >&2
    [ -z "$tmp_config" ] || command rm -f "$tmp_config"
    return 1
  fi

  ## Existing sessions rebuild only after an explicit yes or prompt confirmation.
  ## An explicit no, bare Enter, or no terminal keeps the running session intact.
  ## "=" forces an exact match - without it "api" also matches "api_staging"
  if tmux has-session -t "=$session" 2> /dev/null; then
    local rebuild=false
    case "$force_action" in
    yes) rebuild=true ;;
    no) rebuild=false ;;
    *) prompt_yes_no "workspace_create: session '$session' already exists. Kill it and rebuild?" && rebuild=true ;;
    esac
    if is_truthy "$rebuild"; then
      tmux kill-session -t "=$session"
    else
      [ -z "$tmp_config" ] || command rm -f "$tmp_config"
      _workspace_attach_unless_detached "$detach" "$session"
      return $?
    fi
  fi

  local root
  root=$(jq -r '.folder // .start_directory // empty' "$config_file")
  root=$(_workspace_join_folder "$PWD" "$root")

  # Keep fast-closing commands behind a private barrier until every window exists.
  local build_gate="" gate_quoted
  if jq -e '[ ., .windows[]?, (.windows[]? | .panes[]? | select(type == "object")) ] | any(.[]; .close_on_success == true)' "$config_file" > /dev/null; then
    build_gate=$(mktemp "${TMPDIR:-/tmp}/workspace_build.XXXXXX") || {
      [ -z "$tmp_config" ] || command rm -f "$tmp_config"
      return 1
    }
  fi

  ## one jq pass flattens the config into tagged rows, in build order:
  ##   W <name> <folder> <layout> <focus pane, 1-based, 0 = none>
  ##   P <command> <folder> <sleep_before> <sleep_after> <pane name> <close on success>
  ## a window with no "panes" becomes a single P row from its own
  ## command / sleep_* keys. Pane entries follow tmuxp: a string is the command,
  ## null / "pane" / "blank" is an empty shell, an object carries
  ## shell_command (string or list, joined with "; ") or command.
  ## fields are split on \x1f, NOT a tab: `read` treats tab as whitespace and
  ## squashes a run of them, so an empty field would shift the rest left.
  ## sleeps are whole seconds clamped to [0, 3600]; anything else is dropped.
  local jq_rows='
    def pobj: if type == "object" then . else {} end;
    def pcmd:
      if type == "string" then (if . == "pane" or . == "blank" then "" else . end)
      elif type == "object" then
        ((.shell_command // .command // "")
          | if type == "array" then
              [ .[] | select(. != null)
                | if type == "object" then (.cmd // "") else tostring end
                | select(. != "") ] | join("; ")
            elif type == "string" then .
            else "" end)
      else "" end;
    def secs:
      (if type == "string" then (tonumber? // null) else . end)
      | if type == "number" and . >= 0 then ([., 3600] | min | floor | tostring) else "" end;
    def row: map(tostring | gsub("\u001f"; " ") | gsub("\n"; "; ")) | join("\u001f");
    def closing($parent): if has("close_on_success") then .close_on_success else $parent end;
    closing(false) as $session_close
    | .windows[]? | . as $w | closing($session_close) as $window_close
    | (if (($w.panes | type) == "array") and (($w.panes | length) > 0)
       then $w.panes
       else [ { command: ($w.command // ""), sleep_before: $w.sleep_before, sleep_after: $w.sleep_after } ]
       end) as $p
    | ( ([ "W",
           ($w.name // $w.window_name // ""),
           ($w.folder // $w.start_directory // ""),
           ($w.layout // ""),
           ([ $p | to_entries[] | select((.value | pobj | .focus // false) | tostring == "true") | .key + 1 ][0] // 0)
         ] | row),
        ($p[] | [ "P",
                  pcmd,
                  (pobj | .start_directory // .folder // ""),
                  (pobj | .sleep_before | secs),
                  (pobj | .sleep_after | secs),
                  (pobj | .name // "" | tostring),
                  (pobj | closing($window_close))
                ] | row) )'

  local index=0 failed=false tag f1 f2 f3 f4 f5 f6
  local win_name="" win_folder="" win_layout="" win_focus=0 win_id="" pane_no=0
  local pane_folder body quoted new_id
  while IFS=$'\x1f' read -r tag f1 f2 f3 f4 f5 f6; do
    if [ "$tag" = "W" ]; then
      _workspace_finish_window "$win_id" "$win_layout" "$win_focus"
      index=$((index + 1))
      win_name="${f1:-win$index}"
      win_folder=$(_workspace_join_folder "$root" "$f2")
      win_layout="$f3"
      win_focus="$f4"
      win_id=""
      pane_no=0
      continue
    fi

    pane_folder=$(_workspace_join_folder "$win_folder" "$f2")
    body=$(_workspace_pane_body "$f1" "$f3" "$f4" "$f6")

    ## printf %q keeps quotes/apostrophes in the command intact - tmux hands the
    ## string to sh, so an unescaped "it's" would end the quoting early
    if [ -n "$body" ]; then
      if [ "$f6" = "true" ]; then
        body="( $body ); "'_workspace_status=$?; if [ "$_workspace_status" -eq 0 ]; then exit 0; fi; tmux set-option -p -t "$TMUX_PANE" @workspace_exit_status "$_workspace_status"; printf "workspace: command failed with exit status %s; keeping shell open\\n" "$_workspace_status"; exec bash'
      else
        body="$body; exec bash"
      fi
      if [ -n "$build_gate" ]; then
        gate_quoted=$(printf '%q' "$build_gate")
        body="while [ -e $gate_quoted ]; do sleep 0.1; done; $body"
      fi
      quoted=$(printf '%q' "$body")
      quoted="bash -ic $quoted"
    else
      quoted=""
    fi

    ## -P -F prints the new window/pane id, so later splits and the layout
    ## target it by id - never by index, which depends on base-index
    if [ "$pane_no" -gt 0 ]; then
      tmux split-window -t "$win_id" -c "$pane_folder" ${quoted:+"$quoted"} || {
        failed=true
        break
      }
      ## re-layout after every split: a deep stack of halvings runs out of room
      ## ("no space for new pane") long before an evened-out layout does
      [ -z "$win_layout" ] || tmux select-layout -t "$win_id" "$win_layout" > /dev/null 2>&1
    elif [ "$index" -eq 1 ]; then
      new_id=$(tmux new-session -d -P -F '#{window_id}' -s "$session" -n "$win_name" -c "$pane_folder" ${quoted:+"$quoted"}) || {
        failed=true
        break
      }
      win_id="$new_id"
    else
      new_id=$(tmux new-window -d -P -F '#{window_id}' -t "=$session:" -n "$win_name" -c "$pane_folder" ${quoted:+"$quoted"}) || {
        failed=true
        break
      }
      win_id="$new_id"
    fi
    ## "name" on a pane object becomes its @pane_name - the purple badge in the
    ## pane title (tmux.config). The pane just created is the window's active
    ## one (split-window without -d focuses it; a new window has only it), so
    ## the window id is enough of a target.
    [ -z "$f5" ] || tmux set -p -t "$win_id" @pane_name "$f5"
    [ "$f6" != "true" ] || tmux set -p -t "$win_id" remain-on-exit off
    pane_no=$((pane_no + 1))
  done < <(jq -r "$jq_rows" "$config_file")
  is_truthy "$failed" || _workspace_finish_window "$win_id" "$win_layout" "$win_focus"

  if is_truthy "$failed" || [ "$index" -eq 0 ]; then
    if is_truthy "$failed"; then
      ## a half-built session would be attached to on the next run as if it
      ## were whole - drop it so a rerun builds from scratch
      tmux kill-session -t "=$session" 2> /dev/null
    else
      printf '%s\n' "workspace_create: no windows defined in $config_file" >&2
    fi
    [ -z "$build_gate" ] || command rm -f "$build_gate"
    [ -z "$tmp_config" ] || command rm -f "$tmp_config"
    return 1
  fi

  ## which window ends up selected. tmuxp marks it per window with `focus: true`,
  ## so that spelling wins; `active_window` is the same thing as a 1-based
  ## position for configs that would rather say it once at the top. Default is 1
  ## (the first window) - without an explicit select, tmux leaves the LAST window
  ## created active, which is never what a launcher wants.
  local focus_index
  focus_index=$(jq -r '
      ( [ (.windows // []) | to_entries[]
          | select((.value.focus // false) | tostring == "true")
          | .key + 1 ][0]
        // .active_window // .focus_window // 1 )' "$config_file")
  [ -z "$tmp_config" ] || command rm -f "$tmp_config"

  ## bounds-check rather than trust the config: a non-number, a 0, or an index
  ## past the last window falls back to the first window instead of failing the
  ## build of an otherwise-good session
  case "$focus_index" in
  '' | *[!0-9]*) focus_index=1 ;;
  esac
  if [ "$focus_index" -lt 1 ] || [ "$focus_index" -gt "$index" ]; then
    focus_index=1
  fi

  ## select by window ID read back from tmux, not by "$session:$n" - the index a
  ## window gets depends on the base-index option, which this config knows
  ## nothing about (tmux.config sets it to 1)
  local target_window active_window
  target_window=$(tmux list-windows -t "=$session" -F '#{window_id}' 2> /dev/null | sed -n "${focus_index}p")
  if [ -n "$target_window" ]; then
    ## ask before acting: when tmux already has the wanted window selected there
    ## is nothing to do, and a redundant select-window still fires the hooks and
    ## resets the "last window" that prefix-l toggles back to
    active_window=$(tmux display-message -p -t "=$session" '#{window_id}' 2> /dev/null)
    if [ "$active_window" != "$target_window" ]; then
      tmux select-window -t "$target_window" > /dev/null 2>&1
    fi
  fi

  [ -z "$build_gate" ] || command rm -f "$build_gate"
  # An entirely successful short workspace may finish before an attach starts.
  if ! tmux has-session -t "=$session" 2> /dev/null && [ -n "$build_gate" ]; then
    return 0
  fi
  _workspace_attach_unless_detached "$detach" "$session"
}

# Append one command window to an existing tmux session.
# Args: [-session|--session NAME] [-name|--name NAME] [--detach] [--] COMMAND [ARG...].
# Returns 2 for invalid input, 1 for missing dependencies/session, otherwise the attach or tmux status.
# Side effects: creates a foreground command window and may switch to or attach to the session.
function workspace_append_task() {
  if is_help_arg "${1:-}"; then
    printf '%s\n' 'workspace_append_task: append one foreground command window to a tmux session
Usage: workspace_append_task [-session|--session NAME] [-name|--name NAME] [--detach] [--] COMMAND [ARG...]
  -session NAME    required exact tmux session name
  -name NAME       window title; defaults to the command basename
  --detach         create the window without switching or attaching
  --               stop option parsing before COMMAND
The session must exist. Command arguments stay separate and are shell-quoted.
A completed command leaves its output and a shell in the new window.'
    return 0
  fi

  local session='' window_name='' session_given=0 name_given=0 detach=false
  local arg command_text='' quoted_arg command_body quoted_body pane_command
  local -a tmux_args=()
  while [ "$#" -gt 0 ]; do
    case "$1" in
    -session | --session | -name | --name)
      if [ "$#" -lt 2 ]; then
        printf 'workspace_append_task: %s requires a value\n' "$1" >&2
        return 2
      fi
      case "$1" in
      -session | --session)
        if ((session_given)); then
          printf '%s\n' 'workspace_append_task: provide the session only once' >&2
          return 2
        fi
        session="$2"
        session_given=1
        ;;
      *)
        if ((name_given)); then
          printf '%s\n' 'workspace_append_task: provide the window name only once' >&2
          return 2
        fi
        window_name="$2"
        name_given=1
        ;;
      esac
      shift 2
      ;;
    --detach)
      detach=true
      shift
      ;;
    --)
      shift
      break
      ;;
    -*)
      printf 'workspace_append_task: unknown option: %s\n' "$1" >&2
      return 2
      ;;
    *) break ;;
    esac
  done

  if ((! session_given)); then
    printf '%s\n' 'workspace_append_task: --session is required' >&2
    return 2
  fi
  case "$session" in
  '' | *[!a-zA-Z0-9_-]*)
    printf '%s\n' 'workspace_append_task: session name must contain only letters, digits, underscores, and hyphens' >&2
    return 2
    ;;
  esac
  if [ "$#" -eq 0 ] || [ -z "$1" ]; then
    printf '%s\n' 'workspace_append_task: provide a command after the options' >&2
    return 2
  fi
  if ((name_given)); then
    case "$window_name" in
    '' | *[[:cntrl:]]*)
      printf '%s\n' 'workspace_append_task: window name must be nonempty and contain no control characters' >&2
      return 2
      ;;
    esac
  else
    window_name="${1##*/}"
    [ -n "$window_name" ] || window_name='task'
  fi

  _workspace_require || return 1
  if ! command tmux has-session -t "=$session" > /dev/null 2>&1; then
    printf 'workspace_append_task: tmux session not found: %s\n' "$session" >&2
    return 1
  fi

  for arg in "$@"; do
    printf -v quoted_arg '%q' "$arg"
    if [ -n "$command_text" ]; then command_text="$command_text "; fi
    command_text="$command_text$quoted_arg"
  done
  command_body="$command_text; _workspace_task_status=\$?; printf 'workspace_append_task: command exited with status %s\\n' \"\$_workspace_task_status\"; exec bash"
  printf -v quoted_body '%q' "$command_body"
  pane_command="bash -ic $quoted_body"
  tmux_args=(new-window -t "=$session:" -n "$window_name" -c "$PWD")
  if is_truthy "$detach"; then tmux_args+=(-d); fi
  tmux_args+=("$pane_command")
  command tmux "${tmux_args[@]}" || return $?
  printf 'workspace_append_task: added window %s to session %s.\n' "$window_name" "$session"
  if is_truthy "$detach"; then return 0; fi
  _workspace_attach "$session"
}

# Close one task window by its exact name or zero-based listed position.
# Args: --session NAME and exactly one of --name WINDOW_NAME or --index N.
# Returns 2 for invalid input, 1 for missing or ambiguous targets, otherwise the tmux status.
# Side effects: terminates the selected window's processes; closing its final window ends the session.
function workspace_close_task() {
  if is_help_arg "${1:-}"; then
    printf '%s\n' 'workspace_close_task: close one task window in a named tmux session
Usage: workspace_close_task --session NAME (--name WINDOW_NAME | --index ZERO_BASED)
  --session NAME  exact session name
  --name NAME     exact window name; duplicate names are rejected
  --index N       zero-based position in tmux list-windows order
Closing the final window also closes its session.'
    return 0
  fi

  local session='' window_name='' window_index='' session_given=0 name_given=0 index_given=0
  local arg window_id target_window='' target_name='' match_count=0 current_session current_name window_ids_text
  local current_window_count=0 target_present=0
  local -a window_ids=()
  while [ "$#" -gt 0 ]; do
    case "$1" in
    -session | --session | -name | --name | -index | --index)
      if [ "$#" -lt 2 ]; then
        printf 'workspace_close_task: %s requires a value\n' "$1" >&2
        return 2
      fi
      case "$1" in
      -session | --session)
        if ((session_given)); then
          printf '%s\n' 'workspace_close_task: provide the session only once' >&2
          return 2
        fi
        session="$2"
        session_given=1
        ;;
      -name | --name)
        if ((name_given)); then
          printf '%s\n' 'workspace_close_task: provide the window name only once' >&2
          return 2
        fi
        window_name="$2"
        name_given=1
        ;;
      *)
        if ((index_given)); then
          printf '%s\n' 'workspace_close_task: provide the window index only once' >&2
          return 2
        fi
        window_index="$2"
        index_given=1
        ;;
      esac
      shift 2
      ;;
    --)
      shift
      if [ "$#" -gt 0 ]; then
        printf '%s\n' 'workspace_close_task: unexpected positional arguments' >&2
        return 2
      fi
      break
      ;;
    *)
      printf 'workspace_close_task: unknown option or argument: %s\n' "$1" >&2
      return 2
      ;;
    esac
  done

  if ((! session_given)); then
    printf '%s\n' 'workspace_close_task: --session is required' >&2
    return 2
  fi
  case "$session" in
  '' | *[!a-zA-Z0-9_-]*)
    printf '%s\n' 'workspace_close_task: session name must contain only letters, digits, underscores, and hyphens' >&2
    return 2
    ;;
  esac
  if ((name_given == index_given)); then
    printf '%s\n' 'workspace_close_task: provide exactly one selector: --name or --index' >&2
    return 2
  fi
  if ((name_given)); then
    case "$window_name" in
    '' | *[[:cntrl:]]*)
      printf '%s\n' 'workspace_close_task: window name must be nonempty and contain no control characters' >&2
      return 2
      ;;
    esac
  else
    case "$window_index" in
    '' | *[!0-9]*)
      printf '%s\n' 'workspace_close_task: index must be a nonnegative integer' >&2
      return 2
      ;;
    esac
    if [ "${#window_index}" -gt 7 ]; then
      printf '%s\n' 'workspace_close_task: index is too large' >&2
      return 2
    fi
    window_index=$((10#$window_index))
  fi

  _workspace_require || return 1
  if ! command tmux has-session -t "=$session" > /dev/null 2>&1; then
    printf 'workspace_close_task: tmux session not found: %s\n' "$session" >&2
    return 1
  fi
  window_ids_text="$(command tmux list-windows -t "=$session" -F '#{window_id}')" || return $?
  while IFS= read -r window_id; do
    [ -n "$window_id" ] && window_ids+=("$window_id")
  done <<< "$window_ids_text"
  if [ "${#window_ids[@]}" -eq 0 ]; then
    printf 'workspace_close_task: session has no windows: %s\n' "$session" >&2
    return 1
  fi

  if ((name_given)); then
    for window_id in "${window_ids[@]}"; do
      current_name="$(command tmux display-message -p -t "$window_id" '#{window_name}')" || return $?
      if [ "$current_name" = "$window_name" ]; then
        target_window="$window_id"
        match_count=$((match_count + 1))
      fi
    done
    if ((match_count == 0)); then
      printf 'workspace_close_task: no window named %s in session %s\n' "$window_name" "$session" >&2
      return 1
    fi
    if ((match_count > 1)); then
      printf 'workspace_close_task: window name %s matches multiple windows; select by --index\n' "$window_name" >&2
      return 1
    fi
    target_name="$window_name"
  else
    if ((window_index >= ${#window_ids[@]})); then
      printf 'workspace_close_task: index %s is outside the session window list\n' "$window_index" >&2
      return 1
    fi
    target_window="${window_ids[window_index]}"
    target_name="$(command tmux display-message -p -t "$target_window" '#{window_name}')" || return $?
  fi

  current_session="$(command tmux display-message -p -t "$target_window" '#{session_name}')" || return $?
  if [ "$current_session" != "$session" ]; then
    printf '%s\n' 'workspace_close_task: selected window moved to another session; no window was closed' >&2
    return 1
  fi
  window_ids_text="$(command tmux list-windows -t "=$session" -F '#{window_id}')" || return $?
  current_window_count=0
  target_present=0
  while IFS= read -r window_id; do
    [ -n "$window_id" ] || continue
    current_window_count=$((current_window_count + 1))
    [ "$window_id" != "$target_window" ] || target_present=1
  done <<< "$window_ids_text"
  if ((target_present == 0)); then
    printf '%s\n' 'workspace_close_task: selected window already closed; no window was closed' >&2
    return 1
  fi
  if ((name_given)); then
    current_name="$(command tmux display-message -p -t "$target_window" '#{window_name}')" || return $?
    if [ "$current_name" != "$window_name" ]; then
      printf '%s\n' 'workspace_close_task: selected window name changed; no window was closed' >&2
      return 1
    fi
  fi
  if ((current_window_count == 1)); then
    printf 'workspace_close_task: closing the final window will also close session %s.\n' "$session"
  fi
  command tmux kill-window -t "$target_window" || return $?
  printf 'workspace_close_task: closed window %s in session %s.\n' "$target_name" "$session"
}

# set_tmux_title: rename the window containing this shell's tmux pane.
# Args: title words or --help. Returns 2 for an invalid title, otherwise the tmux status.
# Side effects: renames only the owning window; silently does nothing outside tmux.
function set_tmux_title() {
  if is_help_arg "${1:-}"; then
    printf '%s\n' 'set_tmux_title: rename the tmux window containing this shell
Usage: set_tmux_title <title...>
Joins title words with spaces; rejects empty titles and control characters.
Outside tmux, does nothing. Does not change the outer terminal title directly.'
    return 0
  fi
  local title="$*" window
  case "$title" in
  '' | *[[:cntrl:]]*)
    printf '%s\n' 'set_tmux_title: expected a nonempty title without control characters' >&2
    return 2
    ;;
  esac
  [ -n "${TMUX:-}" ] && [ -n "${TMUX_PANE:-}" ] || return 0
  has_persistent_binary tmux || {
    printf '%s\n' 'set_tmux_title: tmux is unavailable' >&2
    return 1
  }
  window="$(command tmux display-message -p -t "$TMUX_PANE" '#{window_id}')" || return $?
  command tmux rename-window -t "$window" "$title"
}

# Print a log header, then follow one file in the current foreground pane.
# Args: absolute log filename and initial line count. Returns the tail status.
# Side effects: writes the header to stdout and follows the file until interrupted.
function _monitor_logs_follow() {
  local file="$1" last="$2"
  if [ -t 1 ] && [ "${TERM:-dumb}" != dumb ]; then
    printf "\033[0;34m%s\033[0m\\n" "$file"
    hr
  else
    printf '%s\n' "$file" "$LINE_BREAK_HASH"
  fi
  printf 'Showing the last %s lines; following new output in the foreground.\n' "$last"
  command tail -n "$last" -f "$file"
}

# Follow readable log files in tmux windows through workspace_create or workspace_append_task.
# Args: [-last 0-1000000] [-session name] [-name window] [--detach] [--force] [--] file...
# Returns 2 for invalid input, otherwise the dependency/config/workspace status.
# Appends to an existing named session; --force kills and rebuilds that session.
function monitor_logs() {
  if is_help_arg "${1:-}"; then
    printf '%s\n' 'monitor_logs: follow one log file per tmux window (alias: tailf)
Usage: monitor_logs [-last N] [-session NAME] [-name NAME] [--detach] [--force] [--] FILE...
  -last, --last, -n N       initial lines, 0-1000000 (default: 200)
  -session, --session NAME  target session; letters, digits, underscores, and hyphens only
  -name, --name NAME        custom tab name; with multiple files, prefixes each basename
  --detach                 create or append without attaching
  --force                  kill the selected session and rebuild its windows
  --                       treat remaining arguments as filenames
Default session: tailf_session_<checksum of ordered absolute file paths>.
An existing named session gets one new window per log; a missing named session is created.
Each window prints its full path, a separator, and the selected line count before following output.
Headers use blue text without a background; terminal separators use hr. Non-terminal output stays plain.'
    return 0
  fi

  local last=200 max_last=1000000 session="" session_given=0 name="" name_given=0 detach=0 force=0
  local files=() workspace_options=() file folder checksum config index window_name last_index
  local -a append_options=()
  while [ "$#" -gt 0 ]; do
    case "$1" in
    -last | --last | -n | -session | --session | -name | --name)
      if [ "$#" -lt 2 ]; then
        printf 'monitor_logs: %s requires a value\n' "$1" >&2
        return 2
      fi
      case "$1" in
      -last | --last | -n) last="$2" ;;
      -session | --session)
        session="$2"
        session_given=1
        ;;
      -name | --name)
        name="$2"
        name_given=1
        ;;
      esac
      shift 2
      ;;
    --detach | --force)
      workspace_options+=("$1")
      case "$1" in --detach) detach=1 ;; --force) force=1 ;; esac
      shift
      ;;
    --)
      shift
      files+=("$@")
      break
      ;;
    -*)
      printf 'monitor_logs: unknown option: %s\n' "$1" >&2
      return 2
      ;;
    *)
      files+=("$1")
      shift
      ;;
    esac
  done

  case "$last" in
  '' | *[!0-9]*)
    printf 'monitor_logs: -last must be an integer in 0-%s\n' "$max_last" >&2
    return 2
    ;;
  esac
  if [ "${#last}" -gt 7 ] || [ "$last" -gt "$max_last" ]; then
    printf 'monitor_logs: -last must be an integer in 0-%s\n' "$max_last" >&2
    return 2
  fi
  last=$((10#$last))
  if ((session_given)); then
    case "$session" in
    '' | *[!a-zA-Z0-9_-]*)
      printf '%s\n' 'monitor_logs: session name must contain only letters, digits, underscores, and hyphens' >&2
      return 2
      ;;
    esac
  fi
  if ((name_given)); then
    case "$name" in
    '' | *[[:cntrl:]]*)
      printf '%s\n' 'monitor_logs: name must be nonempty and contain no control characters' >&2
      return 2
      ;;
    esac
  fi
  if [ "${#files[@]}" -eq 0 ]; then
    printf '%s\n' 'monitor_logs: provide at least one log file' >&2
    return 2
  fi

  for index in "${!files[@]}"; do
    file="${files[index]}"
    case "$file" in
    *[[:cntrl:]]*)
      printf '%s\n' 'monitor_logs: filenames must not contain control characters' >&2
      return 2
      ;;
    esac
    if [ ! -f "$file" ] || [ ! -r "$file" ]; then
      printf 'monitor_logs: expected a readable regular file: %s\n' "$file" >&2
      return 2
    fi
    case "$file" in
    /*) ;;
    *) file="$PWD/$file" ;;
    esac
    folder=$(cd -P -- "${file%/*}" && pwd -P) || return 1
    files[index]="${folder%/}/${file##*/}"
  done

  _workspace_require || return 1
  if ((! session_given)); then
    # NUL delimiters keep differently split filename lists distinct; this is not a security hash.
    checksum=$(printf '%s\0' "${files[@]}" | command cksum) || return 1
    session="tailf_session_${checksum%% *}"
  fi

  if ((session_given && ! force)) && command tmux has-session -t "=$session" > /dev/null 2>&1; then
    last_index=$((${#files[@]} - 1))
    for index in "${!files[@]}"; do
      file="${files[index]}"
      if ((name_given)); then
        if [ "${#files[@]}" -eq 1 ]; then window_name="$name"; else window_name="$name - ${file##*/}"; fi
      else
        window_name="${file##*/}"
      fi
      append_options=(--session "$session" --name "$window_name")
      if ((detach || index < last_index)); then append_options+=(--detach); fi
      workspace_append_task "${append_options[@]}" -- _monitor_logs_follow "$file" "$last" || return $?
    done
    return 0
  fi

  config=$(command jq -cn --arg session "$session" --arg last "$last" --arg name "$name" --argjson name_given "$name_given" --args '
    $ARGS.positional as $files
    | {session: $session, windows: [$files[] as $file | {
        name: (if $name_given == 1 then
          if ($files | length) == 1 then $name else $name + " - " + ($file | split("/") | last) end
        else ($file | split("/") | last) end),
        command: ("_monitor_logs_follow " + ($file | @sh) + " " + ($last | @sh))
      }]}
  ' -- "${files[@]}") || return 1
  workspace_create - ${workspace_options[@]+"${workspace_options[@]}"} <<< "$config"
}

# write a sample config named <datetime>.json plus a <datetime>.sh launcher inlining it
function workspace_sample_json() {
  if is_help_arg "${1:-}"; then
    (
      set -- "workspace_sample_json: write a starter workspace config named <datetime>.json
  Usage: workspace_sample_json [folder|file] [--stdout]
  Flags:
    --stdout   print the config instead of writing it
  Notes:
    writes into \$PWD unless given a folder, and prints the path it wrote so the
    result can be piped straight into workspace_create
    also writes an executable <stem>.sh beside it - the same config inlined as a
    'workspace_create - \"\$@\" << JSON_EOF' heredoc, run it as ./<stem>.sh [--force]
  Examples:
    workspace_sample_json                            # writes \$PWD/<datetime>.json, prints that path
    workspace_sample_json $WORKSPACE_CONFIG_FOLDER   # writes <datetime>.json into that folder instead
    workspace_sample_json my_project.json            # writes exactly that filename
    workspace_sample_json --stdout                   # prints the config, writes nothing
    workspace_create \"\$(workspace_sample_json)\"       # scaffold a config and build it in one go"
      IFS=' '
      printf '%s\n' "$*"
    )
    return 1
  fi

  local stamp target="" arg to_stdout=false
  for arg in "$@"; do
    if [ "$arg" = "--stdout" ]; then
      to_stdout=true
    elif [ -z "$target" ]; then
      target="$arg"
    fi
  done

  ## one stamp for both names - calling date twice can straddle a second
  stamp=$(date +%Y-%m-%d_%H-%M-%S)

  ## commands are deliberately boring and always present: a sample that assumes
  ## an editor or package manager fails on the machine you are trying it on.
  ## two windows, the first one focused and split into two side-by-side panes.
  ## read -d '' keeps the heredoc at top level (bash 3.2 breaks on a heredoc
  ## nested inside $( ... )); it returns non-zero at EOF, hence || true
  local json
  IFS= read -r -d '' json << JSON_EOF || true
{
  "session": "my_project_session_$stamp",
  "start_directory": "$PWD",
  "windows": [
    { "name": "shell", "focus": true, "layout": "even-horizontal",
      "panes": [
        { "name": "status", "shell_command": "git status --short --branch", "focus": true },
        { "shell_command": "git log --oneline -5", "sleep_before": 2 }
      ] },
    { "name": "logs", "command": "git log --oneline --graph --decorate -20" }
  ]
}
JSON_EOF
  json="${json%$'\n'}"

  if is_truthy "$to_stdout"; then
    printf '%s\n' "$json"
    return 0
  fi

  [ -n "$target" ] || target="$PWD"
  ## anything not ending in .json is a folder, existing or not - create it and
  ## name the file inside. Without this, `workspace_sample_json
  ## $WORKSPACE_CONFIG_FOLDER` on a fresh machine writes a FILE at that path and
  ## quietly breaks every later lookup.
  case "$target" in
  *.json) ;;
  *)
    safe_mkdir "$target" || return 1
    target="$target/$stamp.json"
    ;;
  esac
  printf '%s\n' "$json" > "$target" || return 1

  ## sibling launcher: same config inlined on stdin, no file lookup at run time.
  ## <stem>.json -> <stem>.sh. Plain bash has no workspace_create, so the
  ## script loads the profile first when the function is missing.
  local sh_target="${target%.json}.sh"
  {
    printf '%s\n' '#!/usr/bin/env bash' \
      '# workspace launcher - pass --force / --detach through to workspace_create' \
      'type workspace_create > /dev/null 2>&1 || . "$HOME/.bash_syle"' \
      '' \
      "workspace_create - \"\$@\" << 'JSON_EOF'"
    printf '%s\n' "$json"
    printf '%s\n' 'JSON_EOF'
  } > "$sh_target" || return 1
  command chmod 755 "$sh_target"
  printf '%s\n' "workspace_sample_json: launcher written to $sh_target" >&2

  printf '%s\n' "$target"
}

# snapshot a live session back into a config - the cheap knockoff of `tmuxp freeze`
function workspace_freeze() {
  if is_help_arg "${1:-}"; then
    printf '%s\n' "workspace_freeze: snapshot a running tmux session into a workspace JSON config
  Usage: workspace_freeze [session] [output.json] [--force]
  Flags:
    --force    overwrite an existing output file
  Notes:
    with no session, freezes the session you are currently in
    with no output file, prints to stdout - nothing is written anywhere
    with an output file, writes it relative to \$PWD and prints the path it wrote
    captures windows, panes (with pane names), start directories, focus, a
    layout guess, and commands: a pane built by workspace_create gives back its
    exact command (and sleep_before); any other pane only reports its running
    process NAME ('tail -f app.log' freezes as 'tail'), and a plain shell's last
    typed command is not recoverable
    workspace_export writes the same capture to \$HOME/tmux_workspace_<stamp>.json
  Examples:
    workspace_freeze                                     # current session -> stdout, writes nothing
    workspace_freeze my_active_session                   # that session   -> stdout, writes nothing
    workspace_freeze my_active_session my_project.json   # writes \$PWD/my_project.json, prints that path
    workspace_freeze my_active_session my_project.json --force   # same, overwriting the existing file
    workspace_freeze my_active_session $WORKSPACE_CONFIG_FOLDER/my_project.json   # park it where
                                                         # workspace_create's <name> lookup finds it
    workspace_create \"\$(workspace_freeze my_active_session my_project.json)\"   # freeze, then rebuild"
    return 1
  fi

  _workspace_require || return 1

  local session="" out="" force=false arg
  for arg in "$@"; do
    if [ "$arg" = "--force" ]; then
      force=true
    elif [ -z "$session" ]; then
      session="$arg"
    elif [ -z "$out" ]; then
      out="$arg"
    fi
  done

  [ -n "$session" ] || session=$(tmux display-message -p '#{session_name}' 2> /dev/null)
  if [ -z "$session" ]; then
    printf '%s\n' "workspace_freeze: no session given and not inside tmux" >&2
    return 1
  fi
  if ! tmux has-session -t "=$session" 2> /dev/null; then
    printf '%s\n' "workspace_freeze: no such session: $session" >&2
    return 1
  fi

  ## one tmux call for the whole session, one row per PANE; jq builds the JSON
  ## so a window named `weird "name"` cannot produce an unparseable file.
  ## Fields are split on \x1f (a path or name may contain a tab).
  ## What each pane's command is recovered from, best first:
  ##   1. pane_start_command - a pane built by workspace_create started as
  ##      `bash -ic "<cmd>; exec bash"`, so the original command comes back
  ##      exactly, and a leading "starting in N seconds; sleep N;" becomes
  ##      sleep_before: N again. Two escape layers are undone, outer first:
  ##      tmux's own quoting of the format value (\\ and \"), then printf %q.
  ##   2. pane_current_command - the running PROCESS NAME only (`tail`, not
  ##      `tail -f app.log`), unless it is a bare shell.
  ## A plain shell's last typed command is NOT recoverable: it lives in that
  ## shell's history, which tmux cannot read.
  ## Layout is guessed from pane positions: one row -> even-horizontal, one
  ## column -> even-vertical, else tiled (tmux's exact layout string is not
  ## something workspace_create accepts).
  local sep=$'\x1f' json
  json=$(tmux list-panes -s -t "=$session" -F "#{window_index}${sep}#{window_name}${sep}#{window_active}${sep}#{pane_active}${sep}#{pane_current_path}${sep}#{pane_current_command}${sep}#{pane_start_command}${sep}#{@pane_name}${sep}#{pane_left}${sep}#{pane_top}" \
    | jq -R -s --arg session "$session" '
        def shell: test("^-?(bash|zsh|sh|fish)$");
        def startcmd:
          if test("^\"bash -ic ") then
            .[10:-1] | gsub("\\\\(?<c>.)"; .c) | gsub("\\\\(?<c>.)"; .c) | sub("; exec bash$"; "")
          else "" end;
        [ split("\n")[] | select(length > 0) | split("\u001f")
          | { w: (.[0] | tonumber), wname: .[1], wactive: (.[2] == "1"),
              active: (.[3] == "1"), folder: .[4], cur: .[5],
              start: (.[6] | startcmd), pname: .[7],
              left: (.[8] | tonumber), top: (.[9] | tonumber) }
          | . + (if (.start | test("^echo .workspace: starting in [0-9]+ seconds.; sleep [0-9]+; "))
                 then (.start | capture("^echo .workspace: starting in (?<n>[0-9]+) seconds.; sleep [0-9]+; (?<rest>.*)$")
                       | { sleep_before: (.n | tonumber), cmd: .rest })
                 elif .start != "" then { cmd: .start }
                 elif (.cur | shell) then { cmd: "" }
                 else { cmd: .cur } end) ]
        | group_by(.w)
        | { session: $session,
            start_directory: ((flatten | map(select(.wactive and .active)))[0].folder // .[0][0].folder),
            windows: [ .[] | . as $ps | {
              name: $ps[0].wname,
              start_directory: $ps[0].folder,
              focus: $ps[0].wactive,
              layout: (if ($ps | length) == 1 then ""
                       elif ([$ps[].top] | unique | length) == 1 then "even-horizontal"
                       elif ([$ps[].left] | unique | length) == 1 then "even-vertical"
                       else "tiled" end),
              panes: [ $ps[] | {
                name: .pname,
                command: .cmd,
                start_directory: (if .folder == $ps[0].folder then "" else .folder end),
                sleep_before: .sleep_before,
                focus: (.active and ($ps | length) > 1)
              } | with_entries(select(.value != "" and .value != null and .value != false)) ]
            } | with_entries(select(.value != "" and .value != false)) ] }')

  if [ -z "$json" ]; then
    printf '%s\n' "workspace_freeze: captured nothing from $session" >&2
    return 1
  fi

  if [ -z "$out" ]; then
    printf '%s\n' "$json"
    return 0
  fi

  if [ -e "$out" ] && ! is_truthy "$force"; then
    printf '%s\n' "workspace_freeze: $out exists (pass --force to overwrite)" >&2
    return 1
  fi
  printf '%s\n' "$json" > "$out" || return 1
  printf '%s\n' "$out"
}

# export the current (or named) session to ~/tmux_workspace_<stamp>.json
## thin wrapper over workspace_freeze with a fixed, never-colliding default
## path - what the tmux right-click "Export Workspace" item runs. Inside tmux it
## also flashes the path in the status line, since a menu has no terminal to
## print to.
function workspace_export() {
  if is_help_arg "${1:-}"; then
    printf '%s\n' "workspace_export: save a running tmux session as a workspace JSON
  Usage: workspace_export [session] [file.json]
  With no file, writes \$HOME/tmux_workspace_<YYYY-MM-DD_HH-MM-SS>.json.
  The file name (minus .json) becomes the saved \"session\", so reopening the
  export builds a new session next to the original instead of replacing it.
  A leading ~ is expanded, .json is appended when missing, and an existing
  file is never overwritten. Prints the path it wrote.
  Same capture as workspace_freeze: session, windows, panes, pane names,
  start directories, layout guess, focus, and each pane's command where
  tmux can recover it. Reopen it with workspace_create <path>.
  The tmux right-click 'Export Workspace' item prompts for this path,
  prefilled with the default, via ~/.local/bin/sy-tmux-export.
  Examples:
    workspace_export                                   # the session you are in, default path
    workspace_export my_active_session                 # a named session, default path
    workspace_export my_active_session ~/api_setup     # -> ~/api_setup.json, session api_setup
    workspace_create \"\$(workspace_export)\" --force     # export, then rebuild it"
    return 1
  fi

  local session="${1:-}" out="${2:-}" name json
  [ -n "$out" ] || out="$HOME/tmux_workspace_$(date +%Y-%m-%d_%H-%M-%S).json"
  out=${out/#\~/$HOME}
  case "$out" in *.json) ;; *) out="$out.json" ;; esac

  ## session name = file name without .json. tmux rejects "." and ":" in
  ## session names, so those become "_".
  name=$(basename "$out" .json | tr '.:' '__')

  local fail=""
  if [ -z "$name" ]; then
    fail="workspace_export: empty file name: $out"
  elif [ -e "$out" ]; then
    fail="workspace_export: $out already exists - pick another name"
  elif [ ! -d "$(dirname "$out")" ]; then
    fail="workspace_export: folder does not exist: $(dirname "$out")"
  fi
  if [ -n "$fail" ]; then
    printf '%s\n' "$fail" >&2
    [ -z "${TMUX:-}" ] || tmux display-message "$fail"
    return 1
  fi

  json=$(workspace_freeze ${session:+"$session"}) || return 1
  printf '%s\n' "$json" | jq --arg name "$name" '.session = $name' > "$out" || return 1
  [ -z "${TMUX:-}" ] || tmux display-message "Workspace exported: $out (session $name)"
  printf '%s\n' "$out"
}

# attach to an already-running session by exact name, or pick one from a list
function workspace_open() {
  if is_help_arg "${1:-}"; then
    printf '%s\n' "workspace_open: attach to a tmux session that is already running
  Usage: workspace_open [session]
  Never builds anything - use workspace_create to build a session from JSON.
  With no name, or when the name does not exist, the running sessions are
  listed and you pick one by number (just Enter aborts).
  Examples:
    workspace_open my_project_session   # attach to it (switch-client if already inside tmux)
    workspace_open                      # list what is running and pick one by number"
    return 1
  fi

  _workspace_require || return 1

  local session="${1:-}"
  ## "=" forces an exact match - without it "api" also attaches to "api_staging"
  if [ -n "$session" ] && tmux has-session -t "=$session" 2> /dev/null; then
    _workspace_attach "$session"
    return $?
  fi
  if [ -n "$session" ]; then
    printf '%s\n' "workspace_open: no such session: $session" >&2
  fi

  local sessions
  sessions=$(tmux list-sessions -F '#{session_name}' 2> /dev/null)
  if [ -z "$sessions" ]; then
    printf '%s\n' "workspace_open: no tmux sessions running" >&2
    return 1
  fi

  ## the caller named nothing usable, so show what exists and let them choose.
  ## PS3/select needs a terminal; without one just print the list and fail.
  if [ ! -t 0 ]; then
    printf '%s\n' "workspace_open: available sessions:" >&2
    printf '%s\n' "$sessions" | sed 's/^/  /' >&2
    return 1
  fi

  local choice="" old_ps3="${PS3:-}"
  printf '%s\n' "workspace_open: available sessions:" >&2
  PS3="Open which session? (Enter to abort) "
  select choice in $sessions; do
    break
  done
  PS3="$old_ps3"

  if [ -z "$choice" ]; then
    printf '%s\n' "workspace_open: aborted" >&2
    return 1
  fi
  _workspace_attach "$choice"
}

# kill one session by exact name
function workspace_close() {
  if is_help_arg "${1:-}"; then
    printf '%s\n' "workspace_close: kill a single tmux session by exact name
  Usage: workspace_close <session>
  Examples:
    workspace_close my_project_session   # kills exactly that name, never a prefix match"
    return 1
  fi

  local session="$1"
  if [ -z "$session" ]; then
    printf '%s\n' "workspace_close: usage: workspace_close <session>" >&2
    return 1
  fi
  if ! tmux has-session -t "=$session" 2> /dev/null; then
    printf '%s\n' "workspace_close: no such session: $session" >&2
    return 1
  fi
  tmux kill-session -t "=$session" && printf '%s\n' "workspace_close: killed $session"
}

# kill every session, after showing what is about to die
function workspace_close_all() {
  if is_help_arg "${1:-}"; then
    printf '%s\n' "workspace_close_all: kill EVERY tmux session on this machine
  Usage: workspace_close_all [--force]
  Flags:
    --force    skip the confirmation prompt (-y also works)
  Warning:
    every process in every session dies and cannot be recovered - unsaved editor
    buffers, running builds, other people's agent sessions included
  Examples:
    workspace_close_all           # prints the list and the count, then asks y/N
    workspace_close_all --force   # kills everything with no prompt - scripts only"
    return 1
  fi

  local force=false
  if [ "${1:-}" = "--force" ] || [ "${1:-}" = "-y" ]; then
    force=true
  fi

  local sessions
  sessions=$(tmux list-sessions -F '#{session_name}' 2> /dev/null)
  if [ -z "$sessions" ]; then
    printf '%s\n' "workspace_close_all: no tmux sessions running"
    return 0
  fi

  ## destructive and unrecoverable - always show the list before asking
  printf '%s\n' "workspace_close_all: about to kill $(printf '%s\n' "$sessions" | wc -l | tr -d ' ') session(s):"
  printf '%s\n' "$sessions" | sed 's/^/  /'
  if ! is_truthy "$force"; then
    local reply=""
    printf 'Kill all of them? [y/N] '
    read -r reply
    case "$reply" in
    [yY] | [yY][eE][sS]) ;;
    *)
      printf '%s\n' "workspace_close_all: aborted"
      return 1
      ;;
    esac
  fi

  ## list captured before the loop, so a session started mid-teardown survives
  printf '%s\n' "$sessions" | while IFS= read -r s; do
    [ -n "$s" ] || continue
    tmux kill-session -t "=$s" 2> /dev/null && printf '%s\n' "workspace_close_all: killed $s"
  done
  return 0
}

# list running sessions with their window counts
function workspace_list() {
  if is_help_arg "${1:-}"; then
    printf '%s\n' "workspace_list: list running tmux sessions and their window counts
  Usage: workspace_list
  Examples:
    workspace_list   # one line per session: name, window count, attached/detached"
    return 1
  fi

  tmux list-sessions -F '#{session_name}	#{session_windows} windows	#{?session_attached,attached,detached}' 2> /dev/null \
    || printf '%s\n' "workspace_list: no tmux sessions running"
}

################################################################################
# --- Temp workspaces ---
################################################################################
# The no-JSON path: park one throwaway command in a tmux session so it survives
# the shell that launched it. No config file, no schema - straight to tmux.
# Everything shares $_WORKSPACE_TEMP_SESSION, so nothing has to name a session.
################################################################################

# run one command in the shared temp session, building the session if needed
function workspace_temp_create() {
  if is_help_arg "${1:-}"; then
    printf '%s\n' "workspace_temp_create: run a command in the shared temp tmux session
  Usage: workspace_temp_create [--force] [--detach] <command...>
  The session is always '$_WORKSPACE_TEMP_SESSION' - no config file, no session
  name to pick. When it already exists you are asked whether to kill and
  rebuild it; answering no (the default) attaches to the running session and
  leaves the command unrun.
  Flags:
    --force    kill the existing session and rebuild it, skipping the prompt
    --detach   build the session and return instead of attaching, for scripts
  Examples:
    workspace_temp_create htop                               # run htop in the temp session, attach
    workspace_temp_create --force 'make validate'            # rebuild without asking, then attach
    workspace_temp_create --force --detach long_running_job  # park it and return - the script form"
    return 1
  fi

  _workspace_require || return 1

  local force=false detach=false arg
  local cmd_parts=()
  for arg in "$@"; do
    case "$arg" in
    --force) force=true ;;
    --detach) detach=true ;;
    *) cmd_parts+=("$arg") ;;
    esac
  done

  local cmd="${cmd_parts[*]}"
  if [ -z "$cmd" ]; then
    printf '%s\n' "workspace_temp_create: no command given (see --help)" >&2
    return 1
  fi

  ## same policy as workspace_create: --force rebuilds outright, otherwise ask,
  ## and a no (also the unattended default) attaches to what is already running
  ## rather than killing someone's job. "=" forces an exact name match.
  if tmux has-session -t "=$_WORKSPACE_TEMP_SESSION" 2> /dev/null; then
    if is_truthy "$force" || prompt_yes_no "workspace_temp_create: session '$_WORKSPACE_TEMP_SESSION' already exists. Kill it and rebuild?"; then
      tmux kill-session -t "=$_WORKSPACE_TEMP_SESSION"
    else
      _workspace_attach_unless_detached "$detach" "$_WORKSPACE_TEMP_SESSION"
      return $?
    fi
  fi

  ## window carries the command's first word, so `workspace_list` reads usefully
  local window="${cmd_parts[0]##*/}"

  ## printf %q keeps quotes/apostrophes intact - tmux hands the string to sh.
  ## `exec bash` holds the window open after the command exits so output stays
  ## readable, matching workspace_create.
  local quoted
  quoted=$(printf '%q' "$cmd; exec bash")
  tmux new-session -d -s "$_WORKSPACE_TEMP_SESSION" -n "$window" -c "$PWD" "bash -ic $quoted" || return 1

  _workspace_attach_unless_detached "$detach" "$_WORKSPACE_TEMP_SESSION"
}

# attach to the shared temp session
function workspace_temp_open() {
  if is_help_arg "${1:-}"; then
    printf '%s\n' "workspace_temp_open: attach to the shared temp tmux session
  Usage: workspace_temp_open
  Thin wrapper over workspace_open pinned to '$_WORKSPACE_TEMP_SESSION'.
  Never builds anything - use workspace_temp_create for that.
  Examples:
    workspace_temp_open   # attach to '$_WORKSPACE_TEMP_SESSION', or say it is not running"
    return 1
  fi

  workspace_open "$_WORKSPACE_TEMP_SESSION"
}

# kill every temp session
function workspace_temp_close() {
  if is_help_arg "${1:-}"; then
    printf '%s\n' "workspace_temp_close: kill every temp tmux session
  Usage: workspace_temp_close
  Matches '$_WORKSPACE_TEMP_SESSION' and anything prefixed with it. Temp
  sessions are disposable by definition, so there is no prompt - every process
  inside them dies. Use workspace_close_all for non-temp sessions.
  Examples:
    workspace_temp_close   # kills '$_WORKSPACE_TEMP_SESSION' and anything prefixed with it"
    return 1
  fi

  _workspace_require || return 1

  local sessions
  sessions=$(tmux list-sessions -F '#{session_name}' 2> /dev/null | command grep "^$_WORKSPACE_TEMP_SESSION")
  if [ -z "$sessions" ]; then
    printf '%s\n' "workspace_temp_close: no temp sessions running"
    return 0
  fi

  ## list captured before the loop, so a session started mid-teardown survives
  printf '%s\n' "$sessions" | while IFS= read -r s; do
    [ -n "$s" ] || continue
    tmux kill-session -t "=$s" 2> /dev/null && printf '%s\n' "workspace_temp_close: killed $s"
  done
  return 0
}

# --- Aliases ---
## first letter of each word after "workspace", with two carve-outs:
##   ws / wst   bare prefix = create, the primary verb - so wsc is free for close
##              (create and close both start with c; nothing else collides)
##   wsls       workspace_list, NOT wsl - `wsl` is the Windows Subsystem for
##              Linux launcher and is on PATH under MinGW / Git Bash
alias ws="workspace_create"
alias wso="workspace_open"
alias wsls="workspace_list"
alias wsf="workspace_freeze"
alias wssj="workspace_sample_json"
alias wsc="workspace_close"
alias wsca="workspace_close_all"
alias wst="workspace_temp_create"
alias wsto="workspace_temp_open"
alias wstc="workspace_temp_close"
alias tailf="monitor_logs"

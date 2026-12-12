#!/usr/bin/env bash
################################################################################
# --- Prompt Helpers ---
################################################################################
# shows branch name, remote (if not origin), and ahead/behind counts
# cached: refreshes on branch change, after max_age seconds, or max_calls calls
# invalidated automatically by git() wrapper on state-changing commands
_git_branch_cache=""
_git_branch_last=""
_git_branch_count=0
_git_branch_time=0
_git_branch_max_age=1200 # 20 minutes
_git_branch_max_calls=30
function _invalidate_git_cache() {
  _git_branch_cache=""
  _git_branch_last=""
}
function _parse_git_branch_fetch() {
  local branch ahead behind remote remote_name info=""
  branch=$(git symbolic-ref --short HEAD 2> /dev/null) || return
  remote=$(git rev-parse --abbrev-ref --symbolic-full-name @{u} 2> /dev/null)
  if [ -n "$remote" ]; then
    remote_name="${remote%%/*}"
    [ "$remote_name" != "origin" ] && info+=" ${remote_name}/"
    ahead=$(git rev-list --count @{u}..HEAD 2> /dev/null)
    behind=$(git rev-list --count HEAD..@{u} 2> /dev/null)
    [ "$ahead" -gt 0 ] 2> /dev/null && info+=" +${ahead}"
    [ "$behind" -gt 0 ] 2> /dev/null && info+=" -${behind}"
  fi
  printf '%s\n' "[${branch}${info}]"
}
function parse_git_branch() {
  type -P git &> /dev/null || return
  local branch now
  branch=$(git symbolic-ref --short HEAD 2> /dev/null) || {
    _git_branch_cache=""
    _git_branch_last=""
    return
  }
  now=$(command date +%s)
  _git_branch_count=$((_git_branch_count + 1))
  # refresh on branch change, time expiry, or call count
  if [ "$branch" != "$_git_branch_last" ] || [ -z "$_git_branch_cache" ] || [ $((now - _git_branch_time)) -ge $_git_branch_max_age ] || [ $_git_branch_count -ge $_git_branch_max_calls ]; then
    _git_branch_cache=$(_parse_git_branch_fetch)
    _git_branch_last="$branch"
    _git_branch_time=$now
    _git_branch_count=0
  fi
  printf '%s\n' "$_git_branch_cache"
}

# shows local IP addresses; prompt reads a persistent cache and refreshes it asynchronously
_ifconfig2_cache=""
_ifconfig2_count=0
_ifconfig2_time=0
_ifconfig2_max_age=1800 # 30 minutes
_ifconfig2_max_calls=60
_ifconfig2_cache_file="${XDG_CACHE_HOME:-$HOME/.cache}/bashrc/ip-addresses"
_ifconfig2_cache_loaded=0
_ifconfig2_cache_present=0
_ifconfig2_refresh_pending=0
_ifconfig2_last_check_seconds=0
function _ifconfig2_fetch() {
  local out
  out=$(hostname -I 2> /dev/null | tr ' ' '\n' | grep '\.' | grep -v '^127\.' | sort -u | paste -sd',' -)
  if [ -z "$out" ]; then
    out=$(command ifconfig 2> /dev/null | grep 'inet ' | awk '{print $2}' | grep -v '^127\.' | sort -u | paste -sd',' -)
  fi
  printf '%s\n' "$out"
}
# Loads the last complete IP result so new shells can display it without probing interfaces.
function _ifconfig2_load_cache() {
  [ -f "$_ifconfig2_cache_file" ] || return 1
  {
    IFS= read -r _ifconfig2_time || return 1
    IFS= read -r _ifconfig2_cache || _ifconfig2_cache=""
  } < "$_ifconfig2_cache_file"
  case "$_ifconfig2_time" in
  '' | *[!0-9]*)
    _ifconfig2_time=0
    _ifconfig2_cache=""
    return 1
    ;;
  esac
  _ifconfig2_cache_present=1
  return 0
}
# Writes a fresh result in the background; a per-process temp file and rename keep reads atomic.
function _ifconfig2_refresh_background() {
  (
    local cache_folder="${_ifconfig2_cache_file%/*}" output refreshed_at temp_file
    umask 077
    command mkdir -p "$cache_folder" || exit 1
    output=$(_ifconfig2_fetch)
    refreshed_at=$(command date +%s) || exit 1
    temp_file="${_ifconfig2_cache_file}.tmp.$$"
    printf '%s\n%s\n' "$refreshed_at" "$output" > "$temp_file" || exit 1
    command mv -f "$temp_file" "$_ifconfig2_cache_file"
  ) < /dev/null > /dev/null 2>&1 &
}
# running ifconfig manually invalidates the in-memory IP cache and shows full output
function ifconfig() {
  _ifconfig2_cache=""
  _ifconfig2_cache_present=0
  _ifconfig2_refresh_pending=0
  command ifconfig "$@"
}
function ifconfig2() {
  if is_help_arg "${1:-}"; then
    printf '%s\n' "ifconfig2: show local IP addresses; use --background for stale-while-refresh output
  Usage: ifconfig2 [--background]"
    return 0
  fi
  if [ "${1:-}" = "--background" ]; then
    [ "$#" -eq 1 ] || return 2
    if [ "$_ifconfig2_cache_loaded" -eq 0 ]; then
      _ifconfig2_load_cache || true
      _ifconfig2_cache_loaded=1
      _ifconfig2_last_check_seconds=$SECONDS
      _ifconfig2_count=0
      if [ "$_ifconfig2_cache_present" -eq 0 ] || [ $(($(command date +%s) - _ifconfig2_time)) -ge "$_ifconfig2_max_age" ]; then
        _ifconfig2_refresh_pending=1
        _ifconfig2_refresh_background
      fi
    else
      _ifconfig2_count=$((_ifconfig2_count + 1))
      if [ "$_ifconfig2_refresh_pending" -eq 0 ] && { [ "$_ifconfig2_cache_present" -eq 0 ] || [ "$_ifconfig2_count" -ge "$_ifconfig2_max_calls" ] || [ $((SECONDS - _ifconfig2_last_check_seconds)) -ge "$_ifconfig2_max_age" ]; }; then
        local now
        now=$(command date +%s) || now=0
        _ifconfig2_last_check_seconds=$SECONDS
        _ifconfig2_count=0
        if [ "$_ifconfig2_cache_present" -eq 0 ] || [ $((now - _ifconfig2_time)) -ge "$_ifconfig2_max_age" ]; then
          _ifconfig2_refresh_pending=1
          _ifconfig2_refresh_background
        fi
      fi
    fi
    printf '%s\n' "$_ifconfig2_cache"
    return 0
  fi
  [ "$#" -eq 0 ] || return 2
  local now
  now=$(command date +%s) || return 1
  _ifconfig2_count=$((_ifconfig2_count + 1))
  if [ -z "$_ifconfig2_cache" ] || [ $((now - _ifconfig2_time)) -ge "$_ifconfig2_max_age" ] || [ "$_ifconfig2_count" -ge "$_ifconfig2_max_calls" ]; then
    _ifconfig2_cache=$(_ifconfig2_fetch)
    _ifconfig2_time=$now
    _ifconfig2_count=0
  fi
  printf '%s\n' "$_ifconfig2_cache"
}

# truncates deep paths, keeping last 3 parts full
function shorter_pwd_path() {
  local trim_count=3
  local current_path="${PWD/#$HOME/\~}"
  local splits result idx
  IFS='/' read -r -a splits <<< "$current_path"
  result=""

  for idx in "${!splits[@]}"; do
    if [ $idx -lt $((${#splits[@]} - $trim_count)) ]; then
      result+="${splits[$idx]:0:1}/"
    else
      result+="${splits[$idx]}/"
    fi
  done

  printf '%s\n' "${result%/}"
}

################################################################################
# --- Prompt ---
################################################################################
# 08:32:43PM U=04:32:43AM syle @ Sy-Omen45L 10.255.255.254,172.28.2.202
# ~/git/bashrc [master]
# >>>
export PS1="\[\e[2 q\]\$(get_time_prompt) \
\[\e[1;94m\]\u\[\e[m\] @ \
\[\e[1;95m\]\h \
\[\e[1;93m\]\$(ifconfig2)\[\e[m\]\n\
\[\e[1;31m\]\$(shorter_pwd_path)\[\e[m\] \
\[\e[1;36m\]\$(parse_git_branch)\[\e[m\]\n\
>>> "

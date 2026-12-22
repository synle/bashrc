# Shared Android/Fire TV ADB helpers. Sourced/included by platform scripts.

SETTINGS_APPLIED=""
ADB_USERS=""
_APP_RESULT_NOT_FOUND='Skipped - package not found'
_APP_RESULT_REMOVED='Removed'
_APP_RESULT_REMOVED_FOR='Removed for users'
_APP_RESULT_DISABLED_FOR='Disabled for users'

# --- Logging ---
_LOG_COLOR_RESET='\033[0m'
_LOG_COLOR_BLUE='\033[0;34m'
_LOG_COLOR_GREEN='\033[0;32m'
_LOG_COLOR_YELLOW='\033[0;33m'
_LOG_COLOR_RED='\033[0;31m'
_LOG_COLOR_GREY='\033[0;90m'

_log_color_enabled() {
  [ "${TERM:-}" != "dumb" ] && [ -t 1 ]
}

_log_error_color_enabled() {
  [ "${TERM:-}" != "dumb" ] && [ -t 2 ]
}

_log_color() {
  _log_color_code=$1
  _log_message=$2
  if _log_color_enabled; then
    printf '%b%s%b\n' "$_log_color_code" "$_log_message" "$_LOG_COLOR_RESET"
  else
    printf '%s\n' "$_log_message"
  fi
}

_log_failure() {
  _log_color "$_LOG_COLOR_RED" "$1"
}

_log_section() {
  _log_color "$_LOG_COLOR_BLUE" "$1"
}

_log_info() {
  _log_color "$_LOG_COLOR_GREY" "$1"
}

_log_success() {
  _log_color "$_LOG_COLOR_GREEN" "$1"
}

_log_warning() {
  _log_color "$_LOG_COLOR_YELLOW" "$1"
}

_log_error() {
  _log_message=$1
  if _log_error_color_enabled; then
    printf '%b%s%b\n' "$_LOG_COLOR_RED" "$_log_message" "$_LOG_COLOR_RESET" >&2
  else
    printf '%s\n' "$_log_message" >&2
  fi
}

# Run an Android command through the host's connected ADB device.
# stdin is redirected so ADB never consumes app-collection loop input.
_adb_shell() {
  adb shell "$@" < /dev/null
}

# Push local files or folders into a named folder under the connected device's Downloads collection.
_adb_push_to_downloads() {
  if [ "$#" -lt 2 ]; then
    _log_error ">>> usage: _adb_push_to_downloads <folder-name> <local-file-or-folder> [local-file-or-folder ...]"
    return 2
  fi

  _download_subfolder=$1
  shift
  case "$_download_subfolder" in
  "" | *[!A-Za-z0-9_-]*)
    _log_error ">>> invalid Android Downloads folder name: $_download_subfolder"
    return 2
    ;;
  esac

  for _download_source in "$@"; do
    if [ ! -f "$_download_source" ] && [ ! -d "$_download_source" ]; then
      _log_error ">>> local file or folder not found: $_download_source"
      return 1
    fi
  done

  _external_storage_folder=$(_adb_shell 'printf "%s" "${EXTERNAL_STORAGE:-/sdcard}"' 2> /dev/null | command tr -d '\r')
  case "$_external_storage_folder" in
  /*) ;;
  *) _external_storage_folder=/sdcard ;;
  esac
  case "$_external_storage_folder" in
  *[!A-Za-z0-9_./-]* | *..*)
    _log_error ">>> invalid Android external-storage folder: $_external_storage_folder"
    return 1
    ;;
  esac

  _android_download_folder="${_external_storage_folder%/}/Download/$_download_subfolder"
  if ! _adb_shell mkdir -p "$_android_download_folder"; then
    _log_error ">>> could not create Android Downloads folder: $_android_download_folder"
    return 1
  fi
  if ! adb push "$@" "$_android_download_folder/"; then
    _log_error ">>> could not push files to Android Downloads folder: $_android_download_folder"
    return 1
  fi
}

# Download the latest APK asset whose name starts with the supplied prefix from a GitHub repository.
_download_latest_github_release_apk() {
  if [ "$#" -ne 3 ]; then
    _log_error ">>> usage: _download_latest_github_release_apk <owner/repo> <asset-prefix> <output-file>"
    return 2
  fi

  _github_repository=$1
  _apk_asset_prefix=$2
  _apk_output_file=$3
  case "$_github_repository" in
  "" | *[!A-Za-z0-9._/-]* | */*/* | *..*)
    _log_error ">>> invalid GitHub repository: $_github_repository"
    return 2
    ;;
  esac
  case "$_apk_asset_prefix" in
  "" | *[!A-Za-z0-9._-]*)
    _log_error ">>> invalid APK asset prefix: $_apk_asset_prefix"
    return 2
    ;;
  esac
  if [ ! -d "${_apk_output_file%/*}" ]; then
    _log_error ">>> APK output folder does not exist: ${_apk_output_file%/*}"
    return 1
  fi
  if ! command -v curl > /dev/null 2>&1 || ! command -v jq > /dev/null 2>&1; then
    _log_error ">>> downloading a GitHub release APK requires curl and jq"
    return 1
  fi

  _release_api_url="https://api.github.com/repos/$_github_repository/releases/latest"
  if ! _apk_download_url=$(
    set -o pipefail
    curl -fsSL "$_release_api_url" \
      | jq -er --arg prefix "$_apk_asset_prefix" '
        .tag_name as $v
        | [
            .assets[]
            | select(.name | endswith(".apk"))
            | select(.name | startswith($prefix))
          ]
        | (map(select(.name == ($prefix + $v + ".apk")))[0] // .[0])
        | .browser_download_url // empty
      '
  ); then
    _log_error ">>> could not find a matching APK in the latest GitHub release: $_github_repository"
    return 1
  fi

  case "$_apk_download_url" in
  "https://github.com/$_github_repository/releases/download/"*) ;;
  *)
    _log_error ">>> rejected unexpected GitHub APK URL: $_apk_download_url"
    return 1
    ;;
  esac
  case "$_apk_download_url" in
  *[!A-Za-z0-9._~:/-]* | *..*)
    _log_error ">>> rejected unsafe GitHub APK URL: $_apk_download_url"
    return 1
    ;;
  esac

  _log_info ">>> downloading latest $_apk_asset_prefix APK from $_github_repository"
  if ! curl -fsSL "$_apk_download_url" -o "$_apk_output_file"; then
    _log_error ">>> APK download failed: $_apk_download_url"
    return 1
  fi
}

# Install or update one local APK on the connected Android device while retaining its app data.
_adb_install_apk() {
  if [ "$#" -ne 1 ] || [ ! -f "$1" ]; then
    _log_error ">>> usage: _adb_install_apk <local-apk-file>"
    return 2
  fi

  _log_info ">>> installing APK: $1"
  if ! adb install -r "$1"; then
    _log_error ">>> APK installation failed: $1"
    return 1
  fi
}

_adb_users() {
  if [ -n "$ADB_USERS" ]; then
    printf '%s\n' "$ADB_USERS"
    return 0
  fi
  ADB_USERS=$(_adb_shell pm list users 2> /dev/null | command tr -d '\r' | command awk -F'[{:]' '/UserInfo\{/ { print $2 }')
  if [ -z "$ADB_USERS" ]; then
    ADB_USERS=0
  fi
  printf '%s\n' "$ADB_USERS"
}

# Apply one setting and warn when the device does not keep the requested value.
_put_setting_checked() {
  _namespace=$1
  _key=$2
  _value=$3
  if ! _adb_shell settings put "$_namespace" "$_key" "$_value" > /dev/null 2>&1; then
    _log_error "WARNING: failed to set $_namespace/$_key=$_value"
    return 1
  fi
  _actual=$(_adb_shell settings get "$_namespace" "$_key" 2> /dev/null) || {
    _log_error "WARNING: failed to read back $_namespace/$_key"
    return 1
  }
  _actual=${_actual%$'\r'}
  if [ "$_actual" != "$_value" ]; then
    _log_error "WARNING: $_namespace/$_key expected=$_value actual=$_actual"
  fi
}

_put_setting() {
  SETTINGS_APPLIED="$SETTINGS_APPLIED$1 $2
"
  _log_info ">>> setting put $*"
  _put_setting_checked "$@"
}

_restore_setting() {
  SETTINGS_APPLIED="$SETTINGS_APPLIED$1 $2
"
  _log_info ">>> setting restore $*"
  _adb_shell settings delete "$@" > /dev/null 2>&1
}

restore_all_settings() {
  printf '%s\n' "$SETTINGS_APPLIED" | while IFS=' ' read -r setting_namespace setting_key; do
    [ -z "$setting_namespace" ] && continue
    _restore_setting "$setting_namespace" "$setting_key"
  done
  _log_success ">>> all settings restored to defaults"
}

# Return unique package names, one per line, excluding supplied package names.
_normalize_app_collection() {
  apps=$1
  excluded=$(printf '%s' "$2" | command tr '\r\n' '  ')
  printf '%s\n' "$apps" | command awk -v excluded="$excluded" '
    function trim(value) {
      sub(/^[[:space:]]*/, "", value)
      sub(/[[:space:]]*$/, "", value)
      return value
    }
    BEGIN {
      count = split(excluded, excluded_apps, /[[:space:]]+/)
      for (position = 1; position <= count; position++) {
        excluded_app = trim(excluded_apps[position])
        if (excluded_app != "") excluded_map[excluded_app] = 1
      }
    }
    {
      gsub(/\r/, "")
      sub(/#.*/, "")
      count = split($0, line_apps, /[[:space:]]+/)
      for (position = 1; position <= count; position++) {
        app = trim(line_apps[position])
        if (app != "" && !(app in excluded_map) && !(app in seen)) {
          seen[app] = 1
          print app
        }
      }
    }
  '
}

_count_app_collection() {
  _normalize_app_collection "$1" "" | command awk 'NF { count++ } END { print count + 0 }'
}

_disable_app() {
  APP_ACTION_DISABLED_USERS=""
  if ! _package_exists_any_user "$1"; then
    return 0
  fi
  if ! _package_enabled_any_user "$1"; then
    return 0
  fi
  while IFS= read -r _disable_user; do
    [ -z "$_disable_user" ] && continue
    if _attempt_app_command pm disable-user --user "$_disable_user" "$1"; then
      APP_ACTION_DISABLED_USERS=$(_append_action_user "$_disable_user" "$APP_ACTION_DISABLED_USERS")
    fi
  done << EOF
$(_adb_users)
EOF
  [ -n "$APP_ACTION_DISABLED_USERS" ]
}

# Run one package-manager command, storing combined output in APP_ACTION_OUTPUT.
# A zero exit status or a "Success" response counts as success.
_run_app_command() {
  APP_ACTION_OUTPUT=$(_adb_shell "$@" 2>&1)
  APP_ACTION_STATUS=$?
  if [ "$APP_ACTION_STATUS" -eq 0 ]; then
    return 0
  fi
  case "$APP_ACTION_OUTPUT" in
  *Success*) return 0 ;;
  esac
  return 1
}

# Run one package-manager command and append its command and output to APP_ACTION_ERROR on failure.
_attempt_app_command() {
  if _run_app_command "$@"; then
    return 0
  fi
  APP_ACTION_ERROR="$APP_ACTION_ERROR$*
$APP_ACTION_OUTPUT
"
  return 1
}

_append_action_user() {
  _action_user=$1
  _action_users=$2
  case " $_action_users " in
  *" $_action_user "*) printf '%s' "$_action_users" ;;
  *)
    if [ -z "$_action_users" ]; then
      printf '%s' "$_action_user"
    else
      printf '%s,%s' "$_action_users" "$_action_user"
    fi
    ;;
  esac
}

_action_users_csv() {
  _users_csv=""
  while IFS= read -r _csv_user; do
    [ -z "$_csv_user" ] && continue
    _users_csv=$(_append_action_user "$_csv_user" "$_users_csv")
  done << EOF
$(_adb_users)
EOF
  printf '%s' "$_users_csv"
}

# True when the package is installed for the current user.
package_exists() {
  _adb_shell pm list packages "$1" 2> /dev/null | command tr -d '\r' | command grep -Fxq "package:$1"
}

# True when the package is enabled for the current user.
package_enabled() {
  _adb_shell pm list packages -e "$1" 2> /dev/null | command tr -d '\r' | command grep -Fxq "package:$1"
}

_package_exists_any_user() {
  _any_user_pkg=$1
  while IFS= read -r _any_user; do
    [ -z "$_any_user" ] && continue
    if _adb_shell pm list packages -u --user "$_any_user" "$_any_user_pkg" 2> /dev/null | command tr -d '\r' | command grep -Fxq "package:$_any_user_pkg"; then
      return 0
    fi
  done << EOF
$(_adb_users)
EOF
  return 1
}

_package_enabled_any_user() {
  _enabled_pkg=$1
  while IFS= read -r _enabled_user; do
    [ -z "$_enabled_user" ] && continue
    if _adb_shell pm list packages -e --user "$_enabled_user" "$_enabled_pkg" 2> /dev/null | command tr -d '\r' | command grep -Fxq "package:$_enabled_pkg"; then
      return 0
    fi
  done << EOF
$(_adb_users)
EOF
  return 1
}

# Remove one package for every ADB user. Sets APP_ACTION_RESULT on success:
# Removed, Removed for users ..., Disabled for users ..., or Skipped.
_remove_app() {
  APP_ACTION_ERROR=""
  APP_ACTION_RESULT=""
  APP_ACTION_DISABLED_USERS=""
  APP_ACTION_REMOVED_USERS=""
  if ! _package_exists_any_user "$1"; then
    APP_ACTION_RESULT="$_APP_RESULT_NOT_FOUND"
    return 0
  fi
  _disable_app "$1" || true
  _remove_app_users=$(_adb_users)
  _remove_current_user=$(printf '%s\n' "$_remove_app_users" | command awk 'NF { print; exit }')
  if _attempt_app_command pm uninstall "$1"; then
    APP_ACTION_REMOVED_USERS=$(_append_action_user "$_remove_current_user" "$APP_ACTION_REMOVED_USERS")
  fi
  while IFS= read -r _remove_user; do
    [ -z "$_remove_user" ] && continue
    if _attempt_app_command pm uninstall -k --user "$_remove_user" "$1"; then
      APP_ACTION_REMOVED_USERS=$(_append_action_user "$_remove_user" "$APP_ACTION_REMOVED_USERS")
    fi
  done << EOF
$_remove_app_users
EOF
  if [ -n "$APP_ACTION_REMOVED_USERS" ] && [ "$APP_ACTION_REMOVED_USERS" = "$(_action_users_csv)" ]; then
    APP_ACTION_RESULT="$_APP_RESULT_REMOVED"
    APP_ACTION_ERROR=""
    return 0
  fi
  if ! _package_exists_any_user "$1"; then
    APP_ACTION_RESULT="$_APP_RESULT_NOT_FOUND"
    APP_ACTION_ERROR=""
    return 0
  fi
  if [ -n "$APP_ACTION_REMOVED_USERS" ] || [ -n "$APP_ACTION_DISABLED_USERS" ]; then
    APP_ACTION_RESULT=""
    if [ -n "$APP_ACTION_REMOVED_USERS" ]; then
      APP_ACTION_RESULT="$_APP_RESULT_REMOVED_FOR $APP_ACTION_REMOVED_USERS"
    fi
    if [ -n "$APP_ACTION_DISABLED_USERS" ]; then
      [ -z "$APP_ACTION_RESULT" ] || APP_ACTION_RESULT="$APP_ACTION_RESULT; "
      APP_ACTION_RESULT="$APP_ACTION_RESULT$_APP_RESULT_DISABLED_FOR $APP_ACTION_DISABLED_USERS"
    fi
    APP_ACTION_ERROR=""
    return 0
  fi
  return 1
}

_restore_app() {
  APP_ACTION_ERROR=""
  APP_ACTION_RESULT=""
  if ! _package_exists_any_user "$1"; then
    APP_ACTION_RESULT="$_APP_RESULT_NOT_FOUND"
    return 0
  fi

  _restore_app_users=$(_adb_users)
  _attempt_app_command cmd package install-existing "$1"
  _attempt_app_command pm enable "$1"
  while IFS= read -r _restore_app_user; do
    [ -z "$_restore_app_user" ] && continue
    _attempt_app_command cmd package install-existing --user "$_restore_app_user" "$1"
    _attempt_app_command pm enable --user "$_restore_app_user" "$1"
  done << EOF
$_restore_app_users
EOF

  _restore_app_verified=0
  while IFS= read -r _restore_app_user; do
    [ -z "$_restore_app_user" ] && continue
    if _adb_shell pm list packages --user "$_restore_app_user" -e "$1" 2> /dev/null | command tr -d '\r' | command grep -Fxq "package:$1"; then
      _restore_app_verified=1
    fi
  done << EOF
$_restore_app_users
EOF
  [ "$_restore_app_verified" = "1" ] || return 1

  APP_ACTION_RESULT="Restored"
  APP_ACTION_ERROR=""
  return 0
}

_log_app_action() {
  _app_action_app=$1
  _app_action_collection=$2
  _app_action_status=$3
  _app_action_name=$4
  _app_action_idx=$5
  _app_action_total=$6
  if [ "$_app_action_status" = "Success" ] && [ "$_app_action_name" = "$_APP_RESULT_NOT_FOUND" ]; then
    _app_action_status="Warning"
  fi
  _app_action_percentage=$((_app_action_idx * 100 / _app_action_total))
  _app_action_line=$(printf '>>> %s > %s > %s > %s > [%s/%s - %s%%]' "$_app_action_app" "$_app_action_collection" "$_app_action_status" "$_app_action_name" "$_app_action_idx" "$_app_action_total" "$_app_action_percentage")
  if [ "$_app_action_status" = "Success" ]; then
    _log_success "$_app_action_line"
  elif [ "$_app_action_status" = "Warning" ]; then
    _log_warning "$_app_action_line"
  else
    _log_failure "$_app_action_line"
  fi
}

# Create a temp file that collects failed package-action output.
_create_app_action_error_log() {
  log_dir=${TMPDIR:-/tmp}
  log_dir=${log_dir%/}
  command mktemp "${log_dir}/android-${1}-app-errors.XXXXXX"
}

# Append one failed package action and its command output to the error log.
_append_app_action_error() {
  {
    printf '=== %s ===\n' "$2"
    printf '%s' "$3"
    printf '\n'
  } >> "$1"
}

# Report collection failures to stderr without changing the action runner's status.
# Args: failure count, total count, error-log filename. Returns the logger status or 0.
_log_app_action_summary() {
  if [ -n "$3" ]; then
    _log_error ">>> $1/$2 failed; command output: $3"
  elif [ "$1" -gt 0 ]; then
    _log_error ">>> $1/$2 failed; could not create an error log"
  fi
}

# Remove or restore a named package collection, logging per-package outcomes and failures.
# Args: action, collection name, package list. Returns 0 unless summary logging fails.
_run_app_collection_action() {
  action=$1
  collection_name=$2
  apps=$3
  total=$(_count_app_collection "$apps")
  idx=0
  failures=0
  error_log=""
  normalized_apps=$(_normalize_app_collection "$apps" "")

  _log_section ">> ${action}_app_collection > ${collection_name} (${total} apps)..."

  if [ -z "$normalized_apps" ]; then
    return 0
  fi

  while IFS= read -r app; do
    [ -z "$app" ] && continue
    idx=$((idx + 1))
    if [ "$action" = "remove" ]; then
      if _remove_app "$app"; then
        _log_app_action "$app" "$collection_name" "Success" "$APP_ACTION_RESULT" "$idx" "$total"
        continue
      fi
      status_name="Not removed"
    else
      if _restore_app "$app"; then
        _log_app_action "$app" "$collection_name" "Success" "$APP_ACTION_RESULT" "$idx" "$total"
        continue
      fi
      status_name="Not restored"
    fi
    failures=$((failures + 1))
    if [ -z "$error_log" ]; then
      error_log=$(_create_app_action_error_log "$action")
    fi
    if [ -n "$error_log" ]; then
      _append_app_action_error "$error_log" "$app" "$APP_ACTION_ERROR"
    fi
    _log_app_action "$app" "$collection_name" "Error" "$status_name" "$idx" "$total"
  done << EOF
$normalized_apps
EOF

  _log_app_action_summary "$failures" "$total" "$error_log"
}

remove_app_collection() {
  _run_app_collection_action "remove" "${2:-collection}" "$1"
}

restore_app_collection() {
  _run_app_collection_action "restore" "${2:-collection}" "$1"
}

# Print the host selection state for one package:
# "enabled", "disabled", "mixed", or "none".
_app_links_selection_state() {
  _adb_shell cmd package get-app-links --user 0 "$1" 2> /dev/null | command tr -d '\r' | command awk '
    /Selection state:/ { in_selection = 1; next }
    in_selection && /^[[:space:]]*Enabled:[[:space:]]*$/ { section = "enabled"; next }
    in_selection && /^[[:space:]]*Disabled:[[:space:]]*$/ { section = "disabled"; next }
    in_selection && /^[[:space:]]+[^[:space:]]/ {
      if (section == "enabled") enabled++
      else if (section == "disabled") disabled++
    }
    END {
      if (enabled > 0 && disabled > 0) print "mixed"
      else if (enabled > 0) print "enabled"
      else if (disabled > 0) print "disabled"
      else print "none"
    }
  '
}

# Enable or reset supported-link handling for every package in a collection.
# "enable" turns user selection on for all declared hosts; "reset" disables it.
# The set command does not report domains it could not apply, so verify the
# resulting selection state before counting a package as handled.
# Args: action, collection name, package list. Returns 0 unless summary logging fails.
_run_app_links_action() {
  _links_action=$1
  _links_collection=$2
  _links_apps=$3
  _links_total=$(_count_app_collection "$_links_apps")
  _links_idx=0
  _links_failures=0
  _links_error_log=""
  _links_normalized=$(_normalize_app_collection "$_links_apps" "")

  _log_section ">> ${_links_action}_app_links > ${_links_collection} (${_links_total} apps)..."

  if [ -z "$_links_normalized" ]; then
    return 0
  fi

  if [ "$_links_action" = "reset" ]; then
    _links_selected=false
    _links_want=disabled
    _links_result="Reset"
  else
    _links_selected=true
    _links_want=enabled
    _links_result="Enabled"
  fi

  while IFS= read -r app; do
    [ -z "$app" ] && continue
    _links_idx=$((_links_idx + 1))
    if ! package_exists "$app"; then
      _log_app_action "$app" "$_links_collection" "Success" "$_APP_RESULT_NOT_FOUND" "$_links_idx" "$_links_total"
      continue
    fi
    APP_ACTION_ERROR=""
    _attempt_app_command cmd package set-app-links-user-selection --user 0 --package "$app" "$_links_selected" all
    _links_state=$(_app_links_selection_state "$app")
    if [ "$_links_state" = "$_links_want" ]; then
      _log_app_action "$app" "$_links_collection" "Success" "$_links_result" "$_links_idx" "$_links_total"
      continue
    fi
    if [ "$_links_state" = "none" ]; then
      _log_app_action "$app" "$_links_collection" "Warning" "No supported links" "$_links_idx" "$_links_total"
      continue
    fi
    _links_failures=$((_links_failures + 1))
    if [ -z "$_links_error_log" ]; then
      _links_error_log=$(_create_app_action_error_log "app-links")
    fi
    if [ -n "$_links_error_log" ]; then
      _append_app_action_error "$_links_error_log" "$app" "$APP_ACTION_ERROR selection=$_links_state"
    fi
    _log_app_action "$app" "$_links_collection" "Error" "Links $_links_state" "$_links_idx" "$_links_total"
  done << EOF
$_links_normalized
EOF

  _log_app_action_summary "$_links_failures" "$_links_total" "$_links_error_log"
}

# Enable supported app links for the given package collection.
enable_app_links() {
  _run_app_links_action "enable" "${2:-collection}" "$1"
}

# Return supported app links for the given package collection to disabled.
reset_app_links() {
  _run_app_links_action "reset" "${2:-collection}" "$1"
}

# Restrict background processing for one package to reduce battery use.
_restrict_app_background() {
  APP_ACTION_ERROR=""
  APP_ACTION_RESULT=""
  if ! package_exists "$1"; then
    APP_ACTION_RESULT="$_APP_RESULT_NOT_FOUND"
    return 0
  fi
  any_success=0
  _attempt_app_command dumpsys deviceidle whitelist "-$1" && any_success=1
  _attempt_app_command cmd appops set "$1" RUN_IN_BACKGROUND ignore && any_success=1
  _attempt_app_command cmd appops set "$1" RUN_ANY_IN_BACKGROUND ignore && any_success=1
  _attempt_app_command am set-standby-bucket "$1" restricted && any_success=1
  _attempt_app_command am force-stop "$1" && any_success=1
  if [ "$any_success" != "1" ]; then
    return 1
  fi
  APP_ACTION_RESULT="Restricted"
  APP_ACTION_ERROR=""
  return 0
}

# Restore standard background processing for one package.
_restore_app_background() {
  APP_ACTION_ERROR=""
  APP_ACTION_RESULT=""
  if ! package_exists "$1"; then
    APP_ACTION_RESULT="$_APP_RESULT_NOT_FOUND"
    return 0
  fi
  any_success=0
  _attempt_app_command dumpsys deviceidle whitelist "+$1" && any_success=1
  _attempt_app_command cmd appops set "$1" RUN_IN_BACKGROUND allow && any_success=1
  _attempt_app_command cmd appops set "$1" RUN_ANY_IN_BACKGROUND allow && any_success=1
  _attempt_app_command am set-standby-bucket "$1" active && any_success=1
  if [ "$any_success" != "1" ]; then
    return 1
  fi
  APP_ACTION_RESULT="Restored"
  APP_ACTION_ERROR=""
  return 0
}

# Restrict or restore background processing for every package in a collection.
# Args: action, collection name, package list. Returns 0 unless summary logging fails.
_run_app_background_action() {
  _bg_action=$1
  _bg_collection=$2
  _bg_apps=$3
  _bg_total=$(_count_app_collection "$_bg_apps")
  _bg_idx=0
  _bg_failures=0
  _bg_error_log=""
  _bg_normalized=$(_normalize_app_collection "$_bg_apps" "")

  _log_section ">> ${_bg_action}_app_background > ${_bg_collection} (${_bg_total} apps)..."

  if [ -z "$_bg_normalized" ]; then
    return 0
  fi

  while IFS= read -r app; do
    [ -z "$app" ] && continue
    _bg_idx=$((_bg_idx + 1))
    if [ "$_bg_action" = "restrict" ]; then
      if _restrict_app_background "$app"; then
        _log_app_action "$app" "$_bg_collection" "Success" "$APP_ACTION_RESULT" "$_bg_idx" "$_bg_total"
        continue
      fi
      _bg_status_name="Not restricted"
    else
      if _restore_app_background "$app"; then
        _log_app_action "$app" "$_bg_collection" "Success" "$APP_ACTION_RESULT" "$_bg_idx" "$_bg_total"
        continue
      fi
      _bg_status_name="Not restored"
    fi
    _bg_failures=$((_bg_failures + 1))
    if [ -z "$_bg_error_log" ]; then
      _bg_error_log=$(_create_app_action_error_log "app-background")
    fi
    if [ -n "$_bg_error_log" ]; then
      _append_app_action_error "$_bg_error_log" "$app" "$APP_ACTION_ERROR"
    fi
    _log_app_action "$app" "$_bg_collection" "Error" "$_bg_status_name" "$_bg_idx" "$_bg_total"
  done << EOF
$_bg_normalized
EOF

  _log_app_action_summary "$_bg_failures" "$_bg_total" "$_bg_error_log"
}

# Restrict background processing for the given package collection.
restrict_background_collection() {
  _run_app_background_action "restrict" "${2:-collection}" "$1"
}

# Restore background processing for the given package collection.
restore_background_collection() {
  _run_app_background_action "restore" "${2:-collection}" "$1"
}

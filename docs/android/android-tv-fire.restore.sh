#!/usr/bin/env bash

# Fire TV Stick restore - restore all removed apps and settings.
_log_section "[1/2] Restoring removed apps..."
restore_all_apps
_log_section "[2/2] Restoring settings to defaults..."
_restore_setting secure sleep_timeout
_restore_setting system screen_off_timeout
restore_all_settings
_log_success ">>> Fire TV restore complete"

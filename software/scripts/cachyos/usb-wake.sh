#!/usr/bin/env bash
# SOURCE software/bootstrap/common-functions.bash
# SOURCE software/scripts/cachyos/__prompts.common.bash
# SOURCE software/scripts/cachyos/setup/__helpers.bash

if [ "${IS_SETUP:-0}" = 1 ]; then
  setup_cachyos_load_flags || exit 1
  if [ "$CACHYOS_SETUP_USB_WAKE_CONFIGURE" = 1 ]; then
    # Install or refresh the USB wake unit and reload systemd.
    # Returns nonzero when prerequisites, backup, write, or reload fails.
    function _install_cachyos_usb_wake_service() {
      local service_file="/etc/systemd/system/usb-wake-all.service"
      printf '%s\n' '>>> USB wake: checking systemd and the Linux USB device tree.'
      if ! type -P systemctl > /dev/null || [ ! -d /sys/bus/usb/devices ]; then
        printf '%s\n' '>>> USB wake: systemd and the Linux USB device tree are required.' >&2
        return 1
      fi
      if [ -L "$service_file" ] || { [ -e "$service_file" ] && [ ! -f "$service_file" ]; }; then
        printf '%s\n' '>>> USB wake: refusing a non-regular service path.' >&2
        return 1
      fi

      if [ -e "$service_file" ]; then
        if [ ! -e "${service_file}.bak_original" ]; then
          sudo cp -p "$service_file" "${service_file}.bak_original" || return 1
        fi
        sudo cp -p "$service_file" "${service_file}.bak_latest" || return 1
      fi

      # shellcheck disable=SC2024
      if ! sudo tee "$service_file" > /dev/null << 'USB_WAKE_SERVICE'
[Unit]
Description=Enable wake-up for supported USB devices
After=systemd-udev-trigger.service

[Service]
Type=oneshot
ExecStart=/bin/sh -c 'status=0; for device in /sys/bus/usb/devices/*/power/wakeup; do [ -e "$$device" ] || continue; printf "USB wake: enabling %s\\n" "$$device"; if ! printf "enabled\\n" > "$$device"; then printf "USB wake: failed to enable %s\\n" "$$device" >&2; status=1; fi; done; exit "$$status"'

[Install]
WantedBy=multi-user.target
USB_WAKE_SERVICE
      then
        return 1
      fi
      sudo systemctl daemon-reload || return 1
    }

    if [ "$CACHYOS_SETUP_USB_KEEP_AWAKE" = 1 ]; then
      if _install_cachyos_usb_wake_service; then
        if ! sudo systemctl enable --now usb-wake-all.service; then
          printf '%s\n' '>>> USB wake service enable failed; continuing setup.' >&2
        fi
      else
        printf '%s\n' '>>> USB wake setup failed; continuing setup.' >&2
      fi
    elif ! disable_cachyos_usb_wake_service "/etc/systemd/system/usb-wake-all.service"; then
      printf '%s\n' '>>> USB wake disable failed; continuing setup.' >&2
    fi
  else
    printf '%s\n' '>>> Skipped USB wake configuration: no interactive choice was made.'
  fi
fi

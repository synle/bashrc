#!/usr/bin/env bash

# Shared environment constants and helpers sourced by run.sh (via BEGIN/END) and vite.config.js.
export TZ=UTC
export REPO_OWNER="synle" # GitHub owner of this repo and of personal repos
export REPO_PATH_IDENTIFIER="$REPO_OWNER/bashrc"
export REPO_BRANCH_NAME="main"
export BASH_SYLE_PATH="$HOME/.bash_syle"
export BASH_SYLE_COMMON_PATH="$HOME/.bash_syle_common"
export BASH_SYLE_CACHE_PATH="$HOME/.bash_syle_cache"
export BASH_PROFILE_CODE_REPO_RAW_URL="https://github.com/$REPO_PATH_IDENTIFIER/blob/HEAD" # https://github.com/synle/bashrc/blob/HEAD
# Personal root - one visible folder under $HOME owning everything this setup
# creates for the user rather than for a tool. `_extra` is the folder that
# already held the custom-tweaks staging (fonts, downloaded binaries, per-OS
# scratch), so adopting it as the root keeps ONE personal folder under $HOME
# instead of standing a second one beside it.
# THIS IS THE ONLY DECLARATION. Consumers derive their own subfolder from it and
# never write a second $HOME literal, and they read it DIRECTLY - no `${...:-...}`
# default anywhere else. A per-consumer default looks defensive but is a second
# declaration in disguise: the day this line moves, every copy goes on resolving
# happily to the old path and the surfaces disagree silently. Unset means run.sh
# never ran, and an obviously-broken path is the correct, visible outcome.
#   bash   "$SY_ROOT_FOLDER/<thing>" - run.sh re-exports it into
#          ~/.bash_syle_common, so interactive shells and profile partials see it
#   node   SY_ROOT_FOLDER in software/index.js, read from this same env var
#   docs   deployed LLM docs write the <<SY_ROOT_FOLDER>> / <<LLM_ROOT_FOLDER>>
#          placeholder, resolved to a real path by llm-common.js at deploy time
# NOTE: `make nuke` must never rm -rf this folder wholesale - it holds authored
# plan files that no re-run can regenerate. See the nuke target.
export SY_ROOT_FOLDER="$HOME/_extra"

# LLM home - every Sy-managed LLM artifact that lives outside a repo checkout
# (instructions/, plans/, skills/). Declared HERE rather than in llm-common.js
# because both surfaces need it and only common-env.sh reaches both: node reads
# it as an env var, and run.sh re-exports it into ~/.bash_syle_common so the
# shell dispatcher partial resolves the same folder without a second literal.
# All the LOGIC (the legacy-folder detector, symlink ownership) stays in
# software/scripts/advanced/llm/llm-common.js — this is only the location.
# Moving it means editing this line and adding a row to LLM_LEGACY_FOLDERS so a
# machine left holding the old folder is told about it rather than stranded.
export LLM_ROOT_FOLDER="$SY_ROOT_FOLDER/ai_llm"
export LIMITED_SUPPORT_OSES="is_os_android_termux,is_os_mingw64"
export ALL_OS_FLAGS="is_os_mac,is_os_ubuntu,is_os_chromeos,is_os_mingw64,is_os_android_termux,is_os_cachyos,is_os_arch_linux,is_os_steamos,is_os_redhat,is_os_windows,is_os_wsl"

# _detect_work_profile - Classify managed/work machines without changing non-macOS defaults.
#
# Default is personal (`0`) on every platform. On macOS only, the lowercased hostname
# must contain `.local` or `.lan`, or begin with `macbookpro.`, to stay personal.
# Set `_IS_WORK_PROFILE_OVERRIDE` to any truthy/falsy value to
# override this dynamic value, then rerun run.sh to refresh ~/.bash_syle_common.
# The presence check matters: an explicit `0` must override a detected work profile.
function _detect_work_profile() {
  is_work_profile=0
  if ((${is_os_mac:-0})); then
    local hostname
    hostname=$(command hostname 2> /dev/null | tr '[:upper:]' '[:lower:]')
    case "$hostname" in
    *".local"* | *".lan"* | macbookpro.*) is_work_profile=0 ;;
    *) is_work_profile=1 ;;
    esac
  fi

  if [ -n "${_IS_WORK_PROFILE_OVERRIDE+x}" ]; then
    local override
    override=$(printf '%s' "$_IS_WORK_PROFILE_OVERRIDE" | tr '[:upper:]' '[:lower:]')
    case "$override" in 1 | true | y | yes) is_work_profile=1 ;; *) is_work_profile=0 ;; esac
  fi

  export is_work_profile
}

# Detect physical battery to set is_system_laptop / is_system_desktop.
# Used by scripts that tune resource usage to expected power envelope
# (e.g. software/scripts/advanced/llm/ollama.profile.bash gates OLLAMA_NUM_PARALLEL
# and OLLAMA_KV_CACHE_TYPE on this flag).
#
# Detection cascade — first probe that yields a battery flips the host to laptop;
# every probe silent → desktop default. Order = cheap/local probes first, slow
# subprocess (powershell.exe cold-start) last so WSL/mingw64 setups don't stall
# 30-60s of silence on first invocation while CLR loads.
#   1. macOS: pmset -g batt | grep InternalBattery
#      - Laptops print "-InternalBattery-0 (id=...)"; iMac / Mac mini / Mac Studio
#        / Mac Pro print only the AC line, so grep -q exits 1. ~12ms, documented
#        in `man pmset`, present on every macOS since 10.5.
#   2. Linux / ChromeOS / Steam Deck / Termux: /sys/class/power_supply/BAT*
#      - The canonical Linux power-supply sysfs path. UPower, GNOME, KDE, and
#        every modern battery applet read from it. Works on Chromebooks
#        (Chrome OS Linux container), Steam Deck (handheld battery), and Termux
#        on Android (where it surfaces the phone's battery). Uses `ls` rather
#        than a glob expansion so it stays bash-3.2-safe.
#   3. powershell.exe Get-CimInstance Win32_Battery (Windows / WSL / mingw64)
#      - Last resort because WSL2's /sys/class/power_supply is sparse (no BAT*
#        device exposed) so step 2 misses laptops where Windows is the source
#        of truth. Guarded by `type -P powershell.exe` so native Linux skips
#        the spawn entirely, and capped with `timeout 5` so a cold/slow Windows
#        host can't stall the whole shell startup. 5s false-negative on a
#        heavily-loaded laptop is acceptable — this flag only tunes resource
#        envelopes, never correctness.
if type -P pmset > /dev/null 2>&1 && pmset -g batt 2> /dev/null | grep -q InternalBattery; then
  export is_system_laptop=1
  export is_system_desktop=0
elif ls /sys/class/power_supply/BAT* > /dev/null 2>&1; then
  export is_system_laptop=1
  export is_system_desktop=0
elif type -P powershell.exe > /dev/null 2>&1 \
  && [[ -n $(timeout 5 powershell.exe -Command "Get-CimInstance Win32_Battery" 2> /dev/null | tr -d '\r') ]]; then
  export is_system_laptop=1
  export is_system_desktop=0
else
  export is_system_laptop=0
  export is_system_desktop=1
fi

# _detect_game_system - Export 1 only when CachyOS OS detection matches.
function _detect_game_system() {
  is_system_gaming=0
  if ((${is_os_cachyos:-0})); then
    is_system_gaming=1
  fi
  export is_system_gaming
}

# Detect a GPU and its VRAM to set is_system_gpu (0/1) and system_gpu_vram_mib.
# Used to size local LLM pulls (software/scripts/advanced/llm/ollama-models.personal.js picks
# a model tier from system_gpu_vram_mib). Hardware does not change per session, so
# run.sh bakes both values into ~/.bash_syle_common instead of re-probing per shell.
#
# Probes (largest VRAM wins across all of them):
#   1. NVIDIA: nvidia-smi --query-gpu=memory.total (MiB, one line per GPU). Found on
#      PATH, or at /usr/lib/wsl/lib/nvidia-smi inside WSL2 where the Windows driver
#      projects it. Capped with `timeout 5` when available — a wedged driver can hang.
#   2. AMD (Linux amdgpu): /sys/class/drm/card*/device/mem_info_vram_total (bytes).
#   3. Apple Silicon: unified memory, counting only 2/3 of hw.memsize — the GPU can't
#      claim all of it and the OS + apps need the rest. Intel Macs report no GPU.
# GPU present but VRAM unreadable → system_gpu_vram_mib=0 (consumers treat it as the
# smallest tier). No probe hits → is_system_gpu=0.
export is_system_gpu=0
export system_gpu_vram_mib=0
_gpu_nvsmi=$(type -P nvidia-smi 2> /dev/null)
[ -z "$_gpu_nvsmi" ] && [ -x /usr/lib/wsl/lib/nvidia-smi ] && _gpu_nvsmi=/usr/lib/wsl/lib/nvidia-smi
if [ -n "$_gpu_nvsmi" ]; then
  is_system_gpu=1
  _gpu_timeout=""
  type -P timeout > /dev/null 2>&1 && _gpu_timeout="timeout 5"
  for _gpu_mib in $($_gpu_timeout "$_gpu_nvsmi" --query-gpu=memory.total --format=csv,noheader,nounits 2> /dev/null | tr -dc '0-9\n'); do
    [ "$_gpu_mib" -gt "$system_gpu_vram_mib" ] && system_gpu_vram_mib=$_gpu_mib
  done
fi
for _gpu_file in /sys/class/drm/card*/device/mem_info_vram_total; do
  [ -r "$_gpu_file" ] || continue
  is_system_gpu=1
  _gpu_bytes=$(tr -dc '0-9' < "$_gpu_file" 2> /dev/null)
  [ -n "$_gpu_bytes" ] || continue
  _gpu_mib=$((_gpu_bytes / 1024 / 1024))
  [ "$_gpu_mib" -gt "$system_gpu_vram_mib" ] && system_gpu_vram_mib=$_gpu_mib
done
if [ "$(sysctl -n hw.optional.arm64 2> /dev/null)" = "1" ]; then
  is_system_gpu=1
  _gpu_bytes=$(sysctl -n hw.memsize 2> /dev/null | tr -dc '0-9')
  [ -n "$_gpu_bytes" ] && _gpu_mib=$((_gpu_bytes / 1024 / 1024 * 2 / 3)) \
    && [ "$_gpu_mib" -gt "$system_gpu_vram_mib" ] && system_gpu_vram_mib=$_gpu_mib
fi
unset _gpu_nvsmi _gpu_timeout _gpu_mib _gpu_file _gpu_bytes

# --- Display / GUI Detection ---
# _detect_gui_flags - Single source of truth for "does this host have a display?".
# Sets and exports three 0/1 flags, mirroring the is_os_* / is_system_* convention:
#
#   is_gui_x11      1 iff $DISPLAY is set — an X11 (or XWayland / WSLg / Termux:X11)
#                   server is reachable. Picks x11-only tools (xclip, wmctrl, xrandr).
#   is_gui_wayland  1 iff $WAYLAND_DISPLAY is set — a Wayland compositor is reachable.
#                   Picks wayland-only tools (wl-copy/wl-paste, wlr-randr, swaymsg).
#   is_gui          1 iff a GUI surface exists at all. Use this for "should we
#                   install/run GUI apps?". mac and Windows always have a desktop
#                   session, so they are 1 unconditionally; every other platform
#                   needs an X11 or Wayland server.
#
# SSH sessions force is_gui=0: the remote box may well have a physical monitor, but
# nothing we launch there is visible to the person on the other end of the pipe, so
# GUI installs and window-manager calls are wasted work. is_gui_x11 deliberately
# stays 1 under `ssh -X` — X11 forwarding really does give xclip a working server.
#
# Cheap and side-effect free (pure env reads, no subprocess), so it is safe to call
# on every shell start. Re-callable: run `_detect_gui_flags` by hand after changing
# $DISPLAY in a live shell to refresh the flags.
#
# Overrides: $BASHRC_FORCE_IS_GUI / _X11 / _WAYLAND (set by run.sh from
# `--is_gui=0` and friends) win over detection. The override lives INSIDE this
# function rather than being exported over it afterwards because $BASH_ENV points
# every non-interactive bash at ~/.bash_syle_common, so the emitted install script
# — and every node heredoc it spawns — re-runs this function and would otherwise
# silently recompute the detected value back on top of the override.
#
# Consumers:
#   bash     ((is_gui)) / ((is_gui_x11)) / ((is_gui_wayland))
#   node     is_gui / is_gui_x11 / is_gui_wayland globals + exitIfNoGui() (software/index.js)
#
# Read by run.sh via $BASH_SYLE_COMMON_PATH (which invokes this after the is_os_*
# exports), so node inherits the flags as environment variables. Override for a
# single run with `./run --is_gui=0` to rehearse a headless install.
function _detect_gui_flags() {
  is_gui_x11=0 && [ -n "${DISPLAY:-}" ] && is_gui_x11=1
  is_gui_wayland=0 && [ -n "${WAYLAND_DISPLAY:-}" ] && is_gui_wayland=1

  is_gui=0
  if [ -n "${SSH_CONNECTION:-}" ] || [ -n "${SSH_CLIENT:-}" ]; then
    is_gui=0
  elif ((${is_os_mac:-0} || ${is_os_windows:-0} || is_gui_x11 || is_gui_wayland)); then
    is_gui=1
  fi

  # Explicit overrides win, and are applied last so they survive a re-detect.
  # Compared against a literal 0/1 rather than run through is_truthy so this
  # function stays dependency-free — it is declared into ~/.bash_syle_common and
  # runs in contexts where the other helpers may not be defined yet. run.sh
  # normalizes the user-supplied value to exactly "0" or "1" before exporting.
  case "${BASHRC_FORCE_IS_GUI:-}" in 0 | 1) is_gui="$BASHRC_FORCE_IS_GUI" ;; esac
  case "${BASHRC_FORCE_IS_GUI_X11:-}" in 0 | 1) is_gui_x11="$BASHRC_FORCE_IS_GUI_X11" ;; esac
  case "${BASHRC_FORCE_IS_GUI_WAYLAND:-}" in 0 | 1) is_gui_wayland="$BASHRC_FORCE_IS_GUI_WAYLAND" ;; esac

  export is_gui is_gui_x11 is_gui_wayland
}

# h1..h7 - print each argument on its own line in a fixed color, named after
# HTML headings so the level reads as emphasis. Functions, not aliases: aliases
# do not expand in non-interactive scripts.
#   h1 blue (banner title/body)  h2 cyan  h3 green  h4 yellow
#   h5 magenta                   h6 red   h7 gray
#   h1 "message"            prints "message" in blue
#   h3 "line 1" "line 2"    one green line per argument
function h1() { printf '\033[0;34m%s\033[0m\n' "$@"; }
function h2() { printf '\033[0;36m%s\033[0m\n' "$@"; }
function h3() { printf '\033[0;32m%s\033[0m\n' "$@"; }
function h4() { printf '\033[0;33m%s\033[0m\n' "$@"; }
function h5() { printf '\033[0;35m%s\033[0m\n' "$@"; }
function h6() { printf '\033[0;31m%s\033[0m\n' "$@"; }
function h7() { printf '\033[90m%s\033[0m\n' "$@"; }

# --- Shared prompt helpers ---
# BEGIN software/bootstrap/common-env-helpers.bash
# software/bootstrap/common-env-helpers.bash | 0af05532a071360de20a64236b23ff7c | 3.1 KB
# Shared shell helpers for truthy checks and terminal prompts.
# Keep these definitions side-effect free so setup can source them without host probes.

# is_help_arg <arg>: return 0 for a help request, otherwise 1, including missing input.
# Recognizes help, --help, -help, /help, -h, ?, -?, and /? case-insensitively; prints nothing.
# Use tr for Bash 3.2 and quote question-mark patterns so they cannot match arbitrary characters.
function is_help_arg() {
  local arg
  arg=$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')
  case "$arg" in
  help | --help | -help | /help | -h | '?' | '-?' | '/?') return 0 ;;
  *) return 1 ;;
  esac
}

# is_truthy <value>: check 1, true, y, or yes case-insensitively; missing values are false.
# Returns 0 for truthy values or help requests, otherwise 1; only help prints output.
function is_truthy() {
  if is_help_arg "${1:-}"; then
    printf '%s\n' "
      is_truthy: check if a value is truthy (1, true, y, yes — case-insensitive)
        is_truthy 1           returns 0 (success)
        is_truthy yes         returns 0 (success)
        is_truthy false       returns 1 (failure)
        is_truthy \"\${1:-}\" && do_something
    "
    return 0
  fi
  local _val
  _val=$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')
  case "$_val" in 1 | true | y | yes) return 0 ;; *) return 1 ;; esac
}

# prompt_yes_no <prompt> [default] - Ask for approval on the controlling terminal.
# Colors the question blue and options gray unless NO_COLOR is nonempty and not 0.
# The default choice is red; brackets and the alternate choice are gray.
# The default is N. Returns 0 for yes or an affirmative default; returns 1 for no, EOF, or no terminal.
function prompt_yes_no() {
  if is_help_arg "${1:-}"; then
    printf '%s\n' "
      prompt_yes_no: prompt the user with a yes/no question
        Usage: prompt_yes_no <prompt> [default]
        default: 'Y'/'N' or 1/0; defaults to 'N'.
        Returns 0 on yes or the affirmative default; 1 on no / EOF / no-tty.
        Example: prompt_yes_no 'Continue?' && do_thing
        Example: prompt_yes_no 'Skip step?' Y && skip_step
    "
    return 0
  fi
  local prompt="$1"
  local default="${2:-N}"
  local hint="[y/N]"
  local color_hint='\033[0;90m[y/\033[0;31mN\033[0;90m]\033[0m'
  case "$default" in
  [Yy]* | 1)
    hint="[Y/n]"
    color_hint='\033[0;90m[\033[0;31mY\033[0;90m/n]\033[0m'
    ;;
  esac

  # Probe /dev/tty by actually opening it. `[ -r /dev/tty ]` lies — the
  # device node always exists, but open() returns ENXIO when the process has
  # no controlling terminal (CI, daemons, piped shells).
  (: < /dev/tty) 2> /dev/null || return 1

  local reply=""
  if [ -n "${NO_COLOR:-}" ] && [ "$NO_COLOR" != 0 ]; then
    printf '%s %s ' "$prompt" "$hint" > /dev/tty
  else
    printf '\033[0;34m%s\033[0m %b ' "$prompt" "$color_hint" > /dev/tty
  fi
  read -r reply < /dev/tty || return 1
  reply="$(printf '%s\n' "$reply" | tr '[:lower:]' '[:upper:]' | xargs)"

  if [ -z "$reply" ]; then
    case "$default" in [Yy]* | 1) return 0 ;; esac
    return 1
  fi

  case "$reply" in Y | YES) return 0 ;; esac
  return 1
}
# END software/bootstrap/common-env-helpers.bash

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

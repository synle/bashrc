#!/usr/bin/env bash
{
  ################################################################################
  # ---- doctor.sh - Diagnostic checks for common issues ----
  #
  # Usage:
  #   bash doctor.sh          # Run all checks
  #   make doctor             # Same via Makefile
  ################################################################################

  _pass=0
  _warn=0
  _fail=0

  # Print a successful check for message $1 and increment the pass count; returns zero.
  function _check_pass() {
    printf '%s\n' "  [PASS] $1"
    _pass=$((_pass + 1))
  }
  # Print a warning for message $1 and increment the warning count; returns zero.
  function _check_warn() {
    printf '%s\n' "  [WARN] $1"
    _warn=$((_warn + 1))
  }
  # Print a failed check for message $1 and increment the failure count; returns zero.
  function _check_fail() {
    printf '%s\n' "  [FAIL] $1"
    _fail=$((_fail + 1))
  }

  printf '%s\n' "Running diagnostics..."
  printf '%s\n' ""

  ################################################################################
  # ---- Dependencies ----
  ################################################################################
  printf '%s\n' "== Dependencies =="

  # node
  if type -P node > /dev/null 2>&1; then
    _check_pass "node found ($(node -v 2> /dev/null))"
  else
    _check_fail "node not found - install Node.js, then run 'make setup_local_full'"
  fi

  # npm
  if type -P npm > /dev/null 2>&1; then
    _check_pass "npm found ($(command npm -v 2> /dev/null))"
  else
    _check_fail "npm not found - install Node.js"
  fi

  # bash
  if type -P bash > /dev/null 2>&1; then
    _check_pass "bash found ($(bash --version | head -1 | grep -o '[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*' | head -1))"
  else
    _check_fail "bash not found"
  fi

  # git
  if type -P git > /dev/null 2>&1; then
    _check_pass "git found ($(git --version | grep -o '[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*' | head -1))"
  else
    _check_fail "git not found"
  fi

  # oxfmt via npm (optional)
  if type -P npx > /dev/null 2>&1; then
    _check_pass "npx found (for oxfmt formatting)"
  else
    _check_warn "npx not found - 'make format' may not work"
  fi

  # shfmt (optional)
  if type -P shfmt > /dev/null 2>&1; then
    _check_pass "shfmt found (for shell formatting)"
  else
    _check_warn "shfmt not found - shell formatting will be skipped in 'make format'"
  fi

  printf '%s\n' ""

  ################################################################################
  # ---- Node modules ----
  ################################################################################
  printf '%s\n' "== Node Modules =="

  if [ -d "node_modules" ]; then
    _check_pass "node_modules/ exists"
  else
    _check_fail "node_modules/ missing - run 'npm install'"
  fi

  if [ -f "package-lock.json" ] && [ -d "node_modules" ]; then
    # check if node_modules is stale relative to package.json
    if [ "package.json" -nt "node_modules" ]; then
      _check_warn "node_modules/ may be stale (package.json is newer) - run 'npm install'"
    else
      _check_pass "node_modules/ is up to date"
    fi
  fi

  printf '%s\n' ""

  ################################################################################
  # ---- Build Artifacts ----
  ################################################################################
  printf '%s\n' "== Build Artifacts =="

  if [ -d ".build" ]; then
    _build_file_count=$(find .build -type f 2> /dev/null | wc -l | tr -d ' ')
    if [ "$_build_file_count" -gt 0 ]; then
      _check_pass ".build/ contains $_build_file_count files"
    else
      _check_warn ".build/ exists but is empty - run 'make build'"
    fi

    # check if build artifacts are stale (older than source files)
    _newest_source=$(find software/scripts -name '*.js' -newer .build 2> /dev/null | head -1)
    if [ -n "$_newest_source" ]; then
      _check_warn ".build/ may be stale (source files are newer) - run 'make build'"
    else
      _check_pass ".build/ appears up to date"
    fi
  else
    _check_warn ".build/ directory missing - run 'make build'"
  fi

  printf '%s\n' ""

  ################################################################################
  # ---- Shell Syntax ----
  ################################################################################
  printf '%s\n' "== Shell Syntax =="

  _syntax_errors=0
  for sh_file in software/bootstrap/*.sh; do
    [ -f "$sh_file" ] || continue
    if bash -n "$sh_file" 2> /dev/null; then
      _check_pass "$sh_file syntax OK"
    else
      _check_fail "$sh_file has syntax errors"
      _syntax_errors=$((_syntax_errors + 1))
    fi
  done

  for sh_file in ./*.sh; do
    [ -f "$sh_file" ] || continue
    if bash -n "$sh_file" 2> /dev/null; then
      _check_pass "$sh_file syntax OK"
    else
      _check_fail "$sh_file has syntax errors"
      _syntax_errors=$((_syntax_errors + 1))
    fi
  done

  printf '%s\n' ""

  ################################################################################
  # ---- Profile & Marker Checks ----
  ################################################################################
  printf '%s\n' "== Profile & Markers =="

  BASH_SYLE_PATH="${HOME}/.bash_syle"

  if [ -f "$BASH_SYLE_PATH" ]; then
    _check_pass "~/.bash_syle exists ($(wc -c < "$BASH_SYLE_PATH" | tr -d ' ') bytes)"

    # check for mismatched BEGIN/END markers
    _begin_keys=$(grep -o '# BEGIN [^-].*' "$BASH_SYLE_PATH" 2> /dev/null | sed 's/# BEGIN //' | sort)
    _end_keys=$(grep -o '# END [^-].*' "$BASH_SYLE_PATH" 2> /dev/null | sed 's/# END //' | sort)

    _begin_only=$(comm -23 <(printf '%s\n' "$_begin_keys") <(printf '%s\n' "$_end_keys") 2> /dev/null)
    _end_only=$(comm -13 <(printf '%s\n' "$_begin_keys") <(printf '%s\n' "$_end_keys") 2> /dev/null)

    if [ -n "$_begin_only" ]; then
      while IFS= read -r key; do
        [ -z "$key" ] && continue
        _check_fail "Orphan BEGIN marker (no END): '$key'"
      done <<< "$_begin_only"
    fi

    if [ -n "$_end_only" ]; then
      while IFS= read -r key; do
        [ -z "$key" ] && continue
        _check_fail "Orphan END marker (no BEGIN): '$key'"
      done <<< "$_end_only"
    fi

    if [ -z "$_begin_only" ] && [ -z "$_end_only" ]; then
      _marker_count=$(printf '%s\n' "$_begin_keys" | grep -c . 2> /dev/null || printf '%s\n' 0)
      _check_pass "All BEGIN/END markers are paired ($_marker_count pairs)"
    fi
  else
    _check_warn "~/.bash_syle not found - run 'make setup_local_profile' to generate"
  fi

  # check source template markers
  for tpl_file in software/bootstrap/profile-core.sh software/bootstrap/profile-advanced.sh; do
    if [ -f "$tpl_file" ]; then
      _short_markers=$(grep -c '# BEGIN/END' "$tpl_file" 2> /dev/null || printf '%s\n' 0)
      _check_pass "$tpl_file has $_short_markers pre-placed markers"
    fi
  done

  printf '%s\n' ""

  ################################################################################
  # ---- build-include Markers ----
  ################################################################################
  printf '%s\n' "== Build-Include Markers =="

  for target_file in run.sh; do
    if [ -f "$target_file" ]; then
      # grep -c prints zero on no match; do not append another zero to the count.
      _has_begin=$(grep -c '# BEGIN software/' "$target_file") || _has_begin=0
      _has_end=$(grep -c '# END software/' "$target_file") || _has_end=0
      if [ "$_has_begin" -gt 0 ] && [ "$_has_begin" = "$_has_end" ]; then
        _check_pass "$target_file has $_has_begin build-include marker pair(s)"
      elif [ "$_has_begin" != "$_has_end" ]; then
        _check_fail "$target_file has mismatched build-include markers (BEGIN=$_has_begin, END=$_has_end)"
      fi
    fi
  done

  printf '%s\n' ""

  ################################################################################
  # ---- Common Directories & Files ----
  ################################################################################
  printf '%s\n' "== Common Directories & Files =="

  for _dir in "$HOME/.local/bin" "$HOME/.ssh" "$HOME/.ssh/sockets" "$HOME/.vim/pack/jetpack/opt"; do
    if [ -d "$_dir" ]; then
      _check_pass "$_dir exists"
    else
      _check_warn "$_dir missing - run 'make setup_local_full' to create"
    fi
  done

  for _file in "$HOME/.bash_profile" "$HOME/.bashrc" "$HOME/.gitconfig" "$HOME/.gitmessage" "$HOME/.hushlogin"; do
    if [ -f "$_file" ]; then
      _check_pass "$(basename "$_file") exists"
    else
      _check_warn "$(basename "$_file") missing - run 'make setup_local_full' to create"
    fi
  done

  printf '%s\n' ""

  ################################################################################
  # ---- Permissions ----
  ################################################################################
  printf '%s\n' "== Permissions =="

  if [ -d "$HOME/.ssh" ]; then
    _ssh_perm=$(stat -f '%Lp' "$HOME/.ssh" 2> /dev/null || stat -c '%a' "$HOME/.ssh" 2> /dev/null)
    if [ "$_ssh_perm" = "700" ]; then
      _check_pass "~/.ssh is 700"
    else
      _check_fail "~/.ssh is $_ssh_perm (expected 700)"
    fi
  fi

  if [ -f "$HOME/.ssh/id_rsa" ]; then
    _key_perm=$(stat -f '%Lp' "$HOME/.ssh/id_rsa" 2> /dev/null || stat -c '%a' "$HOME/.ssh/id_rsa" 2> /dev/null)
    if [ "$_key_perm" = "600" ]; then
      _check_pass "~/.ssh/id_rsa is 600"
    else
      _check_fail "~/.ssh/id_rsa is $_key_perm (expected 600) - SSH will refuse to use this key"
    fi
  else
    _check_warn "~/.ssh/id_rsa not found - no SSH private key"
  fi

  if [ -f "$HOME/.ssh/config" ]; then
    _cfg_perm=$(stat -f '%Lp' "$HOME/.ssh/config" 2> /dev/null || stat -c '%a' "$HOME/.ssh/config" 2> /dev/null)
    if [ "$_cfg_perm" = "600" ]; then
      _check_pass "~/.ssh/config is 600"
    else
      _check_fail "~/.ssh/config is $_cfg_perm (expected 600)"
    fi
  fi

  printf '%s\n' ""

  ################################################################################
  # ---- Git Config ----
  ################################################################################
  printf '%s\n' "== Git Config =="

  _git_email=$(git config --global user.email 2> /dev/null || true)
  if [ -n "$_git_email" ]; then
    _check_pass "git user.email is configured ($_git_email)"
  else
    _check_warn "git user.email not configured - run 'make setup_local_full' to set"
  fi

  _git_name=$(git config --global user.name 2> /dev/null || true)
  if [ -n "$_git_name" ]; then
    _check_pass "git user.name is configured ($_git_name)"
  else
    _check_warn "git user.name not configured"
  fi

  printf '%s\n' ""

  ################################################################################
  # ---- Rollback ----
  ################################################################################
  printf '%s\n' "== Rollback =="

  if [ -f "${HOME}/.bash_syle.bak" ]; then
    _bak_size=$(wc -c < "${HOME}/.bash_syle.bak" | tr -d ' ')
    _bak_date=$(stat -f '%Sm' -t '%Y-%m-%d %H:%M' "${HOME}/.bash_syle.bak" 2> /dev/null || stat -c '%y' "${HOME}/.bash_syle.bak" 2> /dev/null | cut -d. -f1)
    _check_pass "Rollback backup available (${_bak_size} bytes, ${_bak_date})"
  else
    _check_warn "No rollback backup found (~/.bash_syle.bak) - created on next './run'"
  fi

  printf '%s\n' ""

  ################################################################################
  # ---- Shell Startup ----
  ################################################################################
  printf '%s\n' "== Shell Startup =="

  _bench_file="${BASHRC_TEMP_ROOT_DIR:-${TMPDIR:-/tmp}/synle/bashrc}/bench_profile.json"
  if [ -f "$_bench_file" ]; then
    _bench_line=$(node -e 'const r=require(process.argv[1]);console.log(`${r.withinBudget?"ok":"over"} median ${r.medianMs}ms (budget ${r.budgetMs}ms, ${r.date})`)' "$_bench_file" 2> /dev/null)
    case "$_bench_line" in
    ok*) _check_pass "startup ${_bench_line#ok }" ;;
    over*) _check_warn "startup ${_bench_line#over } - over budget" ;;
    *) _check_warn "unreadable $_bench_file" ;;
    esac
  else
    _check_warn "no startup benchmark yet - run 'make bench_profile'"
  fi

  printf '%s\n' ""

  ################################################################################
  # ---- Summary ----
  ################################################################################
  printf '%s\n' "==============="
  printf '%s\n' "  PASS: $_pass  WARN: $_warn  FAIL: $_fail"
  printf '%s\n' "==============="

  if [ "$_fail" -gt 0 ]; then
    printf '%s\n' ""
    printf '%s\n' "Some checks failed. See above for details."
    exit 1
  elif [ "$_warn" -gt 0 ]; then
    printf '%s\n' ""
    printf '%s\n' "All checks passed with warnings."
    exit 0
  else
    printf '%s\n' ""
    printf '%s\n' "All checks passed."
    exit 0
  fi
}

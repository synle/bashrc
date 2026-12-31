#!/usr/bin/env bash
# SOURCE software/bootstrap/common-functions.bash

# software/scripts/_full-setup.sh
# Common dependencies - runs on all platforms before OS-specific deps (requires --setup)
# NOTE: Centralize all common mkdir, touch, chmod, and chown operations here.
# Do not scatter directory creation, file touches, or permission setup across individual scripts.

printf '%s\n' ">> Begin installing dependencies..."

if ! ((IS_CI)); then

  ################################################################################
  # ---- Git Email ----
  ################################################################################
  git_email="$(git config --global user.email 2> /dev/null || true)"
  if [ -z "$git_email" ]; then
    printf '%s\n' ">> Git email not configured; set it later with git config --global user.email <email>"
  fi

  ################################################################################
  # ---- SSH Key Setup ----
  ################################################################################
  if [ ! -f "$HOME/.ssh/id_rsa" ] || [ ! -s "$HOME/.ssh/id_rsa" ]; then
    rm -f "$HOME/.ssh/id_rsa" "$HOME/.ssh/id_rsa.pub"
    printf '%s\n' ">> SSH key not found (~/.ssh/id_rsa)"
    printf '%s\n' ">> Please add your SSH private key to ~/.ssh/id_rsa and public key to ~/.ssh/id_rsa.pub"
    if (: < /dev/tty) 2> /dev/null; then
      if prompt_yes_no "Have you added your SSH keys? If not, a default RSA key will be created with ssh-keygen." N; then
        printf '%s\n' ">> SSH keys added"
      elif has_persistent_binary ssh-keygen > /dev/null; then
        safe_mkdir "$HOME/.ssh"
        printf '%s\n' ">> Creating a default RSA key at ~/.ssh/id_rsa with ssh-keygen"
        if ! command ssh-keygen -t rsa -f "$HOME/.ssh/id_rsa"; then
          printf '%s\n' ">> SSH key generation failed; add your SSH keys manually later"
        fi
      else
        printf '%s\n' ">> ssh-keygen is unavailable; add your SSH keys manually later"
      fi
    else
      printf '%s\n' ">> No terminal; skipped SSH key setup"
    fi
  fi

  ################################################################################
  # ---- Common Config Files ----
  ################################################################################
  safe_touch "$HOME/.hushlogin" # suppress "Last login" banner in new terminal sessions
  safe_touch "$HOME/.bash_profile"
  safe_touch "$HOME/.bashrc"
  safe_touch "$HOME/.gitconfig"
  safe_touch "$HOME/.gitmessage"

  ################################################################################
  # ---- Common Directories ----
  ################################################################################
  printf '%s\n' ">> Creating common directories"
  safe_mkdir "$HOME/.local/bin"
  safe_mkdir "$HOME/.ssh/sockets"
  safe_mkdir "$HOME/.vim/autoload"

  ################################################################################
  # ---- Permissions ----
  # Fix ownership on home directories that curl|bash installers or sudo may
  # have created as root. safe_chown skips paths that do not exist.
  ################################################################################
  printf '%s\n' ">> Setting permissions"
  safe_chown "$HOME/.bash_profile"
  safe_chown "$HOME/.bashrc"
  safe_chown -R "$HOME/.bun"
  safe_chown -R "$HOME/.cargo"
  safe_chown -R "$HOME/.claude"
  safe_chown -R "$HOME/.config"
  safe_chown -R "$HOME/.fzf"
  safe_chown -R "$HOME/.local"
  safe_chown -R "$HOME/.ssh"
  safe_chown -R "$HOME/.temporalio"
  safe_chown -R "$HOME/.tmux"
  safe_chown -R "$HOME/.venv"
  safe_chown -R "$HOME/.vim"
  safe_chmod 700 "$HOME/.ssh"
  safe_chmod 600 "$HOME/.ssh/config"
  safe_chmod 600 "$HOME/.ssh/id_rsa"
  safe_chmod 644 "$HOME/.ssh/id_rsa.pub"

fi

/** Deploys shared Starship settings to the host and Windows homes and registers bash initialization. */
/**
 * Configure Starship for bash and, on WSL/Windows, for the Windows PowerShell prompt.
 * @returns {Promise<void>} Resolves after configuration and profile registration.
 * @throws {Error} If Windows home cannot be resolved or a configuration write fails.
 * @sideEffects Backs up and writes prompt configs and queues bash profile initialization.
 */
async function doWork() {
  /** @type {string} Shared configuration deployed unchanged to each target home. */
  const starshipConfig = await readText`software/scripts/advanced/starship-config.toml`;

  for (const target of is_os_windows ? ["host", "windows"] : ["host"]) {
    // Resolve Windows only after the host write, preserving partial-failure behavior.
    /** @type {string|undefined} Native home used by the current shell's prompt. */
    const configHome = target === "host" ? BASE_HOMEDIR_LINUX : getWindowUserBaseDir();
    if (!configHome) throw new Error("Windows user home could not be resolved for Starship configuration");
    /** @type {string} Native configuration folder for the current home. */
    const configFolder = path.join(configHome, ".config");
    /** @type {string} Prompt configuration backed up before replacement. */
    const configPath = path.join(configFolder, "starship.toml");
    log(">> Configuring starship prompt:", configPath);
    await mkdir(configFolder);
    await backupConfigFile(configPath);
    await writeText(configPath, starshipConfig);
  }

  // register starship init with bash profile, including the env var updates
  // that feed get_time, cached IP addresses, and shorter_pwd_path into starship env vars
  log(">>> Registering starship with bash profile");
  /** @type {string} Bash initialization and prompt-field updates registered in the managed profile. */
  const starshipProfile = code`
    if type -P starship &> /dev/null; then
      # a slow repo makes starship kill its git call and print
      # "Executing command ... timed out" to stderr on every single prompt render.
      # The timeout is already handled (see command_timeout in starship.toml); the
      # warning just spams the terminal, so keep only real errors.
      export STARSHIP_LOG=error

      # init starship first so it sets up its own PROMPT_COMMAND
      eval "$(starship init bash --print-full-init)"

      # plain time helper for starship env vars (no PS1 ANSI wrappers)
      # get_time() uses \001/\002 escapes that only work inside PS1
      function _starship_time() {
        local tz="$1"
        local datetime
        if [ "$tz" = "UTC" ]; then
          datetime=$(command date -u +'%I:%M:%S %p')
        elif [ -n "$tz" ]; then
          datetime=$(TZ="$tz" command date +'%I:%M:%S %p')
        else
          datetime=$(command date +'%I:%M:%S %p')
        fi
        printf '%s%s' "\${datetime% *}" "\${datetime##* }"
      }

      # Update prompt fields after Starship initialization without waiting for IP discovery.
      # Takes no arguments, exports display fields, and returns the final export status.
      function _starship_preexec() {
        export STARSHIP_LOCAL_TIME="$(_starship_time)"
        export STARSHIP_UTC_TIME="$(_starship_time 'UTC')"
        if ((is_work_profile)); then
          export STARSHIP_PROFILE_MARKER='💼'
        else
          export STARSHIP_PROFILE_MARKER='🏠'
        fi
        ifconfig2 --background > /dev/null
        # Keep machine-facing ifconfig2 output unchanged; space only the prompt list.
        export STARSHIP_IP_ADDR="\${_ifconfig2_cache//,/, }"
        export STARSHIP_SHORT_PWD="$(shorter_pwd_path)"
      }
      starship_precmd_user_func="_starship_preexec"

      # bash version is static, set once
      export STARSHIP_BASH_VER="\${BASH_VERSINFO[0]}.\${BASH_VERSINFO[1]}"
      if [ "$(id -u)" = "0" ]; then
        export STARSHIP_PROMPT_SYMBOL="#"
      else
        export STARSHIP_PROMPT_SYMBOL="$"
      fi

      # run once immediately so the first prompt has values
      _starship_preexec
    fi
  `;
  registerWithBashSyleProfile("starship prompt", starshipProfile);
}

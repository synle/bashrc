/** Install required CachyOS desktop applications and update AppImages by release version. */

/** @type {string} Applications folder shared with CachyOS and advanced Ghostty setup. */
const CACHYOS_APPLICATIONS_FOLDER = path.join(BASE_HOMEDIR_LINUX, "Applications");

/** @type {Array<{label: string, repo: string, fileName: (version: string) => string}>} AppImage assets required by CachyOS setup. */
const CACHYOS_APP_IMAGES = [
  {
    label: "Moonlight",
    repo: "moonlight-stream/moonlight-qt",
    fileName: (version) => `Moonlight-${version}-x86_64.AppImage`,
  },
  {
    label: "ProtonUp-Qt",
    repo: "DavidoTek/ProtonUp-Qt",
    fileName: (version) => `ProtonUp-Qt-${version}-x86_64.AppImage`,
  },
  {
    label: "Ghostty",
    repo: "pkgforge-dev/ghostty-appimage",
    fileName: (version) => `Ghostty-${version}-x86_64.AppImage`,
  },
];

/**
 * Reads the setup prompt flag that gates required CachyOS applications.
 * @returns {Promise<boolean>} True when the setup prompt enables these applications
 * @throws {Error} When the prompt file omits or duplicates the required flag
 */
async function _isCachyosApplicationSetupEnabled() {
  const promptState = await readText`${path.join(BASHRC_TEMP_DIR, "cachyos_setup_flags")}`;
  const matches = promptState.match(/^CACHYOS_SETUP_APPS=([01])$/gm) || [];
  if (matches.length !== 1) throw new Error("CachyOS setup prompt state is missing or invalid.");
  return matches[0] === "CACHYOS_SETUP_APPS=1";
}

/**
 * Runs the CachyOS required application installation steps.
 * @returns {Promise<void>} Resolves after Brave and each required AppImage are current
 * @throws {Error} When required prompt state, GUI access, or an application install fails
 */
async function doWork() {
  if (!IS_SETUP) return;
  if (!(await _isCachyosApplicationSetupEnabled())) {
    throw new Error("CachyOS setup stopped: required GUI applications are disabled in prompt state.");
  }
  if (!is_gui) throw new Error("CachyOS setup stopped: required GUI applications need a GUI session.");

  await mkdir(CACHYOS_APPLICATIONS_FOLDER);
  if (!(await pathExists(CACHYOS_APPLICATIONS_FOLDER, undefined, "folder"))) {
    throw new Error(`CachyOS setup stopped: could not create ${CACHYOS_APPLICATIONS_FOLDER}.`);
  }
  let installationFailed = false;

  try {
    const fullsetupLog = path.join(BASHRC_TEMP_DIR, "fullsetup.log");
    const quotedLogPath = `'${fullsetupLog.replace(/'/g, "'\\''")}'`;
    execBashSync(`flatpak install --user -y flathub com.brave.Browser < /dev/null >> ${quotedLogPath} 2>&1`, { timeout: 300_000 });
    log(">> Brave Browser >> Installing with Flatpak >> Success");
  } catch (error) {
    log(">> Brave Browser >> Installing with Flatpak >> Error:", error.message);
    installationFailed = true;
  }

  for (const app of CACHYOS_APP_IMAGES) {
    const destination = path.join(CACHYOS_APPLICATIONS_FOLDER, `${app.label}.AppImage`);
    try {
      if (!(await downloadAndInstallAppImage(app.repo, app.fileName, destination))) installationFailed = true;
    } catch (error) {
      log(`>> ${app.label} AppImage installation failed:`, error.message);
      installationFailed = true;
    }
  }

  if (installationFailed) {
    throw new Error("CachyOS setup finished with required application installation errors; review fullsetup.log.");
  }
}

/** Node.js Decky bundle builder, cache staging, and installation orchestration. */
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawn, spawnSync } = require("child_process");
const { LIMITS, readZip, writeZip } = require("./decky-zip.common.js");
const {
  REPO_ROOT,
  repositoryArchivePath,
  readRepositoryArchive,
  metadata,
  validatePackage,
  resolvePackages,
  loaderVersion,
} = require("./decky-packages.common.js");
/** Canonical selected Loader version and compact/rich package entries. */
const inventory = require("../../metadata/decky-packages.json");

/** Rolling release cache; package trust comes from the local pins, not remote metadata. */
const CACHE_URL = "https://github.com/synle/bashrc/releases/download/binary-cache/steamos-decky__bundle.zip";
/** Upstream Loader bootstrap, adapted only at its verified release selector to honor the exact inventory pin. */
const LOADER_URL = "https://github.com/SteamDeckHomebrew/decky-installer/releases/latest/download/install_release.sh";
/** GitHub tagged-release endpoint; never use a floating latest release for an explicit Loader pin. */
const LOADER_RELEASE_URL = "https://api.github.com/repos/SteamDeckHomebrew/decky-loader/releases/tags/v";
/** Verified upstream selector; drift rejects installation rather than silently installing an unselected release. */
const LOADER_SELECTOR =
  'RELEASE=$(curl -s \'https://api.github.com/repos/SteamDeckHomebrew/decky-loader/releases\' | jq -r "first(.[] | select(.prerelease == "false"))")';
/** Bound simultaneous artifact downloads without an additional runtime dependency. */
const DOWNLOAD_BATCH_SIZE = 3;

/** Download HTTPS URL (string) into destination (string); resolve void or reject on bounded curl failure. */
function download(url, destination) {
  if (!url.startsWith("https://")) return Promise.reject(new Error("download URL must use HTTPS"));
  return new Promise((resolve, reject) => {
    const child = spawn(
      "curl",
      [
        "-fsSL",
        "--connect-timeout",
        "15",
        "--max-time",
        "90",
        "--max-filesize",
        String(LIMITS.download),
        "--proto",
        "=https",
        "--proto-redir",
        "=https",
        url,
        "-o",
        destination,
      ],
      { stdio: ["ignore", "ignore", "inherit"], timeout: 100000, killSignal: "SIGKILL" },
    );
    child.on("error", reject);
    child.on("close", (status) => {
      if (status !== 0) return reject(new Error(`download failed status=${status}`));
      try {
        const size = fs.statSync(destination).size;
        if (size < 1 || size > LIMITS.download) throw new Error("download size must be between 1 and 256 MiB");
        resolve();
      } catch (error) {
        reject(error);
      }
    });
  });
}

/** Return validated cache payloads (Map) matching pins exactly; reject unsafe bundles, recover bad packages individually. */
function cachedPackages(payload, pins, report) {
  const members = readZip(payload);
  const allowed = new Set(["metadata.json", "decky_plugin/", "decky_css_loader/", ...pins.map((pin) => pin.path)]);
  for (const name of members.keys()) if (!allowed.has(name)) throw new Error("bundle contains an unselected member");
  const info = metadata(members, "metadata.json");
  if (info.schema_version !== 1 || !Array.isArray(info.packages))
    throw new Error("bundle metadata requires schema_version=1 and packages array");
  const records = new Map();
  for (const record of info.packages) {
    if (!record || typeof record !== "object" || typeof record.path !== "string" || records.has(record.path))
      throw new Error("bundle metadata requires unique package paths");
    records.set(record.path, record);
  }
  const accepted = new Map();
  for (const pin of pins) {
    const record = records.get(pin.path);
    if (
      !record ||
      Object.keys(record).length !== Object.keys(pin).length ||
      Object.keys(pin).some((key) => record[key] !== pin[key]) ||
      !members.has(pin.path)
    )
      continue;
    try {
      const bytes = members.get(pin.path).read();
      validatePackage(bytes, pin);
      accepted.set(pin.path, bytes);
    } catch (error) {
      report(`cache rejected package=${path.basename(pin.path)}: ${error.message}`);
    }
  }
  return accepted;
}

/** Return deterministic UTF-8 metadata bytes (Buffer) for trusted pins (object[]); no side effects. */
function metadataBytes(pins) {
  return Buffer.from(JSON.stringify({ schema_version: 1, packages: pins }, null, 2) + "\n");
}

/**
 * Stage selected archives in a private folder and return the successfully staged pins.
 * Strict callers reject on package failure; runtime installs can report one failed package and continue with others.
 * Cache is attempted first, and archive downloads run in batches of three. The caller owns the folder and its cleanup.
 * @param {string} folder - New private staging folder.
 * @param {object} options - Pins, repository, cache, downloader, reporter, and optional per-package failure handling.
 * @returns {Promise<object[]>} Successfully validated and staged package pins.
 * @throws {Error} On invalid arguments, folder setup failures, or strict-mode package failures.
 */
async function stage(
  folder,
  {
    pins: selections = inventory.decky_packages,
    repoRoot = REPO_ROOT,
    repositoryUrl = null,
    cacheUrl = CACHE_URL,
    downloader = download,
    report = (message) => process.stderr.write(`>>> Decky ${message}\n`),
    continueOnPackageFailure = false,
    onPackageFailure = () => {},
  } = {},
) {
  if (!Array.isArray(selections)) throw new Error("decky_packages must be an array");
  if (typeof onPackageFailure !== "function") throw new Error("onPackageFailure must be a function");
  const failedSelections = new Set();
  const failPackage = (selection, error, phase) => {
    if (!continueOnPackageFailure) throw error;
    failedSelections.add(selection);
    report(`phase=${phase} failed package=${selection?.name ?? "unknown"}: ${error.message}`);
    onPackageFailure(selection, error);
  };
  fs.mkdirSync(folder, { mode: 0o700 });
  if (repositoryUrl !== null) {
    if (typeof repositoryUrl !== "string" || !repositoryUrl.startsWith("https://")) throw new Error("repository URL must use HTTPS");
    repoRoot = path.join(folder, "repository");
    fs.mkdirSync(repoRoot);
    const local = selections.filter((entry) => entry && entry.url === undefined);
    for (let start = 0; start < local.length; start += DOWNLOAD_BATCH_SIZE) {
      const results = await Promise.allSettled(
        local.slice(start, start + DOWNLOAD_BATCH_SIZE).map(async (entry) => {
          const relative = repositoryArchivePath(entry.path);
          const target = path.join(repoRoot, relative);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          await downloader(repositoryUrl.replace(/\?raw=1$/, "") + relative, target);
          return target;
        }),
      );
      for (const [index, result] of results.entries()) {
        if (result.status === "rejected") failPackage(local[start + index], result.reason, "repository-download");
      }
    }
  }
  let pins;
  if (continueOnPackageFailure) {
    pins = [];
    const paths = new Set();
    const destinations = new Set();
    for (const selection of selections) {
      if (failedSelections.has(selection)) continue;
      try {
        const [pin] = resolvePackages([selection], repoRoot);
        const destination = `${pin.path.split("/")[0]}/${pin.root}`;
        if (paths.has(pin.path) || destinations.has(destination)) throw new Error("duplicate package path or installation root");
        paths.add(pin.path);
        destinations.add(destination);
        pins.push(pin);
      } catch (error) {
        failPackage(selection, error, "package-validation");
      }
    }
  } else {
    pins = resolvePackages(selections, repoRoot);
  }
  fs.mkdirSync(path.join(folder, "decky_plugin"));
  fs.mkdirSync(path.join(folder, "decky_css_loader"));
  let accepted = new Map();
  const cache = path.join(folder, "cache.zip");
  if (cacheUrl !== null) {
    report("phase=cache-download");
    try {
      await downloader(cacheUrl, cache);
      accepted = cachedPackages(fs.readFileSync(cache), pins, report);
    } catch (error) {
      report(`cache unavailable or invalid: ${error.message}; trying upstream`);
    }
  }
  const missing = pins.filter((pin) => !accepted.has(pin.path));
  for (let start = 0; start < missing.length; start += DOWNLOAD_BATCH_SIZE) {
    const results = await Promise.allSettled(
      missing.slice(start, start + DOWNLOAD_BATCH_SIZE).map(async (pin) => {
        report(`phase=${pin.local_path ? "repository-read" : "upstream-download"} package=${path.basename(pin.path)}`);
        const temporary = path.join(folder, path.basename(pin.path) + ".download");
        if (!pin.local_path) await downloader(pin.url, temporary);
        const payload = pin.local_path ? readRepositoryArchive(pin.local_path, repoRoot) : fs.readFileSync(temporary);
        validatePackage(payload, pin);
        accepted.set(pin.path, payload);
        if (!pin.local_path) fs.unlinkSync(temporary);
        return pin.path;
      }),
    );
    for (const [index, result] of results.entries()) {
      if (result.status === "rejected") failPackage(missing[start + index], result.reason, "package-download");
    }
  }
  const stagedPins = [];
  const availablePins = pins.filter((pin) => accepted.has(pin.path));
  for (const pin of availablePins) {
    try {
      fs.writeFileSync(path.join(folder, pin.path), accepted.get(pin.path), { flag: "wx", mode: 0o600 });
      stagedPins.push(pin);
      report(`phase=staged package=${path.basename(pin.path)}`);
    } catch (error) {
      failPackage(pin, error, "package-stage");
    }
  }
  try {
    fs.writeFileSync(path.join(folder, "metadata.json"), metadataBytes(stagedPins), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (!continueOnPackageFailure) throw error;
    report(`phase=metadata failed: ${error.message}`);
    onPackageFailure(null, error);
  }
  if (fs.existsSync(cache)) {
    try {
      fs.unlinkSync(cache);
    } catch (error) {
      if (!continueOnPackageFailure) throw error;
      report(`phase=cache-cleanup failed: ${error.message}`);
      onPackageFailure(null, error);
    }
  }
  return stagedPins;
}

/** Build deterministic repository/upstream bundle at output (string); reject without replacing previous output on failure. */
async function build(output, options = {}) {
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const work = fs.mkdtempSync(path.join(path.dirname(output), ".decky-build-"));
  try {
    const folder = path.join(work, "packages");
    const pins = await stage(folder, { ...options, cacheUrl: null });
    const entries = new Map([
      ["metadata.json", metadataBytes(pins)],
      ...pins.map((pin) => [pin.path, fs.readFileSync(path.join(folder, pin.path))]),
    ]);
    const payload = writeZip(entries);
    const accepted = cachedPackages(payload, pins, () => {});
    if (accepted.size !== pins.length) throw new Error("built bundle failed complete validation");
    const temporary = path.join(work, "bundle.zip");
    fs.writeFileSync(temporary, payload, { flag: "wx" });
    fs.renameSync(temporary, output);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** Execute a named program with args (string[]), inheriting diagnostics; throw on nonzero status or spawn failure. */
function command(program, args, options = {}) {
  const result = spawnSync(program, args, { stdio: ["ignore", "inherit", "inherit"], timeout: 300000, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${path.basename(program)} failed status=${result.status}`);
}

/**
 * Install Decky and validated packages for the invoking desktop user; continue after each package failure.
 * Requires Linux and a matching non-root HOME. Downloads and Desktop exports happen before installation.
 * Protected archive writes use sudo; failed Loader, package, or service operations are reported after remaining attempts.
 * @param {object} options - Trusted staging options, including optional package pins and downloader.
 * @returns {Promise<void>} Resolves after verification; rejects after all available package attempts if any operation fails.
 */
async function install(options = {}) {
  if (process.platform !== "linux") throw new Error("Decky requires a Linux desktop");
  const account = os.userInfo();
  const home = process.env.HOME;
  if (account.uid === 0 || !home || fs.realpathSync(home) !== fs.realpathSync(account.homedir))
    throw new Error("HOME must match a non-root invoking account");
  const desktop = path.join(home, "Desktop");
  const logFolder = path.join(desktop, "debug-logs");
  fs.mkdirSync(logFolder, { recursive: true, mode: 0o700 });
  const logFolderStat = fs.lstatSync(logFolder);
  if (!logFolderStat.isDirectory() || logFolderStat.isSymbolicLink()) throw new Error("Decky log folder must be a real directory");
  const startedAt = new Date().toISOString();
  const logHour = `${startedAt.slice(0, 4)}${startedAt.slice(5, 7)}${startedAt.slice(8, 10)}-${startedAt.slice(11, 13)}`;
  const logFile = path.join(logFolder, `${logHour}-decky-runtime.txt`);
  const log = fs.openSync(logFile, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600);
  fs.fchmodSync(log, 0o600);
  /** Persist phase diagnostics and display them; downloaded code is never executed by staging. */
  function report(message) {
    fs.writeSync(log, `${message}\n`);
    process.stderr.write(`${message}\n`);
  }
  report(`>>> Decky runtime log: ${logFile}`);
  const commandOptions = { stdio: ["ignore", log, log] };
  const failures = [];
  /** Record one failed phase and continue with remaining packages.
   * @param {string} phase - Failed operation phase.
   * @param {Error} error - Operation failure.
   * @param {object} [pin] - Package pin when one package failed.
   * @returns {void} Preserves the original error and reports the failure.
   */
  function recordFailure(phase, error, pin) {
    failures.push(error);
    report(`>>> Decky phase=${phase} failed${pin ? ` package=${path.basename(pin.path)}` : ""}: ${error.message}`);
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "decky-install-"));
  try {
    const folder = path.join(work, "packages");
    const pins = await stage(folder, {
      ...options,
      pins: options.pins ?? (options.inventory ?? inventory).decky_packages,
      report,
      continueOnPackageFailure: true,
      onPackageFailure: (pin, error) => recordFailure("package-stage", error, pin),
    });
    if (options.exportArchivesToDesktop) {
      report(">>> Decky step=1 archive-export");
      try {
        preservePackageArchives(folder, pins, desktop, report, (pin, error) => recordFailure("archive-export", error, pin));
      } catch (error) {
        recordFailure("archive-export", error);
      }
    } else {
      report(">>> Decky step=1 archive-export skipped");
    }
    report(">>> Decky step=2 package-install");
    let loaderFailed = false;
    try {
      const selectedVersion = loaderVersion(options.inventory ?? inventory);
      report(">>> Decky phase=loader-version-check");
      const releaseFile = path.join(work, "loader-release.json");
      await download(LOADER_RELEASE_URL + selectedVersion, releaseFile);
      if (fs.statSync(releaseFile).size > LIMITS.metadata) throw new Error("Loader release metadata exceeds 1 MiB");
      const release = JSON.parse(fs.readFileSync(releaseFile, "utf8"));
      if (
        !release ||
        typeof release !== "object" ||
        Array.isArray(release) ||
        typeof release.tag_name !== "string" ||
        !/^v?[0-9]+\.[0-9]+\.[0-9]+$/.test(release.tag_name) ||
        release.prerelease !== false ||
        release.draft !== false
      )
        throw new Error("Loader stable release metadata requires a stable tag_name, prerelease=false, and draft=false");
      if (release.tag_name.replace(/^v/, "") !== selectedVersion) throw new Error("Loader release does not match decky_loader_version");
      const service = path.join(home, "homebrew/services/PluginLoader");
      const versionFile = path.join(home, "homebrew/services/.loader.version");
      let installedVersion = "";
      try {
        fs.accessSync(service, fs.constants.X_OK);
        if (fs.statSync(path.join(home, "homebrew/plugins")).isDirectory()) {
          const version = fs.readFileSync(versionFile, "utf8").trim().replace(/^v/, "");
          if (/^[0-9]+\.[0-9]+\.[0-9]+$/.test(version)) installedVersion = version;
        }
      } catch (error) {
        if (!["ENOENT", "EACCES"].includes(error.code)) throw error;
        report(`>>> Decky Loader version unavailable code=${error.code}; selected version installation required`);
      }
      report(`>>> Decky phase=loader-version installed=${installedVersion || "unknown"} selected=${selectedVersion}`);
      if (installedVersion !== selectedVersion) {
        command("jq", ["--version"], commandOptions);
        const bootstrap = path.join(work, "install_release.sh");
        await download(LOADER_URL, bootstrap);
        const script = fs.readFileSync(bootstrap, "utf8");
        if (script.split("\n").filter((line) => line.startsWith("RELEASE=")).length !== 1 || !script.split("\n").includes(LOADER_SELECTOR))
          throw new Error("Loader bootstrap release selector changed; refusing an unpinned installation");
        fs.writeFileSync(bootstrap, script.replace(LOADER_SELECTOR, 'RELEASE=$(command cat -- "$1")'));
        command("sudo", ["bash", bootstrap, releaseFile], commandOptions);
        fs.accessSync(service, fs.constants.X_OK);
        if (!fs.statSync(path.join(home, "homebrew/plugins")).isDirectory())
          throw new Error("Decky Loader installation did not create its plugin folder");
        if (fs.readFileSync(versionFile, "utf8").trim().replace(/^v/, "") !== selectedVersion)
          throw new Error("Decky Loader installed version does not match decky_loader_version");
        report(`>>> Decky phase=loader-updated version=${selectedVersion}`);
      } else {
        report(`>>> Decky phase=loader-current version=${selectedVersion}; skipping Loader reinstall`);
      }
    } catch (error) {
      loaderFailed = true;
      recordFailure("loader", error);
    }
    for (const pin of pins) {
      const archive = path.join(folder, pin.path);
      const kind = pin.path.startsWith("decky_plugin/") ? "plugins" : "themes";
      report(`>>> Decky phase=install archive=${path.basename(archive)} kind=${kind} privilege=sudo`);
      try {
        command(
          "sudo",
          [process.execPath, path.join(__dirname, "decky-install.common.js"), archive, home, kind, String(account.uid), pin.sha256],
          commandOptions,
        );
      } catch (error) {
        recordFailure("install", error, pin);
      }
    }
    if (!loaderFailed || pins.length > 0) {
      report(">>> Decky phase=service-restart");
      try {
        command("sudo", ["systemctl", "restart", "plugin_loader.service"], commandOptions);
        command("sudo", ["systemctl", "is-active", "--quiet", "plugin_loader.service"], commandOptions);
        report(">>> Decky phase=service-active");
      } catch (error) {
        recordFailure("service", error);
      }
    }
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1)
      throw new Error(
        `${failures.length} Decky operation(s) failed after all available packages were attempted: ${failures
          .map((error) => error.message)
          .join("; ")}`,
      );
    report(">>> Decky phase=complete");
  } catch (error) {
    report(`>>> Decky phase=failed ${error.message}`);
    throw error;
  } finally {
    fs.closeSync(log);
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** Export selected archives to Desktop/decky and report each package failure without stopping later exports.
 * @param {string} packageFolder - Private folder containing validated package ZIPs.
 * @param {object[]} pins - Validated selected package pins.
 * @param {string} desktop - User Desktop folder.
 * @param {(message: string) => void} report - Diagnostic output callback.
 * @param {(pin: object, error: Error) => void} onFailure - Callback for a failed archive export.
 * @returns {void} Copies each valid archive under Desktop/decky.
 * @throws {Error} If the Desktop or export root cannot be created safely.
 */
function preservePackageArchives(packageFolder, pins, desktop, report, onFailure) {
  /** Create one Desktop folder component; reject links and non-directory entries.
   * @param {string} folder - Folder to create or verify.
   * @returns {void} Confirms a real directory exists.
   * @throws {Error} If creation fails or the entry is not a real directory.
   */
  function ensureFolder(folder) {
    try {
      fs.mkdirSync(folder, { mode: 0o700 });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    const entry = fs.lstatSync(folder);
    if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error(`Desktop archive folder is not a real directory: ${folder}`);
  }

  ensureFolder(desktop);
  const archiveRoot = path.join(desktop, "decky");
  ensureFolder(archiveRoot);
  for (const pin of pins) {
    try {
      const sourceFolder = path.posix.dirname(pin.path);
      const archiveName = path.posix.basename(pin.path);
      if (!["decky_plugin", "decky_css_loader"].includes(sourceFolder) || !/^[A-Za-z0-9_-]+_v[0-9.]+\.zip$/.test(archiveName))
        throw new Error("Desktop export requires a selected versioned Decky package archive");
      const source = path.join(packageFolder, sourceFolder, archiveName);
      const target = path.join(archiveRoot, archiveName);
      const payload = fs.readFileSync(source);
      if (crypto.createHash("sha256").update(payload).digest("hex") !== pin.sha256)
        throw new Error(`staged package hash changed before Desktop export: ${path.basename(source)}`);
      const temporaryFolder = fs.mkdtempSync(path.join(archiveRoot, ".decky-export-"));
      try {
        fs.writeFileSync(path.join(temporaryFolder, archiveName), payload, { flag: "wx", mode: 0o600 });
        fs.renameSync(path.join(temporaryFolder, archiveName), target);
      } finally {
        fs.rmSync(temporaryFolder, { recursive: true, force: true });
      }
      report(`>>> Decky package archive saved: ${target}`);
    } catch (error) {
      report(`>>> Decky phase=archive-export failed package=${path.basename(pin.path)}: ${error.message}`);
      onFailure(pin, error);
    }
  }
}

module.exports = { CACHE_URL, DOWNLOAD_BATCH_SIZE, download, validatePackage, stage, build, install };

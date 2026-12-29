import { afterEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import { spawnSync } from "child_process";
import zip from "../scripts/decky/decky-zip.common.js";
import runtime from "../scripts/decky/decky-runtime.common.js";

/** Test-owned workspaces, never a live desktop home. */
const folders = [];
/** Return a new private test workspace with executable fixture tools. */
function workspace() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "decky-consumer-"));
  folders.push(folder);
  fs.mkdirSync(path.join(folder, "bin"));
  return folder;
}

/** Prepare isolated desktop/tool fixtures and optionally run the installer with simulated platform and elevation.
 * @param {object} options - Fixture switches for Loader state, package type, failures, and selected package count.
 * @returns {{home: string, pin: object, pins?: object[], result?: import("child_process").SpawnSyncReturns<string>}} Fixture paths, pins, and optional process result.
 * @throws {Error} If fixture files or subprocess setup cannot be created.
 */
function runInstaller({
  existing = true,
  sudoStatus = 0,
  root = false,
  badHome = false,
  badCache = false,
  bootstrapFailure = false,
  fixtureOnly = false,
  packageKind = "plugin",
  desktopConflict = false,
  secondPackage = false,
  failInstallArchive = "",
  exportArchivesToDesktop = true,
} = {}) {
  const home = workspace();
  const theme = packageKind === "theme";
  const packageRoot = theme ? "Example Theme" : "Example";
  const archiveName = theme ? "Example_Theme_v1.2.3.zip" : "Example_v1.2.3.zip";
  const packagePath = `${theme ? "decky_css_loader" : "decky_plugin"}/${archiveName}`;
  const packageBytes = zip.writeZip(
    new Map(
      theme
        ? [[`${packageRoot}/theme.json`, Buffer.from('{"name":"Example Theme","version":"1.2.3","id":"example-theme"}')]]
        : [
            ["Example/plugin.json", Buffer.from('{"name":"Example"}')],
            ["Example/package.json", Buffer.from('{"version":"1.2.3"}')],
            ["Example/dist/index.js", Buffer.from("do not execute")],
          ],
    ),
  );
  const pin = {
    path: packagePath,
    name: packageRoot,
    version: "1.2.3",
    root: packageRoot,
    source: "https://example.test/source",
    url: "https://example.test/artifact.zip",
    sha256: crypto.createHash("sha256").update(packageBytes).digest("hex"),
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...(theme ? { theme_id: "example-theme" } : {}),
  };
  const pins = [pin];
  const packageBytesByPath = new Map([[pin.path, packageBytes]]);
  if (secondPackage) {
    const secondPath = "decky_plugin/Second_v1.2.3.zip";
    const secondBytes = zip.writeZip(
      new Map([
        ["Second/plugin.json", Buffer.from('{"name":"Second"}')],
        ["Second/package.json", Buffer.from('{"version":"1.2.3"}')],
        ["Second/dist/index.js", Buffer.from("second payload")],
      ]),
    );
    pins.push({
      path: secondPath,
      name: "Second",
      version: "1.2.3",
      root: "Second",
      source: "https://example.test/second",
      url: "https://example.test/second.zip",
      sha256: crypto.createHash("sha256").update(secondBytes).digest("hex"),
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
    });
    packageBytesByPath.set(secondPath, secondBytes);
  }
  const cache = zip.writeZip(
    new Map([["metadata.json", Buffer.from(JSON.stringify({ schema_version: 1, packages: pins }))], ...packageBytesByPath]),
  );
  fs.writeFileSync(path.join(home, "cache.zip"), cache);
  fs.writeFileSync(path.join(home, "bootstrap.sh"), fs.readFileSync("software/tests/fixtures/decky-loader-bootstrap.txt"));
  fs.writeFileSync(
    path.join(home, "bin/sudo"),
    `#!/bin/bash\nprintf '%s\\n' "$*" >> "$HOME/commands"\necho 'protected child diagnostic'\nif [ "$1" = bash ]; then\n  ${bootstrapFailure ? "exit 43" : 'mkdir -p "$HOME/homebrew/services" "$HOME/homebrew/plugins"; printf service > "$HOME/homebrew/services/PluginLoader"; chmod 755 "$HOME/homebrew/services/PluginLoader"; printf v4.0.0 > "$HOME/homebrew/services/.loader.version"'}\nfi\nif [ -n "$FAIL_INSTALL_ARCHIVE" ] && [[ "$*" == *decky-install.common.js*"$FAIL_INSTALL_ARCHIVE"* ]]; then exit 42; fi\nexit ${sudoStatus}\n`,
    { mode: 0o755 },
  );
  fs.writeFileSync(path.join(home, "bin/jq"), '#!/bin/bash\necho "fixture jq version"\n', { mode: 0o755 });
  fs.writeFileSync(
    path.join(home, "bin/curl"),
    `#!/bin/bash\ncase "$*" in\n  *api.github.com/repos/SteamDeckHomebrew/decky-loader/releases/tags/v*) printf '{"tag_name":"v4.0.0","prerelease":false,"draft":false}' > "\${@: -1}" ;;\n  *) cp "$HOME/bootstrap.sh" "\${@: -1}" ;;\nesac\n`,
    { mode: 0o755 },
  );
  if (existing) {
    fs.mkdirSync(path.join(home, "homebrew/services"), { recursive: true });
    fs.mkdirSync(path.join(home, "homebrew/plugins"));
    fs.writeFileSync(path.join(home, "homebrew/services/PluginLoader"), "existing service", { mode: 0o755 });
    fs.writeFileSync(path.join(home, "homebrew/services/.loader.version"), "v4.0.0\n");
  }
  if (desktopConflict) {
    const destination = path.join(home, "Desktop/decky");
    fs.mkdirSync(destination, { recursive: true });
    fs.writeFileSync(path.join(destination, archiveName), "pre-existing archive");
  }
  if (fixtureOnly) return { home, pin };
  const source = `const fs = require('fs');
    Object.defineProperty(process, 'platform', {value:'linux'});
    require('os').userInfo = () => ({uid:${root ? 0 : 12345},gid:23456,homedir:${JSON.stringify(badHome ? "/" : home)}});
    require(${JSON.stringify(path.resolve("software/scripts/decky/decky-runtime.common.js"))}).install({
      pins: ${JSON.stringify(pins)},
      exportArchivesToDesktop: ${exportArchivesToDesktop},
      downloader: async (_url, target) => { ${badCache ? 'throw new Error("fixture unavailable");' : 'fs.copyFileSync(process.env.HOME + "/cache.zip", target);'} }
    }).catch(error => { process.stderr.write(error.message + '\\n'); process.exitCode=1; });`;
  const result = spawnSync(process.execPath, ["-e", source], {
    encoding: "utf8",
    timeout: 15000,
    env: { ...process.env, HOME: home, FAIL_INSTALL_ARCHIVE: failInstallArchive, PATH: `${home}/bin:${process.env.PATH}` },
  });
  return { home, pin, pins, result };
}

/** Return this fixture's hourly Decky runtime log or throw when installation never created one. */
function installerLogFile(home) {
  const logName = fs.readdirSync(path.join(home, "Desktop/debug-logs")).find((name) => name.endsWith("-decky-runtime.txt"));
  if (!logName) throw new Error("Decky runtime log missing");
  return path.join(home, "Desktop/debug-logs", logName);
}

afterEach(() => {
  for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
});

describe("shared Node installer orchestration (subprocess, elevation simulated)", () => {
  it.each(["success", "empty", "curl failure", "missing", "spawn failure"])(
    "enforces download bounds and reports %s",
    async (condition) => {
      const folder = workspace();
      const originalPath = process.env.PATH;
      fs.writeFileSync(
        path.join(folder, "bin/curl"),
        `#!/bin/bash\n${condition === "curl failure" ? "exit 28" : condition === "missing" ? "exit 0" : condition === "empty" ? ': > "${@: -1}"' : 'printf verified > "${@: -1}"'}\n`,
        { mode: 0o755 },
      );
      process.env.PATH = condition === "spawn failure" ? path.join(folder, "missing") : `${folder}/bin:${originalPath}`;
      const target = path.join(folder, "download");
      try {
        await expect(runtime.download("http://example.test/artifact", target)).rejects.toThrow("HTTPS");
        if (condition === "success") {
          await runtime.download("https://example.test/artifact", target);
          expect(fs.readFileSync(target, "utf8")).toMatchInlineSnapshot(`"verified"`);
        } else await expect(runtime.download("https://example.test/artifact", target)).rejects.toThrow();
      } finally {
        process.env.PATH = originalPath;
      }
    },
  );
  it.each([
    ["existing Loader", {}, false],
    ["absent Loader", { existing: false }, false],
    ["protected write rejected", { sudoStatus: 42 }, true],
    ["download rejected", { badCache: true }, true],
  ])("retains private phase diagnostics with %s", async (_label, options, fails) => {
    const { home, pin } = runInstaller({ ...options, fixtureOnly: true });
    const platform = Object.getOwnPropertyDescriptor(process, "platform");
    const originalUserInfo = os.userInfo;
    const originalHome = process.env.HOME;
    const originalPath = process.env.PATH;
    Object.defineProperty(process, "platform", { value: "linux" });
    os.userInfo = () => ({ uid: 12345, gid: 23456, homedir: home });
    process.env.HOME = home;
    process.env.PATH = `${home}/bin:${originalPath}`;
    try {
      const operation = runtime.install({
        pins: [pin],
        downloader: async (_url, target) => {
          if (options.badCache) throw new Error("fixture unavailable");
          fs.copyFileSync(path.join(home, "cache.zip"), target);
        },
      });
      if (fails) await expect(operation).rejects.toThrow(options.badCache ? "fixture unavailable" : "sudo failed status=42");
      else await operation;
      const log = fs.readFileSync(installerLogFile(home), "utf8");
      expect(log).toContain(fails ? "phase=failed" : "phase=complete");
    } finally {
      Object.defineProperty(process, "platform", platform);
      os.userInfo = originalUserInfo;
      process.env.HOME = originalHome;
      process.env.PATH = originalPath;
    }
  });
  it("uses cache, retains a current Loader, requests only protected archive elevation, and saves private logs", () => {
    const { home, pin, result } = runInstaller();
    expect(result.status, result.stderr).toMatchInlineSnapshot(`0`);
    expect(result.stderr).toContain("phase=complete");
    const commands = fs.readFileSync(path.join(home, "commands"), "utf8");
    expect(commands).toContain("decky-install.common.js");
    expect(commands).toContain(` ${home} plugins 12345 ${pin.sha256}`);
    expect(commands).toMatch(
      /decky-install\.common\.js[^\n]*\nsystemctl restart plugin_loader\.service\nsystemctl is-active --quiet plugin_loader\.service\n/,
    );
    expect(commands).not.toContain("install_release.sh");
    expect(fs.readFileSync(path.join(home, "homebrew/services/PluginLoader"), "utf8")).toMatchInlineSnapshot(`"existing service"`);
    const logFile = installerLogFile(home);
    expect(fs.statSync(path.join(home, "Desktop/debug-logs")).mode & 0o777).toBe(0o700);
    expect(fs.statSync(logFile).mode & 0o777).toBe(0o600);
    const log = fs.readFileSync(logFile, "utf8");
    expect(log).toContain("phase=staged package=Example_v1.2.3.zip");
    const exported = path.join(home, "Desktop/decky/Example_v1.2.3.zip");
    expect(crypto.createHash("sha256").update(fs.readFileSync(exported)).digest("hex")).toBe(pin.sha256);
    expect(log).toContain("step=1 archive-export");
    expect(log).toContain("protected child diagnostic");
    expect(log).toContain("phase=complete");
  });
  it("skips the Desktop archive backup when export is disabled", () => {
    const { home, result } = runInstaller({ exportArchivesToDesktop: false });
    expect(result.status, result.stderr).toBe(0);
    expect(fs.existsSync(path.join(home, "Desktop/decky"))).toBe(false);
    expect(fs.readFileSync(installerLogFile(home), "utf8")).toContain("step=1 archive-export skipped");
  });
  it("exports CSS Loader theme archives to the Decky Desktop folder", () => {
    const { home, pin, result } = runInstaller({ packageKind: "theme" });
    const exported = path.join(home, "Desktop/decky/Example_Theme_v1.2.3.zip");
    expect(result.status, result.stderr).toBe(0);
    expect(crypto.createHash("sha256").update(fs.readFileSync(exported)).digest("hex")).toBe(pin.sha256);
  });
  it("refreshes the Desktop archive copy before installing it", () => {
    const { home, pin, result } = runInstaller({ desktopConflict: true });
    const destination = path.join(home, "Desktop/decky/Example_v1.2.3.zip");
    expect(result.status, result.stderr).toBe(0);
    expect(crypto.createHash("sha256").update(fs.readFileSync(destination)).digest("hex")).toBe(pin.sha256);
    expect(fs.readFileSync(path.join(home, "commands"), "utf8")).toContain("decky-install.common.js");
  });
  it("exports and attempts every staged package after one install fails", () => {
    const { home, result } = runInstaller({ secondPackage: true, failInstallArchive: "Example_v1.2.3.zip" });
    const commands = fs.readFileSync(path.join(home, "commands"), "utf8");
    expect(fs.readdirSync(path.join(home, "Desktop/decky")).sort()).toMatchInlineSnapshot(`
      [
        "Example_v1.2.3.zip",
        "Second_v1.2.3.zip",
      ]
    `);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("phase=install failed package=Example_v1.2.3.zip");
    expect(commands).toContain("Example_v1.2.3.zip");
    expect(commands).toContain("Second_v1.2.3.zip");
    expect(commands).toContain("systemctl restart plugin_loader.service");
  });
  it("bootstraps an absent Loader before requesting protected archive installation", () => {
    const { home, result } = runInstaller({ existing: false });
    expect(result.status, result.stderr).toMatchInlineSnapshot(`0`);
    expect(fs.readFileSync(path.join(home, "commands"), "utf8")).toMatch(
      /^bash [^\n]*install_release.sh[^\n]*\n.*decky-install.common.js/s,
    );
    expect(fs.readFileSync(path.join(home, "homebrew/services/PluginLoader"), "utf8")).toMatchInlineSnapshot(`"service"`);
  });
  it.each([
    ["root", { root: true }],
    ["HOME mismatch", { badHome: true }],
  ])("rejects %s before logs, downloads, or elevation", (_label, options) => {
    const { home, result } = runInstaller(options);
    expect(result.status).toMatchInlineSnapshot(`1`);
    expect(result.stderr).toContain("HOME must match a non-root invoking account");
    expect(fs.existsSync(path.join(home, "Desktop"))).toMatchInlineSnapshot(`false`);
    expect(fs.existsSync(path.join(home, "commands"))).toMatchInlineSnapshot(`false`);
  });
  it.each([
    ["cache/upstream unavailable", { badCache: true }, "fixture unavailable"],
    ["sudo failure", { sudoStatus: 42 }, "sudo failed status=42"],
    ["bootstrap failure", { existing: false, bootstrapFailure: true }, "sudo failed status=43"],
  ])("persists %s without reporting completion", (_label, options, diagnostic) => {
    const { home, result } = runInstaller(options);
    expect(result.status).toMatchInlineSnapshot(`1`);
    expect(result.stderr).toContain(diagnostic);
    expect(result.stderr).not.toContain("phase=complete");
    const log = fs.readFileSync(installerLogFile(home), "utf8");
    expect(log).toContain(diagnostic);
    expect(log).toContain("phase=failed");
    expect(log).not.toContain("phase=complete");
  });
});

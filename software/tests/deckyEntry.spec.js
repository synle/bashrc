/** Exercise the real packaged and emitted Decky installer entry without live provisioning. */
import { afterEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import vm from "vm";
import { createRequire } from "module";
import { spawnSync } from "child_process";
import installer from "../tools/build-installer.js";

/** Load the actual CommonJS modules included in the extracted installer. */
const requireModule = createRequire(import.meta.url);
/** Private test workspaces removed after every test. */
const folders = [];
/** Actual standard entry evaluated through the bootstrap library. */
const entrySource = fs.readFileSync("software/scripts/decky-and-css-loader.standalone.js", "utf8");
/** CachyOS setup Decky installer discovered in the normal script list. */
const cachyEntrySource = fs.readFileSync("software/scripts/cachyos/decky-loader-plugins-install.js", "utf8");

/** Return a new private test workspace with executable fixture tools. */
function workspace() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "decky-consumer-"));
  folders.push(folder);
  fs.mkdirSync(path.join(folder, "bin"));
  return folder;
}

/** Evaluate the standard script with real engine guards/templates/file I/O while capturing its runtime command for fixture execution. */
async function emit(overrides = {}, sourceEntry = entrySource) {
  const folder = workspace();
  if (overrides.is_os_cachyos && overrides.IS_SETUP) {
    fs.writeFileSync(
      path.join(folder, "cachyos_setup_flags"),
      `CACHYOS_DECKY_SETUP_ENABLED=${overrides.deckyEnabled ?? 1}\nCACHYOS_DECKY_BACKUP_ARCHIVES_TO_DESKTOP=${overrides.backupArchivesToDesktop ?? 0}\n`,
    );
  }
  const output = [];
  /** Captured runner messages used to verify Decky verbosity. */
  const logs = [];
  const indexSource = fs.readFileSync("software/index.js", "utf8");
  const boundary = indexSource.indexOf("\n(async function () {");
  if (boundary < 0) throw new Error("bootstrap library boundary unavailable");
  const context = vm.createContext({
    require: requireModule,
    process: {
      ...process,
      argv: [],
      env: {
        ...process.env,
        is_os_steamos: overrides.is_os_steamos === false ? "0" : "1",
        is_os_cachyos: overrides.is_os_cachyos ? "1" : "0",
        is_os_mac: "0",
        is_os_wsl: overrides.is_os_wsl ? "1" : "0",
        CI: overrides.IS_CI ? "1" : "0",
        IS_DRY_RUN: overrides.IS_DRY_RUN ? "1" : "0",
        IS_SETUP: overrides.IS_SETUP ? "1" : "0",
        IS_DEBUG: overrides.IS_DEBUG ? "1" : "0",
        DO_DECKY_PLUGINS_BACKUP_TO_DESKTOP: overrides.DO_DECKY_PLUGINS_BACKUP_TO_DESKTOP,
        BASHRC_TEMP_DIR: folder,
      },
    },
    console,
    Buffer,
    setTimeout,
    setInterval,
    clearTimeout,
    clearInterval,
    output,
    logs,
  });
  context.global = context;
  vm.runInContext(
    indexSource.slice(0, boundary) +
      `\nemitBash = (content) => output.push(content); log = (...args) => logs.push(args.join(" ")); echo = () => {}; execBash = async (command) => { output.push(command); return ${JSON.stringify(`[Decky]: runtime-exit-status=${overrides.runtimeStatus ?? 0}\n`)}; };`,
    context,
  );
  await vm.runInContext(`${sourceEntry}\ndoWork()`, context);
  return { folder, bash: output.join("\n"), logs };
}

afterEach(() => {
  for (const folder of folders.splice(0)) fs.rmSync(folder, { recursive: true, force: true });
});

describe("standard opt-in Decky script consumer", () => {
  it("loads the shared modules and inventory extracted from the real self-extracting payload", () => {
    const folder = workspace();
    const result = spawnSync("tar", ["-xzf", "-", "-C", folder], { input: installer.buildTarball(), encoding: "utf8", timeout: 15000 });
    expect(result.status, result.stderr).toMatchInlineSnapshot(`0`);
    expect(requireModule(path.join(folder, "software/scripts/decky/decky-runtime.common.js")).CACHE_URL).toBe(
      "https://github.com/synle/bashrc/releases/download/binary-cache/steamos-decky__bundle.zip",
    );
    expect(
      requireModule(path.join(folder, "software/metadata/decky-packages.json"))
        .decky_packages.map(({ name }) => name)
        .sort(),
    ).toMatchInlineSnapshot(`
      [
        "AutoFlatpaks",
        "CSS Loader",
        "Centered Home",
        "Clean Gameview",
        "Decky LSFG-VK",
        "Decky-Framegen",
        "DeckyPlumber",
        "EmuDecky",
        "Faster Transition Animations",
        "HLTB for Deck",
        "HueSync",
        "Mini Carousel",
        "No Home Edge Fade",
        "No Home Recent Text",
        "No Home Text",
        "Obsidian",
        "ProtonDB Badges",
        "Round",
        "SteamGridDB",
        "Volume Boost",
      ]
    `);
    expect(fs.existsSync(path.join(folder, "software/scripts/decky-and-css-loader.standalone.js"))).toMatchInlineSnapshot(`true`);
    // Only selected archives are required; optional prior versions do not determine the selection count.
    expect(fs.readdirSync(path.join(folder, "assets/steamos/decky_loader_plugins"))).toContain("HueSync_v3.10.0.zip");
    const pins = requireModule(path.join(folder, "software/scripts/decky/decky-packages.common.js")).resolvePackages(
      requireModule(path.join(folder, "software/metadata/decky-packages.json")).decky_packages,
    );
    expect(
      pins
        .map(({ name, local_path }) => ({ name, repositoryArchive: local_path !== undefined }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    ).toMatchInlineSnapshot(`
      [
        {
          "name": "AutoFlatpaks",
          "repositoryArchive": true,
        },
        {
          "name": "Centered Home",
          "repositoryArchive": true,
        },
        {
          "name": "Clean Gameview",
          "repositoryArchive": true,
        },
        {
          "name": "CSS Loader",
          "repositoryArchive": true,
        },
        {
          "name": "Decky LSFG-VK",
          "repositoryArchive": true,
        },
        {
          "name": "Decky-Framegen",
          "repositoryArchive": false,
        },
        {
          "name": "DeckyPlumber",
          "repositoryArchive": true,
        },
        {
          "name": "EmuDecky",
          "repositoryArchive": true,
        },
        {
          "name": "Faster Transition Animations",
          "repositoryArchive": true,
        },
        {
          "name": "HLTB for Deck",
          "repositoryArchive": true,
        },
        {
          "name": "HueSync",
          "repositoryArchive": true,
        },
        {
          "name": "Mini Carousel",
          "repositoryArchive": true,
        },
        {
          "name": "No Home Edge Fade",
          "repositoryArchive": true,
        },
        {
          "name": "No Home Recent Text",
          "repositoryArchive": true,
        },
        {
          "name": "No Home Text",
          "repositoryArchive": true,
        },
        {
          "name": "Obsidian",
          "repositoryArchive": true,
        },
        {
          "name": "ProtonDB Badges",
          "repositoryArchive": true,
        },
        {
          "name": "Round",
          "repositoryArchive": true,
        },
        {
          "name": "SteamGridDB",
          "repositoryArchive": true,
        },
        {
          "name": "Volume Boost",
          "repositoryArchive": true,
        },
      ]
    `);
    expect(pins.find((pin) => pin.name === "DeckyPlumber").version).toMatchInlineSnapshot(`"0.1.8"`);
  });
  it("stages loadable Node modules and pins, then invokes their emitted install entry through Bash", async () => {
    const { folder, bash } = await emit();
    const stage = path.join(
      folder,
      fs.readdirSync(folder).find((name) => name.startsWith("decky-")),
    );
    const runtime = path.join(stage, "software/scripts/decky/decky-runtime.common.js");
    expect(requireModule(runtime).CACHE_URL).toBe(
      "https://github.com/synle/bashrc/releases/download/binary-cache/steamos-decky__bundle.zip",
    );
    expect(
      requireModule(path.join(stage, "software/metadata/decky-packages.json"))
        .decky_packages.map(({ name }) => name)
        .sort(),
    ).toMatchInlineSnapshot(`
      [
        "AutoFlatpaks",
        "CSS Loader",
        "Centered Home",
        "Clean Gameview",
        "Decky LSFG-VK",
        "Decky-Framegen",
        "DeckyPlumber",
        "EmuDecky",
        "Faster Transition Animations",
        "HLTB for Deck",
        "HueSync",
        "Mini Carousel",
        "No Home Edge Fade",
        "No Home Recent Text",
        "No Home Text",
        "Obsidian",
        "ProtonDB Badges",
        "Round",
        "SteamGridDB",
        "Volume Boost",
      ]
    `);
    // Test-owned elevation seam still resolves actual repository archives through the staged package module.
    fs.writeFileSync(
      runtime,
      `exports.install = async (options) => {
      const packages = require('./decky-packages.common.js');
      const inventory = require('../../metadata/decky-packages.json');
      const pins = packages.resolvePackages(inventory.decky_packages, options.repoRoot);
      process.stdout.write(pins.length + ' resolved selected packages\\n');
    };`,
    );
    const result = spawnSync("/bin/bash", ["-c", bash], { encoding: "utf8", timeout: 15000 });
    expect(result.status, result.stderr).toMatchInlineSnapshot(`0`);
    expect(result.stdout.split(/\r?\n/)).toContain("20 resolved selected packages");
  });
  it("runs the regular CachyOS setup installer once through its OS guard", async () => {
    const { folder, bash } = await emit({ is_os_steamos: false, is_os_cachyos: true, IS_SETUP: true }, cachyEntrySource);
    const stage = path.join(
      folder,
      fs.readdirSync(folder).find((name) => name.startsWith("decky-")),
    );
    const runtime = path.join(stage, "software/scripts/decky/decky-runtime.common.js");
    fs.writeFileSync(runtime, "exports.install = async () => { process.stdout.write('CachyOS Decky runtime reached\\\\n'); };");

    const result = spawnSync("/bin/bash", ["-c", bash], { encoding: "utf8", timeout: 15000 });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("CachyOS Decky runtime reached");
  });
  it("keeps routine Decky logs minimal unless debug mode is enabled", async () => {
    const normalRun = await emit({ is_os_steamos: false, is_os_cachyos: true, IS_SETUP: true }, cachyEntrySource);
    const debugRun = await emit({ is_os_steamos: false, is_os_cachyos: true, IS_SETUP: true, IS_DEBUG: true }, cachyEntrySource);

    expect(normalRun.logs).toMatchInlineSnapshot(`[]`);
    expect(debugRun.logs).toContainEqual(expect.stringContaining("[Decky]: Staging runtime helpers in "));
    expect(debugRun.logs).toContain("[Decky]: Runtime output: [Decky]: runtime-exit-status=0");
  });
  it("passes the saved archive-export choice to the CachyOS runtime", async () => {
    const { folder, bash } = await emit(
      { is_os_steamos: false, is_os_cachyos: true, IS_SETUP: true, backupArchivesToDesktop: 1 },
      cachyEntrySource,
    );
    const stage = path.join(
      folder,
      fs.readdirSync(folder).find((name) => name.startsWith("decky-")),
    );
    fs.writeFileSync(
      path.join(stage, "software/scripts/decky/decky-runtime.common.js"),
      "exports.install = async (options) => { process.stdout.write(String(options.exportArchivesToDesktop) + '\\\\n'); };",
    );

    const result = spawnSync("/bin/bash", ["-c", bash], { encoding: "utf8", timeout: 15000 });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("true");
  });
  it("skips the CachyOS installer when its setup choice is disabled", async () => {
    const { folder, bash } = await emit({ is_os_steamos: false, is_os_cachyos: true, IS_SETUP: true, deckyEnabled: 0 }, cachyEntrySource);

    expect(bash).toBe("");
    expect(fs.readdirSync(folder)).toMatchInlineSnapshot(`
      [
        "bin",
        "cachyos_setup_flags",
      ]
    `);
  });
  it("does not run the CachyOS installer during a non-setup profile refresh", async () => {
    const { folder, bash } = await emit({ is_os_steamos: false, is_os_cachyos: true }, cachyEntrySource);

    expect(bash).toBe("");
    expect(fs.readdirSync(folder)).toMatchInlineSnapshot(`
      [
        "bin",
      ]
    `);
  });
  it.each([
    ["disabled by default", {}, false],
    ["enabled by env option", { DO_DECKY_PLUGINS_BACKUP_TO_DESKTOP: "1" }, true],
  ])("passes exportArchivesToDesktop=%s to the staged runtime", async (_label, overrides, expected) => {
    const { folder, bash } = await emit(overrides);
    const stage = path.join(
      folder,
      fs.readdirSync(folder).find((name) => name.startsWith("decky-")),
    );
    fs.writeFileSync(
      path.join(stage, "software/scripts/decky/decky-runtime.common.js"),
      "exports.install = async (options) => { process.stdout.write(String(options.exportArchivesToDesktop) + '\\n'); };",
    );
    const result = spawnSync("/bin/bash", ["-c", bash], { encoding: "utf8", timeout: 15000 });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.split(/\r?\n/)).toContain(String(expected));
  });
  it("rejects when the staged runtime reports failure", async () => {
    await expect(emit({ runtimeStatus: 1 })).rejects.toThrow("[Decky]: runtime exited with status 1");
  });
  it.each([{ IS_CI: true }, { IS_DRY_RUN: true }])("skips staging and emitted writes for %j", async (options) => {
    const { folder, bash } = await emit(options);
    expect(bash).toMatchInlineSnapshot(`""`);
    expect(fs.readdirSync(folder)).toMatchInlineSnapshot(`
      [
        "bin",
      ]
    `);
  });
  it("rejects WSL rather than emitting privileged installation", async () => {
    await expect(emit({ is_os_wsl: true })).rejects.toThrow("Not supported on is_os_wsl");
    expect(fs.readdirSync(folders.at(-1))).toMatchInlineSnapshot(`
      [
        "bin",
      ]
    `);
  });
});

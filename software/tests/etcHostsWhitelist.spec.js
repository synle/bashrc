/** Hosts-file whitelist enforcement for Unix/WSL and native Windows setup. */
import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import vm from "vm";
import { getIndexFunction } from "./setup.js";

/** Shared host expansion used by production config generation. */
const consolidateHosts = getIndexFunction("consolidateHosts");
/** Privileged Unix/WSL hosts updater source. */
const hostsScript = fs.readFileSync("software/scripts/advanced/etc-hosts.su.js", "utf8");
/** Hosts blocklist generator source. */
const hostsConfigGenerator = fs.readFileSync("software/metadata/hosts-blocked-ads.config.js", "utf8");
/** Native Windows setup source. */
const windowsSetup = fs.readFileSync("software/scripts/windows/_full-setup.ps1.bash", "utf8");
/** Canonical file named beside every permitted hosts mapping. */
const PERMITTED_HOSTS_SOURCE_PATH = "software/metadata/hosts-whitelisted.config";

/**
 * Runs the privileged hosts updater with isolated host-file contents.
 * @param {string} hostContent - Existing hosts-file content.
 * @param {string[]} whitelist - Whitelisted hostnames.
 * @param {string[]} blockedHosts - Configured blocked hostnames.
 * @param {boolean} [stale] - Whether generated mappings need a refresh.
 * @returns {Promise<string>} Written hosts-file content.
 */
async function runHostsUpdater(hostContent, whitelist, blockedHosts, stale = true) {
  let writtenContent = "";
  const context = {
    BASE_HOMEDIR_LINUX: "/mock/home",
    HOME_HOST_NAMES: [],
    appendTextBlock: (content, _key, block) => `${content}\n${block}`,
    backupText: async () => {},
    consolidateHosts,
    exitIfNotSudo: () => {},
    getEtcHostsPath: () => "/mock/hosts",
    isForceRefreshStale: () => stale,
    is_os_windows: true,
    log: () => {},
    path,
    readSet: async (strings, ...values) => {
      const target = strings.join("") + values.join("");
      return target.includes("whitelisted") ? whitelist : blockedHosts;
    },
    readText: async () => hostContent,
    writeText: async (_targetPath, content) => {
      writtenContent = content;
    },
  };

  vm.runInNewContext(hostsScript, context);
  await context.doWork();
  return writtenContent;
}

/**
 * Runs the blocklist generator with deterministic whitelist and source fixtures.
 * @returns {Promise<{ generatedFiles: Map<string, string>, directWrites: Set<string> }>} Generated configs and safety writes.
 */
async function runHostsConfigGenerator() {
  const generatedFiles = new Map();
  const directWrites = new Set();
  const context = {
    BLOCKED_HOST_SOURCE_URLS: ["https://source.example/hosts"],
    LINE_BREAK_HASH: "---",
    consolidateHosts,
    convertTextToHosts: () => ["api.engager.ecbsn.com", "downloaded.example"],
    getRootDomainFrom: (host) => host.split(".").slice(-2).join("."),
    log: () => {},
    readSet: async (strings, ...values) => {
      const target = strings.join("") + values.join("");
      if (target.includes("whitelisted")) return ["api.engager.ecbsn.com"];
      if (target.includes("hosts-blocked-ads.config")) {
        return ["api.engager.ecbsn.com", "blocked.example", "downloaded.example"];
      }
      return ["api.engager.ecbsn.com", "blocked.example"];
    },
    readText: async () => "mock source content",
    set: (strings) => strings[0].trim().split(/\s+/),
    writeText: async (target, content) => {
      generatedFiles.set(target, content);
      directWrites.add(target);
    },
    writeTextIfSignificantChange: (target, content) => generatedFiles.set(target, content),
  };

  vm.runInNewContext(hostsConfigGenerator, context);
  await context.doWork();
  return { generatedFiles, directWrites };
}

describe("hosts-file whitelist enforcement", () => {
  it("filters whitelisted hosts from generated manual and downloaded blocklists", async () => {
    const { generatedFiles, directWrites } = await runHostsConfigGenerator();
    const manualConfig = generatedFiles.get("./software/metadata/hosts-blocked-manual.consolidated.config");
    const downloadedConfig = generatedFiles.get("./software/metadata/hosts-blocked-ads.config");

    expect(manualConfig).toContain("blocked.example");
    expect(manualConfig).not.toContain("api.engager.ecbsn.com");
    expect(downloadedConfig).toContain("downloaded.example");
    expect(downloadedConfig).toContain("blocked.example");
    expect(downloadedConfig).not.toContain("api.engager.ecbsn.com");
    expect(directWrites).toContain("./software/metadata/hosts-blocked-ads.config");
  });

  it("comments whitelisted aliases while preserving unrelated mappings", async () => {
    const result = await runHostsUpdater(
      [
        "# 0.0.0.0 api.engager.ecbsn.com",
        "0.0.0.0 API.ENGAGER.ECBSN.COM",
        "192.0.2.7 api.engager.ecbsn.com keep.example # local note",
        "198.51.100.4 keep.example",
      ].join("\n"),
      ["api.engager.ecbsn.com"],
      ["api.engager.ecbsn.com", "blocked.example"],
    );

    expect(result).toContain(`# 0.0.0.0 API.ENGAGER.ECBSN.COM # permitted by ${PERMITTED_HOSTS_SOURCE_PATH}`);
    expect(result).toContain(
      `192.0.2.7 keep.example # local note\n# 192.0.2.7 api.engager.ecbsn.com # permitted by ${PERMITTED_HOSTS_SOURCE_PATH}; local note`,
    );
    expect(result).toContain("198.51.100.4 keep.example");
    expect(result).toContain("0.0.0.0 blocked.example");
    expect(result).not.toMatch(/^(?!\s*#)\s*\S+\s+api\.engager\.ecbsn\.com(?:\s|$)/im);
  });

  it("sanitizes existing hosts mappings even when generated entries are not stale", async () => {
    const result = await runHostsUpdater("0.0.0.0 api.engager.ecbsn.com", ["api.engager.ecbsn.com"], [], false);
    expect(result).toBe(`# 0.0.0.0 api.engager.ecbsn.com # permitted by ${PERMITTED_HOSTS_SOURCE_PATH}`);
  });

  it("loads the native Windows whitelist and skips hosts changes without it", () => {
    expect(windowsSetup).toContain("software/metadata/hosts-whitelisted.consolidated.config?raw=1");
    expect(windowsSetup).toContain(`$permittedHostsSourcePath = "${PERMITTED_HOSTS_SOURCE_PATH}"`);
    expect(windowsSetup).toContain("if ($rawWhitelist -and $rawWhitelist -match");
    expect(windowsSetup).toContain('$cleanedContent += "# $ip $hostName # permitted by $permittedHostsSourcePath$preservedComment"');
    expect(windowsSetup).toContain("$commentedWhitelistMappings++");
    expect(windowsSetup).toContain("Where-Object { $whitelistedHosts -notcontains $_ }");
    expect(windowsSetup).toContain("Skipped: Failed to fetch hosts whitelist; hosts file will not change.");
  });
});

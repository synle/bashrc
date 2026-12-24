const ROUTED_BLOCKED_IP = "0.0.0.0";
/** Canonical configuration source named beside permitted host mappings. */
const PERMITTED_HOSTS_SOURCE_PATH = "software/metadata/hosts-permitted.config";

/**
 * Comments active hosts-file mappings for whitelisted names without changing unrelated aliases.
 * @param {string} content - Existing hosts-file content.
 * @param {string[]} whitelistedHosts - Hostnames that must remain reachable.
 * @returns {string} Hosts-file content with matching mappings commented out.
 */
function _sanitizeWhitelistedHostMappings(content, whitelistedHosts) {
  const whitelist = new Set(whitelistedHosts.map((host) => host.toLowerCase().replace(/\.$/, "")));

  return content
    .split("\n")
    .flatMap((line) => {
      const lineEnding = line.endsWith("\r") ? "\r" : "";
      const hostsLine = lineEnding ? line.slice(0, -1) : line;
      const match = hostsLine.match(/^(\s*)([0-9a-f:.]+)(\s+)(.*)$/i);
      if (!match || (!match[2].includes(".") && !match[2].includes(":"))) return [line];

      const [, indentation, address, , mappingsAndComment] = match;
      const commentIndex = mappingsAndComment.search(/\s+#/);
      const hostList = commentIndex < 0 ? mappingsAndComment : mappingsAndComment.slice(0, commentIndex);
      const inlineComment = commentIndex < 0 ? "" : mappingsAndComment.slice(commentIndex);
      const aliases = hostList.trim().split(/\s+/).filter(Boolean);
      const matchingAliases = aliases.filter((host) => whitelist.has(host.toLowerCase().replace(/\.$/, "")));
      if (matchingAliases.length === 0) return [line];

      const remainingAliases = aliases.filter((host) => !whitelist.has(host.toLowerCase().replace(/\.$/, "")));
      const output = [];
      if (remainingAliases.length > 0) {
        output.push(`${indentation}${address} ${remainingAliases.join(" ")}${inlineComment}${lineEnding}`);
      }

      matchingAliases.forEach((host, index) => {
        const permittedHost = host.toLowerCase().replace(/\.$/, "");
        const preservedComment = index === matchingAliases.length - 1 && inlineComment ? `; ${inlineComment.replace(/^\s+#\s*/, "")}` : "";
        output.push(`# ${address} ${permittedHost} # Permitted by ${PERMITTED_HOSTS_SOURCE_PATH}${preservedComment}${lineEnding}`);
      });
      return output;
    })
    .join("\n");
}

/**
 * Fetches blocked hostnames from static and dynamic sources.
 * Fetches the generated ad-blocking hosts list on Unix and WSL.
 * @param {string[]} staticBlockedHosts - Manually curated blocked hosts.
 * @returns {Promise<string[]>} Array of hostnames to block.
 */
async function _getBlockedHostNames(staticBlockedHosts) {
  const hosts = [...staticBlockedHosts];

  if (!is_os_windows || is_os_wsl) {
    const url = `software/metadata/hosts-blocked-ads.config.generated`;
    try {
      const dynamicHosts = convertTextToHosts(await readText`${url}`);
      log(">>> URL fetch for host success", url);
      log(">>>> Total Hosts Found", dynamicHosts.length);
      hosts.push(...dynamicHosts);
    } catch (err) {
      log(">>> URL fetch for host failed", url, err);
    }
  }

  return consolidateHosts(hosts, { addWww: false });
}

/** Builds one complete hosts-file candidate, then deploys it once. */
async function doWork() {
  exitIfNotSudo();

  const targetPath = getEtcHostsPath();
  const shouldRefreshGeneratedHosts = isForceRefreshStale(targetPath);
  const whitelistedHosts = consolidateHosts(await readSet`${PERMITTED_HOSTS_SOURCE_PATH}`);
  const originalContent = await readText`${targetPath}`;
  let candidateContent = originalContent;
  let blockedHosts = [];

  if (shouldRefreshGeneratedHosts) {
    const staticBlockedHosts = consolidateHosts(await readSet`software/metadata/hosts-blocked-manual.config`);
    blockedHosts = await _getBlockedHostNames(staticBlockedHosts);
    candidateContent = appendTextBlock(
      candidateContent,
      "Sy Blocked Hosts",
      blockedHosts.map((hostName) => `${ROUTED_BLOCKED_IP} ${hostName}`).join("\n"),
    );

    if (!is_work_profile) {
      candidateContent = appendTextBlock(
        candidateContent,
        "Sy Home Hosts",
        HOME_HOST_NAMES.map(([hostName, hostIp]) => `${hostIp} ${hostName}`).join("\n"),
      );
    }
  }

  if (is_work_profile) {
    candidateContent = candidateContent
      .replace(/^# BEGIN_CONTENT (Sy Home Hosts)(\r?)$/gm, "# BEGIN $1$2")
      .replace(/^# END_CONTENT (Sy Home Hosts)(\r?)$/gm, "# END $1$2");
    candidateContent = removeBlock(candidateContent, "Sy Home Hosts", "#");
  }
  const finalContent = _sanitizeWhitelistedHostMappings(candidateContent, whitelistedHosts).trim();
  if (finalContent === originalContent.trim()) {
    log(">> Skipping hosts update; final content is unchanged");
    return;
  }

  await backupText(path.join(BASE_HOMEDIR_LINUX, ".ssh/bak.etc_host"), originalContent);

  if (is_os_wsl) {
    const stagedHostsPath = getCustomTweaksPath(WINDOWS_HOSTS_STAGING_FILENAME);
    try {
      await mkdir(path.dirname(stagedHostsPath));
      await writeText(stagedHostsPath, finalContent);
      log(">> Staged final Windows hosts file", stagedHostsPath);
    } catch (err) {
      log(">> Failed to stage final Windows hosts file", stagedHostsPath, err);
    }

    try {
      await writeText(targetPath, finalContent);
      log(">> Deployed final hosts file", targetPath);
    } catch (err) {
      log(">>", "Error : Permission denied (needs to Run as Admin for Windows WSL)", err);
    }
  } else {
    try {
      await writeText(targetPath, finalContent);
      log(">> Deployed final hosts file", targetPath);
    } catch (err) {
      log(">>", "Error : Permission denied while deploying the hosts file", err);
    }
  }

  log(">>> Total Home Hosts", is_work_profile ? 0 : HOME_HOST_NAMES.length);
  log(">>> Total Blocked Hosts", blockedHosts.length);
}

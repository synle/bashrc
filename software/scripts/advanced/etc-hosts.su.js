const ROUTED_BLOCKED_IP = "0.0.0.0";
/** Canonical configuration source named beside permitted host mappings. */
const PERMITTED_HOSTS_SOURCE_PATH = "software/metadata/hosts-whitelisted.config";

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
        const preservedComment = index === matchingAliases.length - 1 && inlineComment ? `; ${inlineComment.replace(/^\s+#\s*/, "")}` : "";
        output.push(`# ${address} ${host} # permitted by ${PERMITTED_HOSTS_SOURCE_PATH}${preservedComment}${lineEnding}`);
      });
      return output;
    })
    .join("\n");
}

/**
 * Fetches blocked hostnames from static and dynamic sources.
 * On non-Windows, also fetches the ad-blocking hosts list.
 * @param {string[]} staticBlockedHosts - Manually curated blocked hosts.
 * @returns {Promise<string[]>} Array of hostnames to block.
 */
async function _getBlockedHostNames(staticBlockedHosts) {
  const hosts = [...staticBlockedHosts];

  if (!is_os_windows) {
    const url = `software/metadata/hosts-blocked-ads.config`;
    try {
      const dynamicHosts = convertTextToHosts(await readText`${url}`);
      log(">>> URL fetch for host success", url);
      log(">>>> Total Hosts Found", dynamicHosts.length);
      hosts.push(...dynamicHosts);
    } catch (err) {
      log(">>> URL fetch for host failed", url, err);
    }
  }

  return [...new Set(hosts.map((s) => s.toLowerCase()))];
}

/**
 * Loads blocked and whitelisted host configs, then updates the system etc hosts file
 * with home network mappings and blocked hosts.
 */
async function doWork() {
  exitIfNotSudo();

  const targetPath = getEtcHostsPath();

  const shouldRefreshGeneratedHosts = isForceRefreshStale(targetPath);
  const whitelistedHosts = consolidateHosts(await readSet`${PERMITTED_HOSTS_SOURCE_PATH}`);
  let etcHostTextContent = await readText`${targetPath}`;

  if (!shouldRefreshGeneratedHosts) {
    const sanitizedContent = _sanitizeWhitelistedHostMappings(etcHostTextContent, whitelistedHosts);
    if (sanitizedContent === etcHostTextContent) {
      log(">> Skipping etc hosts update (not stale; whitelist clean)");
      return;
    }

    log(">> Removing whitelisted mappings from current hosts file", targetPath);
    await backupText(path.join(BASE_HOMEDIR_LINUX, `.ssh/bak.etc_host`), etcHostTextContent);
    try {
      await writeText(targetPath, sanitizedContent.trim());
      log(">> Done removing whitelisted mappings: ", targetPath);
    } catch (err) {
      log(">>", "Error : Permission denied (needs to Run as Admin for Windows WSL)", err);
    }
    return;
  }

  const staticBlockedHosts = consolidateHosts(await readSet`software/metadata/hosts-blocked-manual.config`);
  log(">> Updating ETC Host", targetPath);

  await backupText(path.join(BASE_HOMEDIR_LINUX, `.ssh/bak.etc_host`), etcHostTextContent);

  etcHostTextContent = appendTextBlock(
    etcHostTextContent,
    "Sy Home Hosts",
    HOME_HOST_NAMES.map(([hostName, hostIp]) => `${hostIp} ${hostName}`).join("\n"),
  );

  const blockedHosts = (await _getBlockedHostNames(staticBlockedHosts)).filter((hostName) => !whitelistedHosts.includes(hostName));

  etcHostTextContent = appendTextBlock(
    etcHostTextContent,
    "Sy Blocked Hosts",
    blockedHosts.map((hostName) => `${ROUTED_BLOCKED_IP} ${hostName}`).join("\n"),
  );
  etcHostTextContent = _sanitizeWhitelistedHostMappings(etcHostTextContent, whitelistedHosts);

  try {
    log(">> Update host mappings");
    log(">>> Total Home Hosts", HOME_HOST_NAMES.length);
    log(">>> Total Blocked Hosts", blockedHosts.length);

    await writeText(targetPath, etcHostTextContent.trim());
    log(">> Done updating etc hosts: ", targetPath);

    if (is_os_windows) {
      log(">>> Only Windows run command: ipconfig /flushdns");
    }
  } catch (err) {
    log(">>", "Error : Permission denied (needs to Run as Admin for Windows WSL)", err);
  }
}

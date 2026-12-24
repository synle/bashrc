/** Generate uBlock Lite's no-filtering list from the shared host whitelist. */
/** Canonical source for hosts that must bypass uBlock Lite filtering. */
const UBLOCK_LITE_HOST_SOURCE_PATH = "software/metadata/hosts-whitelisted.config";

/**
 * Renders whitelist entries in the uBlock Lite configuration format.
 * @param {string[]} hosts - Whitelisted hostnames to allow without filtering.
 * @returns {string} Complete uBlock Lite configuration text.
 */
function _generateUblockLiteConfig(hosts) {
  const hostRules = hosts
    .slice()
    .sort()
    .map((host) => `  - ${host}`);

  return ["no filtering:", ...hostRules, "basic:", "optimal:", "  - all-urls", "complete:", ""].join("\n");
}

/** Reads the shared whitelist and writes its uBlock Lite configuration under the personal root. */
async function doWork() {
  const whitelistedHosts = consolidateHosts(await readSet`${UBLOCK_LITE_HOST_SOURCE_PATH}`);
  const config = _generateUblockLiteConfig(whitelistedHosts);
  const targetPath = path.join(SY_ROOT_FOLDER, "ublock-lite.txt");

  await writeText(targetPath, config);
  log(">> Generated uBlock Lite config", targetPath, whitelistedHosts.length);
}

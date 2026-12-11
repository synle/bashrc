/**
 * Parses the IP address config file and generates grouped, flattened, and etc-hosts mappings.
 * @returns {Promise<void>} Writes the three generated host-mapping files.
 */
async function doWork() {
  const sourcePath = "software/metadata/ip-address.config";
  const targetPath = ".build/ip-address.config";

  const hostMappingApiResponse = (await readText`${sourcePath}`)
    .split("\n")
    .map((line) => line.split("#", 1)[0])
    .join("\n");

  const HOST_SPLIT_REGEX = /[\:,|]/gi;
  const HOST_RECORDS = hostMappingApiResponse
    .split("\n")
    .filter((line) => !!line.trim() && line.indexOf("=") !== 0)
    .map((line) => {
      const [hostIp, ...tokens] = line
        .split(HOST_SPLIT_REGEX)
        .map((token) => token.trim())
        .filter((token) => token);
      const tags = tokens.filter((token) => HOME_HOST_TAG_PATTERN.test(token));
      const hostNames = tokens.filter((token) => !HOME_HOST_TAG_PATTERN.test(token));
      return { hostIp, hostNames, tags };
    });

  const HOSTNAMES_GROUPED_BY_ID = HOST_RECORDS.map(
    ({ hostIp, hostNames }) => `${hostIp}\n${hostNames.join("\n")}\n`,
  ).join("\n");

  const HOSTNAMES_MAPPINGS = HOST_RECORDS.map(({ hostIp, hostNames }) =>
    hostNames.map((hostName) => `${hostIp} ${hostName}`).join("\n"),
  ).join("\n");

  const HOSTNAMES_FLATTENED = HOST_RECORDS.reduce((res, { hostIp, hostNames, tags }) => {
    const NO_SSH = tags.includes("NO_SSH");
    const OSX_REMOTE = tags.includes("OSX_REMOTE");
    const WINDOWS_REMOTE = tags.includes("WINDOWS_REMOTE");

    hostNames.forEach((hostName, idx) =>
      res.push([
        hostName,
        hostIp,
        {
          NO_SSH,
          OSX_REMOTE,
          WINDOWS_REMOTE,
          IS_FIRST_IP_IN_GROUP: idx === 0,
        },
      ]),
    );
    return res;
  }, []);

  await writeText(targetPath + ".hostnamesGroupedByID", HOSTNAMES_GROUPED_BY_ID);
  await writeText(targetPath + ".hostnamesFlattened", JSON.stringify(HOSTNAMES_FLATTENED, null, 2));
  await writeText(targetPath + ".etcHostnamesMappings", HOSTNAMES_MAPPINGS);
}

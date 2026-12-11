/**
 * Parses the IP address config file and generates hostname mapping files in grouped, flattened, and etc-hosts formats.
 */
async function doWork() {
  const sourcePath = "software/metadata/ip-address.config";
  const targetPath = ".build/ip-address.config";

  const hostMappingApiResponse = (await readText`${sourcePath}`)
    .split("\n")
    .map((line) => line.split("#", 1)[0])
    .join("\n");

  const HOST_SPLIT_REGEX = /[\:,|]/gi;
  const UNWANTED_KEYWORDS = [
    "NO_SSH",
    "OSX_REMOTE",
    "WINDOWS_REMOTE",
    "OLLAMA_REMOTE",
    "OLLAMA_DEFAULT_SERVER",
    "LM_STUDIO_REMOTE",
    "LM_STUDIO_DEFAULT_SERVER",
    "CODE_SERVER_REMOTE",
  ];

  const HOSTNAMES_GROUPED_BY_ID = hostMappingApiResponse
    .split("\n")
    .filter((s) => !!s.trim() && s.indexOf("=") !== 0)
    .map((s) => {
      let [hostIp, ...hostNames] = s
        .split(HOST_SPLIT_REGEX)
        .map((s) => s.trim())
        .filter((s) => s);

      // filter out unwanted
      hostNames = hostNames.filter((s) => UNWANTED_KEYWORDS.indexOf(s) === -1);

      return `${hostIp}\n${hostNames.join("\n")}\n`;
    })
    .join("\n");

  const HOSTNAMES_MAPPINGS = hostMappingApiResponse
    .split("\n")
    .filter((s) => !!s.trim() && s.indexOf("=") !== 0)
    .map((s) => {
      let [hostIp, ...hostNames] = s
        .split(HOST_SPLIT_REGEX)
        .map((s) => s.trim())
        .filter((s) => s);

      // filter out unwanted
      hostNames = hostNames.filter((s) => UNWANTED_KEYWORDS.indexOf(s) === -1);

      return hostNames.map((hostName) => `${hostIp} ${hostName}`).join("\n");
    })
    .join("\n");

  const HOSTNAMES_FLATTENED = hostMappingApiResponse
    .split("\n")
    .filter((s) => !!s.trim() && s.indexOf("=") !== 0)
    .reduce((res, s) => {
      let [hostIp, ...hostNames] = s
        .split(HOST_SPLIT_REGEX)
        .map((s) => s.trim())
        .filter((s) => s);

      // filter out unwanted
      const NO_SSH = hostNames.some((s) => s === "NO_SSH");
      const OSX_REMOTE = hostNames.some((s) => s === "OSX_REMOTE");
      const WINDOWS_REMOTE = hostNames.some((s) => s === "WINDOWS_REMOTE");
      hostNames = hostNames.filter((s) => UNWANTED_KEYWORDS.indexOf(s) === -1);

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

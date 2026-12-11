/** Tests for getOllamaHosts() / getHomeHostsByTag(): Ollama servers picked by ip-address.config tag. */
import { describe, it, expect } from "vitest";
import { getIndexFunction, fetchResponses, fileSystem, runScript } from "./setup.js";

const CONFIG_PATH = "software/metadata/ip-address.config";

describe("getOllamaHosts", () => {
  it("puts the OLLAMA_DEFAULT_SERVER host first, other remotes next, 127.0.0.1 last", async () => {
    fetchResponses[CONFIG_PATH] = [
      "===== SERVERS =====",
      "# server comment",
      "192.0.2.10: box-a | OLLAMA_REMOTE # trailing comment",
      "192.0.2.11: box-b | WINDOWS_REMOTE | OLLAMA_REMOTE | OLLAMA_DEFAULT_SERVER",
      "192.0.2.12: box-c | NO_SSH",
    ].join("\n");
    const hosts = await getIndexFunction("getOllamaHosts")();
    expect(hosts.map((h) => [h.ip, h.hostname, h.isDefault, h.isLocal])).toMatchInlineSnapshot(`
      [
        [
          "192.0.2.11",
          "box-b",
          true,
          false,
        ],
        [
          "192.0.2.10",
          "box-a",
          false,
          false,
        ],
        [
          "127.0.0.1",
          "local",
          false,
          true,
        ],
      ]
    `);
  });

  it("recognizes Ollama and LM Studio tags before a trailing comment", async () => {
    fetchResponses[CONFIG_PATH] = [
      "###### SERVERS #####",
      "192.0.2.45: my-desktop | WINDOWS_REMOTE | OLLAMA_REMOTE | OLLAMA_DEFAULT_SERVER | LM_STUDIO_REMOTE | LM_STUDIO_DEFAULT_SERVER | CODE_SERVER_REMOTE # CA-98-60",
    ].join("\n");
    const ollama = await getIndexFunction("getOllamaHosts")();
    const lmStudio = await getIndexFunction("getLmStudioHosts")();
    const tags = [
      "WINDOWS_REMOTE",
      "OLLAMA_REMOTE",
      "OLLAMA_DEFAULT_SERVER",
      "LM_STUDIO_REMOTE",
      "LM_STUDIO_DEFAULT_SERVER",
      "CODE_SERVER_REMOTE",
    ];

    expect([ollama[0].ip, ollama[0].tags]).toMatchInlineSnapshot(`
      [
        "192.0.2.45",
        [
          "WINDOWS_REMOTE",
          "OLLAMA_REMOTE",
          "OLLAMA_DEFAULT_SERVER",
          "LM_STUDIO_REMOTE",
          "LM_STUDIO_DEFAULT_SERVER",
          "CODE_SERVER_REMOTE",
        ],
      ]
    `);
    expect([lmStudio[0].ip, lmStudio[0].tags]).toMatchInlineSnapshot(`
      [
        "192.0.2.45",
        [
          "WINDOWS_REMOTE",
          "OLLAMA_REMOTE",
          "OLLAMA_DEFAULT_SERVER",
          "LM_STUDIO_REMOTE",
          "LM_STUDIO_DEFAULT_SERVER",
          "CODE_SERVER_REMOTE",
        ],
      ]
    `);
  });

  it("finds hostnames when their lines have trailing comments", async () => {
    fetchResponses[CONFIG_PATH] = [
      "###### HOSTS #####",
      "# ignored comment row",
      "",
      "192.0.2.15: box-commented | OSX_REMOTE # trailing comment",
    ].join("\n");
    await expect(getIndexFunction("getHomeIpAddress")("box-commented")).resolves.toMatchInlineSnapshot(`"192.0.2.15"`);
  });

  it("defaults to the first OLLAMA_REMOTE when no host is tagged OLLAMA_DEFAULT_SERVER", async () => {
    fetchResponses[CONFIG_PATH] = "192.0.2.20: box-a | OLLAMA_REMOTE\n192.0.2.21: box-b | OLLAMA_REMOTE";
    const hosts = await getIndexFunction("getOllamaHosts")();
    expect(hosts.map((h) => [h.ip, h.isDefault])).toMatchInlineSnapshot(`
      [
        [
          "192.0.2.20",
          true,
        ],
        [
          "192.0.2.21",
          false,
        ],
        [
          "127.0.0.1",
          false,
        ],
      ]
    `);
  });

  it("makes 127.0.0.1 the default when no host is tagged", async () => {
    fetchResponses[CONFIG_PATH] = "192.0.2.30: box-a | WINDOWS_REMOTE";
    const hosts = await getIndexFunction("getOllamaHosts")();
    expect(hosts.map((h) => [h.ip, h.isDefault, h.isLocal])).toMatchInlineSnapshot(`
      [
        [
          "127.0.0.1",
          true,
          true,
        ],
      ]
    `);
  });

  it("counts a host tagged only OLLAMA_DEFAULT_SERVER as a server", async () => {
    fetchResponses[CONFIG_PATH] = "192.0.2.40: box-a | OLLAMA_REMOTE\n192.0.2.41: box-b | OLLAMA_DEFAULT_SERVER";
    const hosts = await getIndexFunction("getOllamaHosts")();
    expect(hosts.map((h) => h.ip)).toMatchInlineSnapshot(`
      [
        "192.0.2.41",
        "192.0.2.40",
        "127.0.0.1",
      ]
    `);
  });

  it("separates tags from hostnames and omits inline comments", async () => {
    fileSystem[CONFIG_PATH] = ["# server comment", "192.0.2.60: box-a | OLLAMA_REMOTE | ANDROID # trailing comment"].join("\n");

    await runScript("software/metadata/ip-address.config.js");

    expect(fileSystem[".build/ip-address.config.hostnamesGroupedByID"]).toMatchInlineSnapshot(`
      "192.0.2.60
      box-a"
    `);
    expect(fileSystem[".build/ip-address.config.etcHostnamesMappings"]).toMatchInlineSnapshot(`"192.0.2.60 box-a"`);
    expect(JSON.parse(fileSystem[".build/ip-address.config.hostnamesFlattened"])).toMatchInlineSnapshot(`
      [
        [
          "box-a",
          "192.0.2.60",
          {
            "IS_FIRST_IP_IN_GROUP": true,
            "NO_SSH": false,
            "OSX_REMOTE": false,
            "WINDOWS_REMOTE": false,
          },
        ],
      ]
    `);
  });

  it("uses the first OLLAMA_DEFAULT_SERVER when several are tagged", async () => {
    fetchResponses[CONFIG_PATH] =
      "192.0.2.50: box-a | OLLAMA_REMOTE | OLLAMA_DEFAULT_SERVER\n192.0.2.51: box-b | OLLAMA_REMOTE | OLLAMA_DEFAULT_SERVER";
    const hosts = await getIndexFunction("getOllamaHosts")();
    expect(hosts.filter((h) => h.isDefault).map((h) => h.ip)).toMatchInlineSnapshot(`
      [
        "192.0.2.50",
      ]
    `);
  });
});

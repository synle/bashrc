/** Verify required EmuDeck staging runs before optional SteamOS setup. */
import { afterEach, expect, it } from "vitest";
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { extractSetupSection } from "./steamosSetup.sections.js";

/** SteamOS setup source used to extract the production installer function. */
const setupSource = fs.readFileSync("software/scripts/steamos/setup.bash", "utf8");
/** Production shared-installer function without executing the rest of SteamOS setup. */
const sharedInstallerSource = extractSetupSection(
  setupSource,
  "function _run_steamos_shared_installer() {",
  "\n# --- END - Decky Loader + plugins + CSS Loader themes ---",
);
/** Required EmuDeck caller path, executed independently with isolated shell functions. */
const requiredEmudeckSource = extractSetupSection(
  setupSource,
  "# --- BEGIN - Required EmuDeck staging ---",
  "# --- END - Required EmuDeck staging ---",
);
/** Temporary roots created by this suite. */
const roots = [];

/** Remove only temporary roots owned by this suite. */
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

/** Create a private home and a fake shared-installer download. */
function createFixture(options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "steamos-emudeck-"));
  roots.push(root);
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  fs.mkdirSync(home);
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(home, "bootstrap"),
    [
      "#!/bin/bash",
      'printf \'%s\\n\' "$*" >> "$HOME/invocations"',
      'case "$*" in',
      '  *software/scripts/cachyos/emudeck.sh*) exit "${EMUDECK_STATUS:-0}" ;;',
      '  *) exit "${OPTIONAL_STATUS:-0}" ;;',
      "esac",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  fs.writeFileSync(
    path.join(bin, "curl"),
    '#!/bin/sh\noutput=\nwhile [ "$#" -gt 0 ]; do\n  case "$1" in\n    -o) output="$2"; shift 2 ;;\n    --connect-timeout | --max-time) shift 2 ;;\n    -*) shift ;;\n    *) shift ;;\n  esac\ndone\nif [ "${CURL_STATUS:-0}" -ne 0 ]; then exit "$CURL_STATUS"; fi\ncp "$HOME/bootstrap" "$output"\n',
    { mode: 0o755 },
  );
  return {
    root,
    home,
    env: {
      ...process.env,
      HOME: home,
      PATH: `${bin}:${process.env.PATH}`,
      BASH_ENV: "",
      ENV: "",
      STEAMOS_DECKY_SETUP_ENABLED: "0",
      CURL_STATUS: options.curlStatus ?? "0",
      EMUDECK_STATUS: options.emudeckStatus ?? "0",
      OPTIONAL_STATUS: options.optionalStatus ?? "0",
    },
  };
}

/** Run the production shared-installer function and record its required-stage result. */
function runSharedInstaller(fixture) {
  const script = [
    sharedInstallerSource,
    "if _run_steamos_shared_installer; then status=0; else status=$?; fi",
    'printf \'%s\\n\' "$STEAMOS_REQUIRED_EMUDECK_FAILED" > "$HOME/required-failed"',
    'exit "$status"',
  ].join("\n");
  return spawnSync("/bin/bash", ["-c", script], {
    encoding: "utf8",
    timeout: 15000,
    env: fixture.env,
  });
}

/** Read recorded installer calls without adding an empty item. */
function readInvocations(home) {
  const file = path.join(home, "invocations");
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n") : [];
}

it("stages EmuDeck before optional SteamOS setup scripts", () => {
  const fixture = createFixture();
  const result = runSharedInstaller(fixture);

  expect(result.status, result.stderr).toBe(0);
  expect(fs.readFileSync(path.join(fixture.home, "required-failed"), "utf8")).toBe("0\n");
  expect(readInvocations(fixture.home)).toMatchInlineSnapshot(`
    [
      "--skip-prompt --files=software/scripts/cachyos/emudeck.sh",
      "--skip-prompt --files=url-porter,skippy-ff,software/scripts/advanced/lsp/zed.js,software/scripts/advanced/zed.js,software/scripts/advanced/ghostty.js,tmux,vim-config,vim-jetpack,systemd-resolved-dns.su.js",
    ]
  `);
});

it("stops the optional SteamOS batch when required EmuDeck staging fails", () => {
  const fixture = createFixture({ emudeckStatus: "37" });
  const result = runSharedInstaller(fixture);

  expect(result.status).toBe(37);
  expect(fs.readFileSync(path.join(fixture.home, "required-failed"), "utf8")).toBe("1\n");
  expect(readInvocations(fixture.home)).toMatchInlineSnapshot(`
    [
      "--skip-prompt --files=software/scripts/cachyos/emudeck.sh",
    ]
  `);
});

it("marks a shared-installer download failure as a required EmuDeck failure", () => {
  const fixture = createFixture({ curlStatus: "22" });
  const result = runSharedInstaller(fixture);

  expect(result.status).toBe(22);
  expect(fs.readFileSync(path.join(fixture.home, "required-failed"), "utf8")).toBe("1\n");
  expect(readInvocations(fixture.home)).toMatchInlineSnapshot(`[]`);
});

it("keeps optional SteamOS installer failures separate from required EmuDeck", () => {
  const fixture = createFixture({ optionalStatus: "37" });
  const result = runSharedInstaller(fixture);

  expect(result.status).toBe(37);
  expect(fs.readFileSync(path.join(fixture.home, "required-failed"), "utf8")).toBe("0\n");
  expect(readInvocations(fixture.home)).toMatchInlineSnapshot(`
    [
      "--skip-prompt --files=software/scripts/cachyos/emudeck.sh",
      "--skip-prompt --files=url-porter,skippy-ff,software/scripts/advanced/lsp/zed.js,software/scripts/advanced/zed.js,software/scripts/advanced/ghostty.js,tmux,vim-config,vim-jetpack,systemd-resolved-dns.su.js",
    ]
  `);
});

it("stops SteamOS setup when the required EmuDeck pass fails", () => {
  const script = [
    "function _run_steamos_shared_installer() { STEAMOS_REQUIRED_EMUDECK_FAILED=1; return 37; }",
    "shared_installer_failed=0",
    requiredEmudeckSource,
  ].join("\n");
  const result = spawnSync("/bin/bash", ["-c", script], { encoding: "utf8", timeout: 5000 });

  expect(result.status).toBe(1);
  expect(result.stderr).toContain("SteamOS setup stopped: required EmuDeck staging failed.");
});

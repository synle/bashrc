/** Behavior checks for the advanced profile's local Light OCR command. */
import { describe, it, expect } from "vitest";
import { spawnSync } from "child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

/** Repository root containing the profile source. */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** OCR wrapper definition without unrelated profile content. */
const PROFILE = readFileSync(path.join(ROOT, "software/bootstrap/profile-advanced.sh"), "utf8");
const START = PROFILE.indexOf("# ocr: recognize text from local PDF, JPEG, and PNG files");
const END = PROFILE.indexOf("# --- Aliases: Git ---", START);
const WRAPPER = PROFILE.slice(START, END);
/** Real help predicate shared by the profile. */
const HELP = readFileSync(path.join(ROOT, "software/bootstrap/common-functions.bash"), "utf8").match(
  /function is_help_arg\(\) \{[\s\S]*?\n\}/,
)[0];

/** Runs the profile wrapper with an isolated OCR package and fake npm installer. */
function runOcr(args, { packageAvailable = true } = {}) {
  const sandbox = mkdtempSync(path.join(os.tmpdir(), "ocr-wrapper-"));
  const bin = path.join(sandbox, "bin");
  const root = path.join(sandbox, "extra root");
  mkdirSync(bin);
  symlinkSync(process.execPath, path.join(bin, "node"));
  symlinkSync("/usr/bin/tr", path.join(bin, "tr"));
  const npmLog = path.join(sandbox, "npm.log");
  writeFileSync(path.join(bin, "npm"), `#!/bin/sh\nprintf '%s\\n' "$*" > '${npmLog}'\n`, { mode: 0o755 });

  if (packageAvailable) {
    const packageFolder = path.join(root, "ocr/node_modules/@arcships/light-ocr");
    mkdirSync(packageFolder, { recursive: true });
    writeFileSync(path.join(packageFolder, "package.json"), '{"main":"index.js"}');
    writeFileSync(
      path.join(packageFolder, "index.js"),
      `exports.createEngine = async () => ({ recognizeEncoded: async (bytes) => ({ lines: [{ text: bytes.toString() }] }), close: async () => {} });\nexports.recognizeDocument = async function* () { yield { index: 0, lines: [{ text: "pdf text" }] }; };\n`,
    );
  }

  try {
    const result = spawnSync("/bin/bash", ["--noprofile", "--norc", "-c", `${HELP}\n${WRAPPER}\nocr "$@"`, "test", ...args], {
      encoding: "utf8",
      env: { ...process.env, BASH_ENV: "/dev/null", PATH: bin, SY_ROOT_FOLDER: root },
      timeout: 10000,
    });
    return { result, npmLog: existsSync(npmLog) ? readFileSync(npmLog, "utf8").trim() : "" };
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
}

describe("ocr profile wrapper", () => {
  it("combines image and PDF text in input order with absolute source paths", () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), "ocr-inputs-"));
    const image = path.join(folder, "first image.jpg");
    const pdf = path.join(folder, "second.pdf");
    const output = path.join(folder, "result.md");
    writeFileSync(image, "image text");
    writeFileSync(pdf, "%PDF-test");
    try {
      const { result } = runOcr([image, pdf, output]);
      expect(result.status).toBe(0);
      expect(readFileSync(output, "utf8")).toBe(`${realpathSync(image)}\n\nimage text\n\n${realpathSync(pdf)}\n\n## Page 1\n\npdf text\n`);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("writes separate Markdown files to a positional output folder", () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), "ocr-output-"));
    const image = path.join(folder, "scan.png");
    const outputFolder = path.join(folder, "markdown");
    writeFileSync(image, "recognized");
    try {
      const { result } = runOcr([image, outputFolder]);
      expect(result.status).toBe(0);
      expect(readFileSync(path.join(outputFolder, "scan.png.md"), "utf8")).toBe(`${realpathSync(image)}\n\nrecognized\n`);
      expect(result.stdout).toBe("");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("installs the pinned Light OCR package when called without arguments", () => {
    const { result, npmLog } = runOcr([], { packageAvailable: false });
    expect(result.status).toBe(0);
    expect(npmLog).toContain("@arcships/light-ocr@0.5.9");
    expect(npmLog).toContain("--ignore-scripts");
  });

  it("shows local help without installing the package", () => {
    const { result, npmLog } = runOcr(["--help"], { packageAvailable: false });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("OUTPUT.md combines inputs in order");
    expect(npmLog).toBe("");
  });
});

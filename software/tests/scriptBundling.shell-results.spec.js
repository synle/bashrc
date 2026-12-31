import { describe, it, expect } from "vitest";

import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

import { fetchResponses, getIndexFunction, getIndexConstant, getSandboxProcess, setSandboxGlobal } from "./setup.js";

const _emitBundledShScripts = getIndexFunction("_emitBundledShScripts");
const _printScriptProcessingResultsDirect = getIndexFunction("_printScriptProcessingResultsDirect");
const printScriptProcessingResults = getIndexFunction("printScriptProcessingResults");
const scriptProcessingResults = getIndexConstant("scriptProcessingResults");

/** Builds one shell-runner entry for the given test script. */
function shellEntry(file, index) {
  return {
    file,
    originalFile: file,
    isRefreshTarget: false,
    index,
    resolved: { fileExists: true, resolvedFile: file },
  };
}

describe("_emitBundledShScripts result tracking", () => {
  it("reports the same skip and error outcomes for individual and bundled scripts", async () => {
    const emitted = [];
    const tempFolder = fs.mkdtempSync(path.join(os.tmpdir(), "bashrc-script-status-"));
    const timingPath = path.join(tempFolder, "run_timing.json");
    const restrictedPath = path.join(tempFolder, "bin");
    const sandboxProcess = getSandboxProcess();
    const originalExecPath = sandboxProcess.execPath;
    fs.mkdirSync(restrictedPath);
    for (const binary of ["bash", "date", "rm"]) {
      fs.symlinkSync(path.join("/bin", binary), path.join(restrictedPath, binary));
    }
    const commonFunctions = path.resolve("software/bootstrap/common-functions.bash");
    const gamingSkip = `source ${JSON.stringify(commonFunctions)}\nis_system_gaming=1\nexit_if_game_system`;
    const platformSkip = `source ${JSON.stringify(commonFunctions)}\nskip_script "unsupported platform"`;
    const individualPath = "software/scripts/individual-skip.sh";
    const bundledSkipPath = "software/scripts/bundled-skip.sh";
    const bundledErrorPath = "software/scripts/bundled-error.sh";
    const bundledSuccessPath = "software/scripts/bundled-success.sh";
    fetchResponses[individualPath] = gamingSkip;
    fetchResponses[bundledSkipPath] = platformSkip;
    fetchResponses[bundledErrorPath] = "exit 23";
    fetchResponses[bundledSuccessPath] = "printf '%s\\n' success";
    fs.writeFileSync(timingPath, JSON.stringify({ scripts: {} }));
    setSandboxGlobal("emitBash", (line) => emitted.push(line));
    setSandboxGlobal("BASHRC_TEMP_DIR", tempFolder);
    setSandboxGlobal("IS_DRY_RUN", false);
    sandboxProcess.execPath = process.execPath;

    try {
      await _emitBundledShScripts([shellEntry(individualPath, 0)], [individualPath], 3);
      await _emitBundledShScripts(
        [shellEntry(bundledSkipPath, 1), shellEntry(bundledErrorPath, 2), shellEntry(bundledSuccessPath, 3)],
        [bundledSkipPath, bundledErrorPath, bundledSuccessPath],
        4,
      );
      const result = spawnSync("/bin/bash", ["-c", emitted.join("\n")], {
        encoding: "utf8",
        env: { ...process.env, BASHRC_TEMP_DIR: tempFolder, PATH: restrictedPath, BASH_ENV: "" },
      });
      expect(result.status, result.stderr).toBe(0);

      const timing = JSON.parse(fs.readFileSync(timingPath, "utf8"));
      expect(
        [individualPath, bundledSkipPath, bundledErrorPath, bundledSuccessPath].map((file) => {
          const { status, error } = timing.scripts[file];
          return { file, status, error };
        }),
      ).toMatchInlineSnapshot(`
        [
          {
            "error": "not applicable on gaming systems",
            "file": "software/scripts/individual-skip.sh",
            "status": "skipped",
          },
          {
            "error": "unsupported platform",
            "file": "software/scripts/bundled-skip.sh",
            "status": "skipped",
          },
          {
            "error": "Exited with status 23",
            "file": "software/scripts/bundled-error.sh",
            "status": "error",
          },
          {
            "error": "",
            "file": "software/scripts/bundled-success.sh",
            "status": "success",
          },
        ]
      `);
    } finally {
      delete fetchResponses[individualPath];
      delete fetchResponses[bundledSkipPath];
      delete fetchResponses[bundledErrorPath];
      delete fetchResponses[bundledSuccessPath];
      scriptProcessingResults.length = 0;
      setSandboxGlobal("emitBash", undefined);
      setSandboxGlobal("BASHRC_TEMP_DIR", "");
      if (originalExecPath === undefined) delete sandboxProcess.execPath;
      else sandboxProcess.execPath = originalExecPath;
      fs.rmSync(tempFolder, { recursive: true, force: true });
    }
  });

  it("prints runtime outcomes with per-script bundle labels in the normal summary", () => {
    const emitted = [];
    const tempFolder = fs.mkdtempSync(path.join(os.tmpdir(), "bashrc-script-summary-"));
    const timingPath = path.join(tempFolder, "run_timing.json");
    const bundleLabel = "Bundle #1 SH Bundle (2 scripts)";
    const results = [
      { file: "ok.sh", path: "ok.sh", status: "success", description: "", bundleLabel: "" },
      { file: "skip.sh", path: "skip.sh", status: "success", description: "", bundleLabel },
      { file: "bad.sh", path: "bad.sh", status: "success", description: "", bundleLabel },
    ];
    setSandboxGlobal("emitBash", (line) => emitted.push(line));
    setSandboxGlobal("BASHRC_TEMP_DIR", tempFolder);

    try {
      printScriptProcessingResults(results);
      fs.writeFileSync(
        timingPath,
        JSON.stringify({
          results,
          scripts: {
            "ok.sh": { status: "success", duration_ms: 1 },
            "skip.sh": { status: "skipped", duration_ms: 2, error: "unsupported platform" },
            "bad.sh": { status: "error", duration_ms: 3, error: "Exited with status 23" },
          },
        }),
      );
      const run = spawnSync("/bin/bash", ["-c", emitted.join("\n")], {
        encoding: "utf8",
        env: { ...process.env, BASHRC_TEMP_DIR: tempFolder },
      });
      expect(run.status).toBe(0);
      expect(run.stderr).toContain("1 Success / 1 Error / 1 Skipped");
      expect(run.stderr).toContain("Success (1ms) - ok.sh.");
      expect(run.stderr).toContain("## " + bundleLabel);
      expect(run.stderr).toContain("Skipped (2ms) - skip.sh. unsupported platform");
      expect(run.stderr).toContain("Error (3ms) - bad.sh (bad.sh). Exited with status 23.");
    } finally {
      setSandboxGlobal("emitBash", undefined);
      setSandboxGlobal("BASHRC_TEMP_DIR", "");
      fs.rmSync(tempFolder, { recursive: true, force: true });
    }
  });

  it("prints the same three terminal statuses in the direct fallback", () => {
    const output = [];
    setSandboxGlobal("echo", (...parts) => output.push(parts.join(" ")));

    try {
      _printScriptProcessingResultsDirect([
        { file: "ok.sh", path: "ok.sh", status: "success", description: "", bundleLabel: "" },
        { file: "bad.sh", path: "bad.sh", status: "error", description: "failed", bundleLabel: "" },
        { file: "skip.sh", path: "skip.sh", status: "skipped", description: "unsupported platform", bundleLabel: "" },
      ]);
    } finally {
      setSandboxGlobal("echo", undefined);
    }

    expect(output.join("\n")).toContain("3 files");
    expect(output.join("\n")).toContain("1 Success / 1 Error / 1 Skipped");
    expect(output.join("\n")).toContain("Success - ok.sh");
    expect(output.join("\n")).toContain("Error - bad.sh");
    expect(output.join("\n")).toContain("Skipped - skip.sh. unsupported platform");
  });
});

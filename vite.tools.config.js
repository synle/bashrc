import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { defineConfig } from "vite";

/** Repository root resolved from this standalone Vite config. */
const REPO_ROOT = path.dirname(fileURLToPath(import.meta.url));
/** Generated directory shared by all PR command and plugin artifacts. */
const BUILD_FOLDER = path.join(REPO_ROOT, ".build");
/** Node built-ins retained for the host runtime. */
const NODE_BUILTINS = new Set(["child_process", "crypto", "fs", "os", "path", "url"]);
/** Host-provided OpenCode and OpenTUI packages retained outside the plugin bundle. */
const PLUGIN_RUNTIME_ROOTS = Object.freeze(["@opencode/plugin", "@opentui/solid", "solid-js"]);
/** Previously emitted output names with duplicated extensions, kept as cleanup targets. */
const OBSOLETE_TOOL_OUTPUT_NAMES = Object.freeze(["pr-list.js.js", "pr-ledger.js.js", "pr-ledger-opencode-plugin.mjs.mjs"]);
/** Build targets keyed by the Vite mode passed from the npm scripts. */
const BUILD_TARGETS = Object.freeze({
  "pr-list": {
    entry: path.join(REPO_ROOT, "software/scripts/git.pr_list.cjs"),
    format: "cjs",
    fileName: "pr-list",
  },
  "pr-ledger": {
    entry: path.join(REPO_ROOT, "software/scripts/advanced/llm/pr-ledger-cli.mjs"),
    format: "cjs",
    fileName: "pr-ledger",
  },
  "pr-ledger-opencode-plugin": {
    entry: path.join(REPO_ROOT, "software/scripts/advanced/llm/opencode/pr-ledger-sidebar/tui.tsx"),
    format: "es",
    fileName: "pr-ledger-opencode-plugin",
    packageManifest: path.join(REPO_ROOT, "software/scripts/advanced/llm/opencode/pr-ledger-sidebar/package.json"),
  },
});

/** Keeps Node built-ins and host-provided UI packages outside generated bundles.
 * @param {string} id Module specifier resolved by Vite.
 * @returns {boolean} Whether the runtime provides this module.
 */
function isRuntimeModule(id) {
  return id.startsWith("node:") || NODE_BUILTINS.has(id) || PLUGIN_RUNTIME_ROOTS.some((root) => id === root || id.startsWith(`${root}/`));
}

/** Removes obsolete duplicate-extension artifacts from earlier tool bundle builds.
 * @returns {import("vite").Plugin} Vite hook that removes only known generated names.
 */
function removeObsoleteToolOutputs() {
  return {
    name: "remove-obsolete-tool-bundle-names",
    buildStart() {
      for (const name of OBSOLETE_TOOL_OUTPUT_NAMES) {
        const obsoletePath = path.join(BUILD_FOLDER, name);
        if (fs.existsSync(obsoletePath)) fs.unlinkSync(obsoletePath);
      }
    },
  };
}

/** Copies the required OpenCode package manifest beside the generated plugin artifact.
 * @returns {import("vite").Plugin} Vite hook that writes the manifest into `.build/`.
 */
function writePluginManifest() {
  return {
    name: "write-pr-ledger-opencode-plugin-manifest",
    closeBundle() {
      const target = path.join(BUILD_FOLDER, "pr-ledger-opencode-plugin.package.json");
      const source = BUILD_TARGETS["pr-ledger-opencode-plugin"].packageManifest;
      fs.mkdirSync(BUILD_FOLDER, { recursive: true });
      fs.writeFileSync(target, fs.readFileSync(source, "utf8"));
    },
  };
}

/** Builds one self-contained local tool or plugin artifact. */
export default defineConfig(({ mode }) => {
  const target = BUILD_TARGETS[mode];
  if (!target) throw new Error(`Unsupported tool bundle build mode: ${mode}`);

  return {
    plugins: [removeObsoleteToolOutputs(), ...(target.packageManifest ? [writePluginManifest()] : [])],
    build: {
      outDir: BUILD_FOLDER,
      emptyOutDir: false,
      minify: false,
      lib: {
        entry: target.entry,
        formats: [target.format],
        fileName: target.fileName,
      },
      rolldownOptions: {
        external: isRuntimeModule,
        output: {
          codeSplitting: false,
        },
      },
    },
  };
});

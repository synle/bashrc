/** Verifies managed model names never pin context windows or replace user model metadata. */
import { beforeAll, describe, expect, it } from "vitest";
import { fileSystem, getIndexConstant, getIndexFunction, loadScriptHelpers, setSandboxGlobal } from "./setup.js";

beforeAll(() => {
  loadScriptHelpers("software/scripts/advanced/llm/claude/setup.js");
  loadScriptHelpers("software/scripts/advanced/llm/gemini/setup.js");
  loadScriptHelpers("software/scripts/advanced/llm/copilot/setup.js");
  loadScriptHelpers("software/scripts/advanced/llm/opencode/setup.js");
});

describe("Claude managed model selection", () => {
  it("seeds only the model ID without selecting a context variant", async () => {
    await getIndexFunction("_doSettingsWork")("/mock/home/.claude");

    const settings = JSON.parse(fileSystem["/mock/home/.claude/settings.json"]);
    expect(settings.model).toMatchInlineSnapshot(`"claude-opus-4-7"`);
    expect(settings).not.toHaveProperty("modelOverrides");
  });

  it("migrates the exact former managed context variant and remains idempotent", async () => {
    fileSystem["/mock/home/.claude/settings.json"] = JSON.stringify({
      model: "claude-opus-4-7[1m]",
      env: { USER_SETTING: "kept" },
    });

    await getIndexFunction("_doSettingsWork")("/mock/home/.claude");

    const firstRun = fileSystem["/mock/home/.claude/settings.json"];
    expect(JSON.parse(firstRun).model).toMatchInlineSnapshot(`"claude-opus-4-7"`);
    expect(JSON.parse(firstRun).env).toMatchInlineSnapshot(`
      {
        "CLAUDE_CODE_MAX_RETRIES": "5",
        "CLAUDE_CODE_OVERLOADED_RETRY_BASE_DELAY_MS": "2000",
        "CLAUDE_CODE_OVERLOADED_RETRY_MAX_DELAY_MS": "32000",
        "USER_SETTING": "kept",
      }
    `);
    await getIndexFunction("_doSettingsWork")("/mock/home/.claude");
    expect(fileSystem["/mock/home/.claude/settings.json"]).toBe(firstRun);
  });

  it("sets retry limits while preserving explicit retry and unrelated environment values", async () => {
    fileSystem["/mock/home/.claude/settings.json"] = JSON.stringify({
      env: { CLAUDE_CODE_MAX_RETRIES: "2", USER_SETTING: "kept" },
    });

    await getIndexFunction("_doSettingsWork")("/mock/home/.claude");

    expect(JSON.parse(fileSystem["/mock/home/.claude/settings.json"]).env).toMatchInlineSnapshot(`
      {
        "CLAUDE_CODE_MAX_RETRIES": "2",
        "CLAUDE_CODE_OVERLOADED_RETRY_BASE_DELAY_MS": "2000",
        "CLAUDE_CODE_OVERLOADED_RETRY_MAX_DELAY_MS": "32000",
        "USER_SETTING": "kept",
      }
    `);
  });

  it.each(["sonnet", "claude-sonnet-4-6[1m]", "claude-opus-4-7", ""])("preserves an explicit user model %j", async (model) => {
    fileSystem["/mock/home/.claude/settings.json"] = JSON.stringify({ model });

    await getIndexFunction("_doSettingsWork")("/mock/home/.claude");

    expect(JSON.parse(fileSystem["/mock/home/.claude/settings.json"]).model).toBe(model);
  });
});

describe("Other clients retain native or user-owned context metadata", () => {
  it("writes OpenCode Copilot names and fast variants without model limits", () => {
    const registry = getIndexConstant("LLM_COPILOT_MODEL_EXTENSIONS");
    setSandboxGlobal("LLM_COPILOT_MODEL_EXTENSIONS", {
      "catalog-model": {},
      "fast-model": { fast: { options: { speed: "fast" }, headers: { "X-Fast": "enabled" } } },
    });

    try {
      const config = getIndexFunction("_buildOpencodeConfig")([]);
      expect(JSON.parse(JSON.stringify(config.provider["github-copilot"].models))).toMatchInlineSnapshot(`
        {
          "catalog-model": {
            "name": "github-copilot / catalog-model",
          },
          "fast-model": {
            "name": "github-copilot / fast-model",
            "variants": {
              "fast": {
                "headers": {
                  "X-Fast": "enabled",
                },
                "options": {
                  "speed": "fast",
                },
              },
            },
          },
        }
      `);
    } finally {
      setSandboxGlobal("LLM_COPILOT_MODEL_EXTENSIONS", registry);
    }
  });

  it("lets the OpenCode review agent inherit the active session model", () => {
    const config = getIndexFunction("_buildOpencodeConfig")([]);

    expect(config.agent.review).not.toHaveProperty("model");
  });

  it("sets Gemini's total attempt limit while preserving user retry and other general settings", async () => {
    fileSystem["/mock/home/.gemini/settings.json"] = JSON.stringify({ general: { maxAttempts: 4, preferredEditor: "vim" } });

    await getIndexFunction("_doGeminiSettingsWork")("/mock/home/.gemini");

    expect(JSON.parse(fileSystem["/mock/home/.gemini/settings.json"]).general).toMatchInlineSnapshot(`
      {
        "enableAutoUpdate": false,
        "maxAttempts": 4,
        "preferredEditor": "vim",
        "sessionRetention": {
          "enabled": true,
          "maxAge": "30d",
        },
      }
    `);
  });

  it("seeds captured Copilot preferences without changing user model selection", async () => {
    fileSystem["/mock/home/.copilot/settings.json"] = JSON.stringify({ model: "user-model" });

    await getIndexFunction("_doCopilotSettingsWork")("/mock/home/.copilot");

    const settings = JSON.parse(fileSystem["/mock/home/.copilot/settings.json"]);
    expect(settings.model).toBe("user-model");
    expect({
      notifications: settings.notifications,
      screenReader: settings.screenReader,
      telemetry: settings.telemetry,
    }).toMatchInlineSnapshot(`
      {
        "notifications": false,
        "screenReader": false,
        "telemetry": {
          "capture": {
            "identity": false,
            "policyDetail": false,
            "prompts": false,
            "responses": false,
            "toolArguments": false,
            "toolOutput": false,
          },
          "captureContent": false,
        },
      }
    `);
    expect(getIndexConstant("COPILOT_MANAGED_SETTINGS")).not.toHaveProperty("model");
    expect(getIndexConstant("GEMINI_MANAGED_SETTINGS")).not.toHaveProperty("model");
  });
});

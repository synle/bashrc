/** Verifies the shared retry budget and generated Pi/OpenCode 499 recovery handlers. */
import { beforeAll, describe, expect, it } from "vitest";
import vm from "vm";
import { fileSystem, getIndexConstant, getIndexFunction, loadScriptHelpers, setSandboxGlobal } from "./setup.js";

/** Fixed home used by the generated client-plugin fixtures. */
const HOME = "/mock/home";
/** Persisted Pi retry extension destination. */
const PI_RETRY_EXTENSION = `${HOME}/.pi/agent/extensions/sy-499-retry.js`;
/** Persisted OpenCode retry plugin destination. */
// const OPENCODE_RETRY_PLUGIN = `${HOME}/.config/opencode/plugins/sy-499-retry/index.ts`;

beforeAll(() => {
  loadScriptHelpers("software/scripts/advanced/llm/_common/retry-policy.common.js");
  // loadScriptHelpers("software/scripts/advanced/llm/opencode/setup.js");
  loadScriptHelpers("software/scripts/advanced/llm/pi/setup.js");
  setSandboxGlobal("getLLMConfigHome", () => HOME);
});

describe("shared LLM retry policy", () => {
  it("keeps retries bounded and names the transient statuses", () => {
    const policy = getIndexConstant("LLM_RETRY_POLICY");
    expect({
      maxRetries: policy.maxRetries,
      baseDelayMs: policy.baseDelayMs,
      maxDelayMs: policy.maxDelayMs,
      jitterRatio: policy.jitterRatio,
      retryableStatusCodes: [...policy.retryableStatusCodes],
    }).toMatchInlineSnapshot(`
      {
        "baseDelayMs": 2000,
        "jitterRatio": 0.25,
        "maxDelayMs": 30000,
        "maxRetries": 5,
        "retryableStatusCodes": [
          408,
          409,
          429,
          499,
          500,
          502,
          503,
          504,
          520,
          524,
          525,
          529,
        ],
      }
    `);
  });

  it("applies exponential backoff, jitter, and the maximum delay", () => {
    const getDelay = getIndexFunction("getLLMRetryDelayMs");
    expect([getDelay(1, () => 0), getDelay(1, () => 0.999), getDelay(2, () => 0.5), getDelay(5, () => 0.5)]).toMatchInlineSnapshot(`
      [
        1500,
        2499,
        4000,
        30000,
      ]
    `);
    expect(() => getDelay(0)).toThrow("Retry number must be a positive safe integer");
    expect(() => getDelay(1, () => 1)).toThrow("Retry jitter source must return a number in [0, 1)");
  });

  it("recognizes explicit HTTP 499 errors without matching request IDs", () => {
    const is499 = getIndexFunction("isLLMHttp499Error");
    expect([
      is499("github-copilot API error (499): 499 status code (no body)"),
      is499("HTTP 499 Client Closed Request"),
      is499("request id 499abcd failed"),
      is499("HTTP 502 Bad Gateway"),
    ]).toMatchInlineSnapshot(`
      [
        true,
        true,
        false,
        false,
      ]
    `);
  });

  it("counts only retry markers since the last completed assistant response", () => {
    const countMarkers = getIndexFunction("countLLMRetryMarkers");
    expect(
      countMarkers(
        [
          { type: "custom_message", customType: "sy-499-retry" },
          { type: "message", message: { role: "assistant", stopReason: "end_turn" } },
          { type: "custom_message", customType: "sy-499-retry" },
        ],
        "sy-499-retry",
      ),
    ).toBe(1);
  });
});

// TODO: Deprecated OpenCode v2 tests. Keep these disabled while v1 is active.
// describe("OpenCode 499 retry plugin", () => {
//   it("retries 499 with shared delay and leaves other statuses to native policy", async () => {
//     await getIndexFunction("_doOpencodeRetryPluginWork")();
//     const source = fileSystem[OPENCODE_RETRY_PLUGIN];
//     const program = source
//       .replace('import { Plugin } from "@opencode/plugin";', "")
//       .replace("export default Plugin.define({", "globalThis.retryPlugin = Plugin.define({");
//     const math = Object.create(Math);
//     math.random = () => 0.5;
//     const sandbox = { Math: math, Plugin: { define: (plugin) => plugin } };
//     vm.runInNewContext(program, sandbox);
//     const hooks = {};
//     await sandbox.retryPlugin.setup({ session: { hook: async (name, handler) => (hooks[name] = handler) } });
//
//     const retry = { error: { status: 499 }, attempt: 2, decision: { retry: false } };
//     hooks.retry(retry);
//     expect(retry.decision).toMatchInlineSnapshot(`
//       {
//         "delay": 2000,
//         "retry": true,
//       }
//     `);
//
//     const nativeStatus = { error: { status: 502 }, attempt: 1, decision: { retry: false } };
//     hooks.retry(nativeStatus);
//     expect(nativeStatus.decision).toMatchInlineSnapshot(`
//       {
//         "retry": false,
//       }
//     `);
//   });
//
//   it("stops after the configured 499 retry budget", async () => {
//     await getIndexFunction("_doOpencodeRetryPluginWork")();
//     const program = fileSystem[OPENCODE_RETRY_PLUGIN]
//       .replace('import { Plugin } from "@opencode/plugin";', "")
//       .replace("export default Plugin.define({", "globalThis.retryPlugin = Plugin.define({");
//     const sandbox = { Plugin: { define: (plugin) => plugin } };
//     vm.runInNewContext(program, sandbox);
//     let retryHook;
//     await sandbox.retryPlugin.setup({ session: { hook: async (_name, handler) => (retryHook = handler) } });
//
//     const finalAttempt = { error: { status: 499 }, attempt: 7, decision: { retry: true, delay: 0 } };
//     retryHook(finalAttempt);
//     expect(finalAttempt.decision).toMatchInlineSnapshot(`
//       {
//         "retry": false,
//       }
//     `);
//   });
// });
//

describe("Pi 499 continuation recovery", () => {
  it("continues after a provider 499 without replaying completed tool calls", async () => {
    await getIndexFunction("_doPiRetryExtensionWork")(`${HOME}/.pi/agent`);
    const program = fileSystem[PI_RETRY_EXTENSION]
      .replace("export default function (pi)", "function retryExtension(pi)")
      .concat("\nglobalThis.retryExtension = retryExtension;");
    const delays = [];
    const math = Object.create(Math);
    math.random = () => 0.5;
    const sandbox = {
      Math: math,
      setTimeout: (callback, delayMs) => {
        delays.push(delayMs);
        callback();
        return 1;
      },
      clearTimeout: () => {},
    };
    vm.runInNewContext(program, sandbox);
    const handlers = {};
    sandbox.retryExtension({ on: (name, handler) => (handlers[name] = handler) });

    const result = await handlers.agent_before_settle(
      {
        outcome: "error",
        context: {
          contextMessages: [
            {
              role: "assistant",
              stopReason: "error",
              errorMessage: "Error: github-copilot API error (499): 499 status code (no body)",
            },
          ],
        },
        entries: [],
      },
      { signal: undefined, sessionManager: { getBranch: () => [] } },
    );

    expect(delays).toMatchInlineSnapshot(`
      [
        2000,
      ]
    `);
    expect(result).toMatchObject({ continue: true });
    expect(result.entries.at(-1)).toMatchObject({
      type: "custom_message",
      customType: "sy-499-retry",
      display: false,
      details: { attempt: 1 },
    });
  });

  it("does not retry aborted runs or failures after the retry budget", async () => {
    await getIndexFunction("_doPiRetryExtensionWork")(`${HOME}/.pi/agent`);
    const program = fileSystem[PI_RETRY_EXTENSION]
      .replace("export default function (pi)", "function retryExtension(pi)")
      .concat("\nglobalThis.retryExtension = retryExtension;");
    const sandbox = {
      setTimeout: () => {
        throw new Error("Unexpected delay");
      },
      clearTimeout: () => {},
    };
    vm.runInNewContext(program, sandbox);
    const handlers = {};
    sandbox.retryExtension({ on: (name, handler) => (handlers[name] = handler) });
    const message = { role: "assistant", stopReason: "error", errorMessage: "HTTP 499 Client Closed Request" };
    const context = { sessionManager: { getBranch: () => [] } };

    const aborted = await handlers.agent_before_settle(
      { outcome: "aborted", context: { contextMessages: [message] }, entries: [] },
      context,
    );
    const exhausted = await handlers.agent_before_settle(
      {
        outcome: "error",
        context: { contextMessages: [message] },
        entries: [],
      },
      {
        ...context,
        sessionManager: {
          getBranch: () => Array.from({ length: 5 }, () => ({ type: "custom_message", customType: "sy-499-retry" })),
        },
      },
    );

    expect(aborted).toBeUndefined();
    expect(exhausted).toBeUndefined();
  });
});

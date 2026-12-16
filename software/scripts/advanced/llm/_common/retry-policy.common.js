/** Shared retry budget and transient HTTP statuses for managed LLM clients. */
const LLM_RETRY_POLICY = Object.freeze({
  maxRetries: 5,
  baseDelayMs: 2000,
  maxDelayMs: 30000,
  jitterRatio: 0.25,
  retryableStatusCodes: Object.freeze([408, 409, 429, 499, 500, 502, 503, 504, 520, 524, 525, 529]),
});

/**
 * Calculates capped exponential backoff with symmetric jitter.
 * @param {number} retryNumber - One-based retry number.
 * @param {() => number} [random=Math.random] - Random source returning a value in [0, 1).
 * @returns {number} Delay in milliseconds, capped by the shared policy.
 * @throws {RangeError} If the retry number or random value is invalid.
 * @throws {TypeError} If the random source is not callable.
 */
function getLLMRetryDelayMs(retryNumber, random = Math.random) {
  if (!Number.isSafeInteger(retryNumber) || retryNumber < 1) {
    throw new RangeError("Retry number must be a positive safe integer");
  }
  if (typeof random !== "function") throw new TypeError("Retry jitter source must be a function");

  const randomValue = random();
  if (!Number.isFinite(randomValue) || randomValue < 0 || randomValue >= 1) {
    throw new RangeError("Retry jitter source must return a number in [0, 1)");
  }

  const exponentialDelay = Math.min(LLM_RETRY_POLICY.maxDelayMs, LLM_RETRY_POLICY.baseDelayMs * 2 ** (retryNumber - 1));
  const jitter = exponentialDelay * LLM_RETRY_POLICY.jitterRatio * (randomValue * 2 - 1);
  return Math.max(0, Math.min(LLM_RETRY_POLICY.maxDelayMs, Math.round(exponentialDelay + jitter)));
}

/**
 * Recognizes explicit HTTP 499 provider errors without matching unrelated request IDs.
 * @param {unknown} message - Provider error text.
 * @returns {boolean} Whether the message identifies HTTP 499.
 */
function isLLMHttp499Error(message) {
  if (typeof message !== "string") return false;
  return /\b(?:HTTP\s*499\b|status(?:\s+code)?\s*499\b|API\s+error\s*\(499\))/i.test(message);
}

/**
 * Counts consecutive retry markers after the latest completed assistant message.
 * @param {unknown} entries - Active session branch entries.
 * @param {string} marker - Custom-message type used to persist retry attempts.
 * @returns {number} Consecutive retry markers on the current failed turn.
 */
function countLLMRetryMarkers(entries, marker) {
  if (!Array.isArray(entries) || typeof marker !== "string" || !marker) return 0;

  let count = 0;
  for (const entry of entries) {
    if (entry?.type === "message" && entry.message?.role === "assistant" && entry.message.stopReason !== "error") count = 0;
    if (entry?.type === "custom_message" && entry.customType === marker) count += 1;
  }
  return count;
}

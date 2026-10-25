import { expect, test } from "vitest";
import { classifyProviderError } from "./providerErrors";

test("an exhausted-credit response takes precedence over its rate-limit status", () => {
  expect(classifyProviderError(Object.assign(new Error("No credits remaining"), { status: 429 }))).toBe("credit");
});

test("a stalled request is classified by TimeoutError even without a timeout message", () => {
  expect(classifyProviderError(Object.assign(new Error("The operation was aborted"), { name: "TimeoutError" }))).toBe("timeout");
});

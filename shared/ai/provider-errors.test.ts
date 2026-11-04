import { expect, test } from "vitest";
import { classifyProviderError, friendlyErrorMessage, MissingProviderKeyError } from "./providerErrors";
import {requireKey} from './providerStreams';
import {withServerEnvironment} from '../server-environment';

test('missing provider configuration produces an actionable message without exposing credentials', () => {
  withServerEnvironment({}, () => {
    try { requireKey('openrouter'); throw new Error('Expected missing key'); }
    catch(error) {
      expect(error).toBeInstanceOf(MissingProviderKeyError);
      expect(classifyProviderError(error)).toBe('configuration');
      expect(friendlyErrorMessage(classifyProviderError(error))).toContain('add an AI provider key');
    }
  });
  expect(classifyProviderError(Object.assign(new Error('Invalid API key secret-value'), {status:401}))).toBe('auth');
  expect(friendlyErrorMessage('auth')).not.toContain('secret-value');
});

test("an exhausted-credit response takes precedence over its rate-limit status", () => {
  expect(classifyProviderError(Object.assign(new Error("No credits remaining"), { status: 429 }))).toBe("credit");
});

test("a stalled request is classified by TimeoutError even without a timeout message", () => {
  expect(classifyProviderError(Object.assign(new Error("The operation was aborted"), { name: "TimeoutError" }))).toBe("timeout");
});

import { beforeEach, afterEach, expect, test, vi } from "vitest";
import {
  readLandingDraft,
  saveLandingDraft,
  clearLandingDraft,
} from "./landing-draft";
beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("window", {
    sessionStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());
test("the landing prompt survives authentication and is removed only when cleared", () => {
  const draft = "Research access to education in Somalia";
  expect(readLandingDraft()).toBe("");
  expect(saveLandingDraft(draft)).toBe(true);
  expect(readLandingDraft()).toBe(draft);
  expect(readLandingDraft()).toBe(draft);
  clearLandingDraft();
  expect(readLandingDraft()).toBe("");
});
test("drafts are bounded and storage failures do not falsely acknowledge a save", () => {
  saveLandingDraft("x".repeat(5000));
  expect(readLandingDraft()).toHaveLength(4000);
  vi.stubGlobal("window", {
    sessionStorage: {
      getItem: () => {
        throw Error("Blocked");
      },
      setItem: () => {
        throw Error("Blocked");
      },
      removeItem: () => {
        throw Error("Blocked");
      },
    },
  });
  expect(saveLandingDraft("Keep this prompt")).toBe(false);
  expect(readLandingDraft()).toBe("");
  expect(() => clearLandingDraft()).not.toThrow();
});

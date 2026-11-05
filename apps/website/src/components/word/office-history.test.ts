import {expect, test, vi} from "vitest";
import {preserveOfficeHistory} from "./office-history";

test("restores the framework's exact patched history methods after Office disables them", () => {
  const pushState = vi.fn(), replaceState = vi.fn();
  const history = {pushState: pushState as History["pushState"] | null, replaceState: replaceState as History["replaceState"] | null};
  const restore = preserveOfficeHistory(history);
  history.pushState = null; history.replaceState = null;
  restore();
  expect(history.pushState).toBe(pushState); expect(history.replaceState).toBe(replaceState);
});
test("does not overwrite a newer framework patch or replace methods with a null cache", () => {
  const history = {pushState: vi.fn() as History["pushState"] | null, replaceState: null};
  const restore = preserveOfficeHistory(history); const newer = vi.fn(); history.pushState = newer;
  restore();
  expect(history.pushState).toBe(newer); expect(history.replaceState).toBeNull();
});

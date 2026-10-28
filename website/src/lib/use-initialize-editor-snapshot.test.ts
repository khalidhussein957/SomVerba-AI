// @vitest-environment jsdom

import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useInitializeEditorSnapshot } from "./use-initialize-editor-snapshot";

const content = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "Student edits" }] }],
};
const contentJson = JSON.stringify(content);
type Props = {
  sync: Parameters<typeof useInitializeEditorSnapshot>[0];
  canEdit?: boolean;
  contentJson?: string;
};

// Mount the production effect used by DocumentEditor, with sync query states
// supplied explicitly so request timing cannot make the tests pass by chance.
function EditorInitialization({ sync, canEdit = true, contentJson }: Props) {
  useInitializeEditorSnapshot(sync, canEdit, contentJson);
  return null;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function render(props: Props) {
  await act(async () => {
    root.render(createElement(StrictMode, null, createElement(EditorInitialization, props)));
  });
}

test("an already-resolved missing snapshot replays identical seeds under Strict Mode", async () => {
  const create = vi.fn().mockResolvedValue(undefined);
  await render({ sync: { isLoading: false, create }, contentJson });
  // React replays mount effects; submitSnapshot accepts identical version-1
  // content idempotently. Both requests must carry the same saved document.
  expect(create).toHaveBeenCalledTimes(2);
  expect(create).toHaveBeenNthCalledWith(1, content);
  expect(create).toHaveBeenNthCalledWith(2, content);
  await render({ sync: { isLoading: false, create }, contentJson });
  await render({ sync: { isLoading: false }, contentJson });
  expect(create).toHaveBeenCalledTimes(2);
});

test("loading and changed seed content never initialize an existing snapshot", async () => {
  const create = vi.fn().mockResolvedValue(undefined);
  await render({ sync: { isLoading: true, create }, contentJson });
  await render({ sync: { isLoading: true, create }, contentJson: "{}" });
  await render({ sync: { isLoading: false }, contentJson });
  await render({ sync: { isLoading: false }, contentJson: "{}" });
  expect(create).not.toHaveBeenCalled();
});

test("loading becoming missing initializes even when callback and seed stay unchanged", async () => {
  const create = vi.fn().mockResolvedValue(undefined);
  await render({ sync: { isLoading: true, create }, contentJson });
  expect(create).not.toHaveBeenCalled();
  await render({ sync: { isLoading: false, create }, contentJson });
  expect(create).toHaveBeenCalledExactlyOnceWith(content);
  // Fresh sync objects must not cause duplicate initialization on re-render.
  await render({ sync: { isLoading: false, create }, contentJson });
  await render({ sync: { isLoading: false }, contentJson });
  expect(create).toHaveBeenCalledTimes(1);
});

test("a viewer becoming an editor seeds a missing snapshot", async () => {
  const create = vi.fn().mockResolvedValue(undefined);
  const sync = { isLoading: false, create };
  await render({ sync, canEdit: false, contentJson });
  expect(create).not.toHaveBeenCalled();
  await render({ sync, canEdit: true, contentJson });
  expect(create).toHaveBeenCalledExactlyOnceWith(content);
  await render({ sync, canEdit: false, contentJson: "{}" });
  expect(create).toHaveBeenCalledTimes(1);
});

test("content arriving after a missing snapshot initializes it", async () => {
  const create = vi.fn().mockResolvedValue(undefined);
  const sync = { isLoading: false, create };
  await render({ sync });
  expect(create).not.toHaveBeenCalled();
  await render({ sync, contentJson });
  expect(create).toHaveBeenCalledExactlyOnceWith(content);
});

test("switching documents uses the new creation callback after loading", async () => {
  const first = vi.fn().mockResolvedValue(undefined);
  const second = vi.fn().mockResolvedValue(undefined);
  await render({ sync: { isLoading: true, create: first }, contentJson });
  await render({ sync: { isLoading: false, create: first }, contentJson });
  await render({ sync: { isLoading: true, create: second }, contentJson });
  expect(second).not.toHaveBeenCalled();
  await render({ sync: { isLoading: false, create: second }, contentJson });
  expect(first).toHaveBeenCalledExactlyOnceWith(content);
  expect(second).toHaveBeenCalledExactlyOnceWith(content);
});

test("a new callback is observed even when loading and content stay unchanged", async () => {
  const first = vi.fn().mockResolvedValue(undefined);
  const second = vi.fn().mockResolvedValue(undefined);
  await render({ sync: { isLoading: true, create: first }, contentJson });
  await render({ sync: { isLoading: false, create: first }, contentJson });
  await render({ sync: { isLoading: false, create: second }, contentJson });
  expect(first).toHaveBeenCalledExactlyOnceWith(content);
  expect(second).toHaveBeenCalledExactlyOnceWith(content);
});

test("initialization failures reach the editor error handler", async () => {
  const error = new Error("Snapshot write failed");
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const create = vi.fn().mockRejectedValue(error);
  await render({ sync: { isLoading: true, create }, contentJson });
  await render({ sync: { isLoading: false, create }, contentJson });
  expect(log).toHaveBeenCalledExactlyOnceWith("Could not start document sync", error);
});

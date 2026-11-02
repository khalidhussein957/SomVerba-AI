// @vitest-environment jsdom
import React, { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Editor } from "@tiptap/react";
import { expect, test, vi } from "vitest";
import { request } from "@/lib/postgres/client";
import { DocumentDiscussions } from "./discussions";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("thread=thread-1") }));
vi.mock("@/lib/postgres/client", () => ({ request: vi.fn(), HttpError: class extends Error {} }));

test("assignment keeps actions disabled until refreshed thread revisions arrive, then resolve uses the new revision", async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  const key = ["postgres", "user-1", "comments", "doc-1"];
  const thread = { id: "thread-1", author: "Student", revision: 2, assignee_id: null, resolved_at: null, quote: "Selected text" };
  const listPage = { items: [thread], nextCursor: null };
  const messagePage = { thread, items: [], nextCursor: null };
  cache.setQueryData(key, { pages: [listPage], pageParams: [null] });
  cache.setQueryData([...key, "thread-1"], { pages: [messagePage], pageParams: [null] });
  cache.setQueryData(["postgres", "user-1", "people", "doc-1"], [{ id: "user-2", name: "Collaborator" }]);
  let finishList!: (value: unknown) => void;
  let finishMessages!: (value: unknown) => void;
  const listRefresh = new Promise(resolve => { finishList = resolve; });
  const messagesRefresh = new Promise(resolve => { finishMessages = resolve; });
  vi.mocked(request).mockImplementation(async (path, input) => {
    if (input) return { id: "thread-1" };
    return path.endsWith("/thread-1") ? messagesRefresh : listRefresh;
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  try {
    await act(async () => root.render(createElement(QueryClientProvider, { client: cache },
      createElement(DocumentDiscussions, { id: "doc-1", userId: "user-1", editor: {} as Editor, editable: true }))));
    const assigned = Array.from(container.querySelectorAll("label")).find(label => label.textContent?.startsWith("Assigned collaborator"))!.querySelector("select")!;
    const resolve = Array.from(container.querySelectorAll("button")).find(button => button.textContent === "Resolve comment")!;
    await act(async () => {
      assigned.value = "user-2";
      assigned.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flush();
    expect(request).toHaveBeenCalledWith("documents/doc-1/comments", expect.objectContaining({ kind: "assign", expectedRevision: 2 }));
    expect(assigned.disabled).toBe(true);
    expect(resolve.disabled).toBe(true);
    const updated = { ...thread, revision: 3, assignee_id: "user-2" };
    await act(async () => finishList({ ...listPage, items: [updated] }));
    await flush();
    // The list is fresh, but selected-thread data still contains revision 2.
    expect(resolve.disabled).toBe(true);
    await act(async () => finishMessages({ ...messagePage, thread: updated }));
    await flush();
    expect(assigned.disabled).toBe(false);
    expect(resolve.disabled).toBe(false);
    await act(async () => resolve.click());
    expect(request).toHaveBeenCalledWith("documents/doc-1/comments", expect.objectContaining({ kind: "resolve", expectedRevision: 3, resolved: true }));
  } finally {
    await act(async () => root.unmount());
    cache.clear();
    container.remove();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  }
});

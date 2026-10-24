// @vitest-environment jsdom

import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { Extension, type AnyExtension, type JSONContent } from "@tiptap/core";
import type { Id } from "@convex/_generated/dataModel";
import { DocumentEditor } from "./document-editor";

const boundary = vi.hoisted(() => ({
  expectedDocId: "document-1",
  doc: undefined as { role: string; contentJson: string; title: string } | null | undefined,
  sync: { isLoading: true, extension: null, initialContent: null } as {
    isLoading: boolean; extension: AnyExtension | null; initialContent: JSONContent | null;
    create?: (content: unknown) => Promise<void>;
  },
  mutation: vi.fn().mockResolvedValue(undefined),
  client: { query: vi.fn() },
  router: { push: vi.fn() },
}));

// Keep DocumentEditor and its initialization hook real. Control network state
// and omit unrelated panels and Tiptap's DOM engine at the component boundary.
vi.mock("convex/react", () => ({
  useQuery: (reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (getFunctionName(reference) !== "documents:get") return undefined;
    expect(args).toEqual({ id: boundary.expectedDocId });
    return boundary.doc;
  },
  useMutation: () => boundary.mutation,
  useAction: () => boundary.mutation,
  useConvex: () => boundary.client,
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => boundary.router }));
vi.mock("@convex-dev/prosemirror-sync/tiptap", () => ({
  useTiptapSync: (
    api: { getSnapshot: Parameters<typeof getFunctionName>[0] },
    docId: string,
  ) => {
    expect(getFunctionName(api.getSnapshot)).toBe("collab:getSnapshot");
    expect(docId).toBe(boundary.expectedDocId);
    return boundary.sync;
  },
}));
vi.mock("@convex-dev/presence/react", () => ({ default: () => [] }));
vi.mock("@tiptap/react", () => ({ useEditor: () => null, useEditorState: () => null, EditorContent: () => null }));
vi.mock("@/lib/use-streaming-rewrite", () => ({ useStreamingRewrite: () => ({ status: { kind: "idle" }, partial: "" }) }));
vi.mock("@/lib/import-docx", () => ({ convertDocx: vi.fn() }));
vi.mock("./compact-toolbar", () => ({ CompactToolbar: () => null }));
vi.mock("./margin-notes", () => ({ MarginNotes: () => null }));
vi.mock("./editor-ribbon", () => ({ EditorRibbon: () => null }));
vi.mock("./find-replace-dialog", () => ({ FindReplaceDialog: () => null }));
vi.mock("./inline-editor-popover", () => ({ InlineEditorPopover: () => null }));
vi.mock("./editor-right-panel", () => ({ EditorRightPanel: () => null }));
vi.mock("./mention-picker", () => ({ MentionPicker: () => null }));

const content = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Actual document seed" }] }] };
const savedDoc = { role: "editor", title: "Defence book", contentJson: JSON.stringify(content) };
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  boundary.expectedDocId = "document-1";
  boundary.doc = undefined;
  boundary.sync = { isLoading: true, extension: null, initialContent: null };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function render(docId = "document-1") {
  boundary.expectedDocId = docId;
  await act(async () => {
    root.render(createElement(StrictMode, null, createElement(DocumentEditor, { docId: docId as Id<"documents"> })));
  });
}

test.each(["editor", "admin"])("DocumentEditor seeds saved content for %s only after snapshot loading finishes", async (role) => {
  const create = vi.fn().mockResolvedValue(undefined);
  boundary.doc = { ...savedDoc, role };
  boundary.sync = { ...boundary.sync, create };
  await render();
  expect(create).not.toHaveBeenCalled();
  boundary.sync = { ...boundary.sync, isLoading: false };
  await render();
  expect(create).toHaveBeenCalledExactlyOnceWith(content);
  await render();
  expect(create).toHaveBeenCalledTimes(1);
});

test("DocumentEditor waits for a document and edit permission before seeding", async () => {
  const create = vi.fn().mockResolvedValue(undefined);
  boundary.sync = { ...boundary.sync, isLoading: false, create };
  await render();
  boundary.doc = null;
  await render();
  boundary.doc = { ...savedDoc, role: "viewer" };
  await render();
  expect(create).not.toHaveBeenCalled();
  boundary.doc = savedDoc;
  await render();
  expect(create).toHaveBeenCalledExactlyOnceWith(content);
});

test("DocumentEditor does not seed when loading resolves to an existing snapshot", async () => {
  const create = vi.fn().mockResolvedValue(undefined);
  boundary.doc = savedDoc;
  boundary.sync = { ...boundary.sync, create };
  await render();
  boundary.sync = { isLoading: false, extension: Extension.create({ name: "testSnapshot" }), initialContent: content };
  await render();
  expect(create).not.toHaveBeenCalled();
});

test("switching documents seeds each document with its own content and creation callback", async () => {
  const firstCreate = vi.fn().mockResolvedValue(undefined);
  const secondCreate = vi.fn().mockResolvedValue(undefined);
  const secondContent = {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "Second student's research" }] }],
  };
  boundary.doc = savedDoc;
  boundary.sync = { ...boundary.sync, create: firstCreate };
  await render("document-1");
  boundary.sync = { ...boundary.sync, isLoading: false };
  await render("document-1");
  expect(firstCreate).toHaveBeenCalledExactlyOnceWith(content);

  // Reuse the same React root and component instance, as route navigation does.
  boundary.doc = undefined;
  boundary.sync = { isLoading: true, extension: null, initialContent: null, create: secondCreate };
  await render("document-2");
  boundary.doc = { ...savedDoc, title: "Second defence book", contentJson: JSON.stringify(secondContent) };
  await render("document-2");
  expect(secondCreate).not.toHaveBeenCalled();
  expect(firstCreate).toHaveBeenCalledTimes(1);

  boundary.sync = { ...boundary.sync, isLoading: false };
  await render("document-2");
  expect(secondCreate).toHaveBeenCalledExactlyOnceWith(secondContent);
  expect(firstCreate).toHaveBeenCalledExactlyOnceWith(content);

  boundary.sync = { isLoading: false, extension: Extension.create({ name: "testSnapshot" }), initialContent: secondContent };
  await render("document-2");
  boundary.doc = savedDoc;
  boundary.sync = { ...boundary.sync, initialContent: content };
  await render("document-1");
  expect(firstCreate).toHaveBeenCalledTimes(1);
  expect(secondCreate).toHaveBeenCalledTimes(1);
});

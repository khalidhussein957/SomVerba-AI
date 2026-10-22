// @vitest-environment node
/// <reference types="vite/client" />
import { Editor, Node } from "@tiptap/core";
import { syncExtension } from "@convex-dev/prosemirror-sync/tiptap";
import prosemirrorSync from "../../../node_modules/@convex-dev/prosemirror-sync/src/test";
import { Step, Transform } from "@tiptap/pm/transform";
import { collab, sendableSteps } from "prosemirror-collab";
import type { ConvexReactClient } from "convex/react";
import { convexTest } from "convex-test";
import { expect, test, vi } from "vitest";
import { api } from "../../../convex/_generated/api";
import schema from "../../../convex/schema";
import { restoreEditorContent } from "./restore-editor-content";

const modules = import.meta.glob("../../../convex/**/*.ts");
const extensions = [
  Node.create({ name: "doc", topNode: true, content: "paragraph+" }),
  Node.create({ name: "paragraph", content: "text*", group: "block" }),
  Node.create({ name: "text", group: "inline" }),
];
const content = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

test("restore reaches collaborative storage without another edit and can be reopened", async () => {
  const t = convexTest(schema, modules);
  prosemirrorSync.register(t);
  const original = content("Newer draft");
  const restored = content("Saved version");
  const { userId, documentId, versionId } = await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { email: "restore@example.com" });
    const documentId = await ctx.db.insert("documents", {
      userId, title: "Draft", contentJson: JSON.stringify(original), updatedAt: 1,
    });
    const versionId = await ctx.db.insert("versions", {
      documentId, userId, title: "Saved", contentJson: JSON.stringify(restored), source: "manual",
    });
    return { userId, documentId, versionId };
  });
  const asUser = t.withIdentity({ subject: userId, issuer: "test" });
  await asUser.mutation(api.collab.submitSnapshot, { id: documentId, version: 1, content: JSON.stringify(original) });
  const client = {
    mutation: asUser.mutation,
    query: asUser.query,
    watchQuery: () => ({ localQueryResult: () => 1, onUpdate: () => () => {} }),
  } as unknown as ConvexReactClient;
  const editor = new Editor({
    element: null,
    content: original,
    extensions: [...extensions, syncExtension(client, documentId, api.collab, {
      initialContent: original, initialVersion: 1,
    }, { warnOnUnsyncedClose: false })],
  });
  // Headless editors don't mount a view, so install the plugin and start its lifecycle.
  const mounted = vi.spyOn(editor, "isDestroyed", "get").mockReturnValue(false);
  editor.registerPlugin(collab({ version: 1, clientID: "restore-test" }));
  editor.emit("create", { editor });
  try {
    await asUser.mutation(api.versions.restore, { versionId });
    await restoreEditorContent(editor, restored);
    expect(sendableSteps(editor.state)).toBeNull();
    const snapshot = await asUser.query(api.collab.getSnapshot, { id: documentId });
    if (snapshot.content === null) throw new Error("Missing snapshot");
    const reopened = new Transform(editor.schema.nodeFromJSON(JSON.parse(snapshot.content)));
    const delta = await asUser.query(api.collab.getSteps, { id: documentId, version: snapshot.version });
    for (const step of delta.steps) reopened.step(Step.fromJSON(editor.schema, JSON.parse(step)));
    expect(reopened.doc.toJSON()).toEqual(restored);
  } finally {
    mounted.mockRestore();
    editor.destroy();
  }
});

test("restore does not report success when sync never confirms the replacement", async () => {
  vi.useFakeTimers();
  const editor = new Editor({ element: null, extensions, content: content("Before") });
  editor.registerPlugin(collab({ version: 1 }));
  try {
    const result = restoreEditorContent(editor, content("Restored"));
    const rejection = expect(result).rejects.toThrow(/still syncing/);
    await vi.advanceTimersByTimeAsync(15_000);
    await rejection;
  } finally {
    editor.destroy();
    vi.useRealTimers();
  }
});

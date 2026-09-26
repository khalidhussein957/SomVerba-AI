import { ProsemirrorSync } from "@convex-dev/prosemirror-sync";
import { components } from "./_generated/api";
import type { DataModel, Id } from "./_generated/dataModel";
import { loadDocumentWithRole } from "./documents";
import { maybeAutoSnapshot } from "./versions";

/**
 * Real-time co-editing: every open editor of a document syncs its
 * edits as ProseMirror steps through the prosemirror-sync component
 * (sync id = the document's id), so concurrent edits merge instead of
 * overwriting each other. Viewers may read, editors may write.
 *
 * `documents.contentJson` stays the copy everything else reads (AI
 * context, export, versions, claims): each debounced snapshot writes
 * it back, with the usual throttled autosave version.
 */
const prosemirrorSync = new ProsemirrorSync<Id<"documents">>(
  components.prosemirrorSync,
);

export const {
  getSnapshot,
  submitSnapshot,
  latestVersion,
  getSteps,
  submitSteps,
} = prosemirrorSync.syncApi<DataModel>({
  checkRead: async (ctx, id) => {
    await loadDocumentWithRole(ctx, id, "viewer");
  },
  checkWrite: async (ctx, id) => {
    await loadDocumentWithRole(ctx, id, "editor");
  },
  onSnapshot: async (ctx, id, snapshot) => {
    const doc = await loadDocumentWithRole(ctx, id, "editor");
    try {
      await maybeAutoSnapshot(ctx, doc, snapshot);
    } catch (err) {
      console.error("Autosnapshot failed (edit will still save):", err);
    }
    await ctx.db.patch(id, { contentJson: snapshot, updatedAt: Date.now() });
  },
});

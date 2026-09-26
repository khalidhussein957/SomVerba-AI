import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import {
  requireWorkspaceRoleFor,
  resolveEffectiveWorkspaceRole,
  type Role,
} from "./workspaces";

/**
 * Version history for a document. Every user-owned document has an
 * ordered list of point-in-time snapshots. Snapshots are created:
 *
 *   1. Automatically from `documents.updateContent` (throttled to at
 *      most one per AUTO_SNAPSHOT_INTERVAL_MS), so an active session
 *      accrues a checkpoint every few minutes without exploding the
 *      table with per-keystroke rows.
 *   2. Manually via `versions.createSnapshot` — the "Save version"
 *      button in the editor.
 *   3. Implicitly at restore time (`versions.restore`) so restoring is
 *      itself undoable: we capture the current state as a
 *      "restore-checkpoint" before overwriting.
 *
 * We cap at MAX_VERSIONS_PER_DOC rows per document, pruning the oldest
 * `auto` entries first so manual save-points and restore checkpoints
 * survive garbage collection.
 */

export const AUTO_SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
export const MAX_VERSIONS_PER_DOC = 50;

// Duplicate of the empty-doc shape from documents.ts. Kept in sync
// here (rather than importing) to avoid a documents ↔ versions cycle.
// A change in one MUST be mirrored in the other.
const EMPTY_DOC_JSON = JSON.stringify({
  type: "doc",
  content: [{ type: "paragraph" }],
});

/**
 * Authorize the caller against the document's workspace. Legacy docs
 * without a workspaceId fall back to the pre-Phase-3 direct-owner
 * check so migration is invisible until the owner triggers backfill.
 */
async function requireDocumentRole(
  ctx: QueryCtx | MutationCtx,
  documentId: Id<"documents">,
  minimum: Role,
): Promise<Doc<"documents">> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new ConvexError("Not authenticated");
  const doc = await ctx.db.get(documentId);
  if (doc === null) throw new ConvexError("Document not found");
  if (doc.workspaceId === undefined) {
    if (doc.userId !== userId) throw new ConvexError("Not authorized");
    return doc;
  }
  await requireWorkspaceRoleFor(ctx, doc.workspaceId, userId, minimum);
  return doc;
}

const versionShape = v.object({
  _id: v.id("versions"),
  _creationTime: v.number(),
  documentId: v.id("documents"),
  title: v.string(),
  source: v.union(
    v.literal("auto"),
    v.literal("manual"),
    v.literal("restore-checkpoint"),
  ),
  label: v.optional(v.string()),
});

/**
 * Newest-first list of snapshots for a document. Returns metadata only
 * — contentJson is fetched lazily via `versions.get` when the user
 * previews or restores. Keeping the list light means the History tab
 * loads instantly even for docs with 50 versions.
 */
export const list = query({
  args: { documentId: v.id("documents") },
  returns: v.array(versionShape),
  handler: async (ctx, { documentId }) => {
    // Viewer is enough to see the history — you can read the doc, you
    // can see its past versions. Only editors+ can restore/snapshot.
    await requireDocumentRole(ctx, documentId, "viewer");
    const rows = await ctx.db
      .query("versions")
      .withIndex("by_document", (q) =>
        q.eq("documentId", documentId),
      )
      .order("desc")
      .take(MAX_VERSIONS_PER_DOC);
    return rows.map((r) => ({
      _id: r._id,
      _creationTime: r._creationTime,
      documentId: r.documentId,
      title: r.title,
      source: r.source,
      label: r.label,
    }));
  },
});

/**
 * Full contents of a single version, for preview or restore.
 */
export const get = query({
  args: { versionId: v.id("versions") },
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("versions"),
      _creationTime: v.number(),
      documentId: v.id("documents"),
      title: v.string(),
      contentJson: v.string(),
      source: v.union(
        v.literal("auto"),
        v.literal("manual"),
        v.literal("restore-checkpoint"),
      ),
      label: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, { versionId }) => {
    // Same gating as list(): viewers may preview a version, only
    // editors+ may restore. Returning null keeps the client's preview
    // flow simple — it doesn't have to distinguish "no access" from
    // "gone".
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const version = await ctx.db.get(versionId);
    if (version === null) return null;
    const doc = await ctx.db.get(version.documentId);
    if (doc === null) return null;
    if (doc.workspaceId === undefined) {
      if (doc.userId !== userId) return null;
    } else {
      const effective = await resolveEffectiveWorkspaceRole(
        ctx,
        doc.workspaceId,
        userId,
      );
      if (effective === null) return null;
    }
    return {
      _id: version._id,
      _creationTime: version._creationTime,
      documentId: version.documentId,
      title: version.title,
      contentJson: version.contentJson,
      source: version.source,
      label: version.label,
    };
  },
});

/**
 * Explicit "Save version" — always creates a snapshot regardless of
 * how recent the last one is. Meant for the user to bookmark a
 * moment they want to be able to come back to.
 */
export const createSnapshot = mutation({
  args: {
    documentId: v.id("documents"),
    label: v.optional(v.string()),
  },
  returns: v.id("versions"),
  handler: async (ctx, { documentId, label }) => {
    const doc = await requireDocumentRole(ctx, documentId, "editor");
    const id = await snapshotDocument(ctx, doc, "manual", label);
    await pruneOldVersions(ctx, documentId);
    return id;
  },
});

/**
 * Restore a version's content into its document. Captures the current
 * state first as a "restore-checkpoint" so the restore is itself
 * undoable via the History tab.
 */
export const restore = mutation({
  args: { versionId: v.id("versions") },
  returns: v.null(),
  handler: async (ctx, { versionId }) => {
    const version = await ctx.db.get(versionId);
    if (version === null) throw new ConvexError("Version not found");
    const doc = await requireDocumentRole(ctx, version.documentId, "editor");
    // Checkpoint the current state before overwriting.
    await snapshotDocument(
      ctx,
      doc,
      "restore-checkpoint",
      `Before restoring "${version.title}"`,
    );
    await ctx.db.patch(doc._id, {
      title: version.title,
      contentJson: version.contentJson,
      updatedAt: Date.now(),
    });
    await pruneOldVersions(ctx, version.documentId);
    return null;
  },
});

// ─── Internal helpers ────────────────────────────────────────────────

/**
 * Create a new version row. Called from `createSnapshot`, `restore`,
 * and from `documents.updateContent` (the throttled autosnapshot).
 * Exported so `documents.ts` can call it inside the same mutation
 * that persists the edit — keeping the whole thing transactional.
 */
export async function snapshotDocument(
  ctx: MutationCtx,
  doc: Doc<"documents">,
  source: "auto" | "manual" | "restore-checkpoint",
  label: string | undefined,
): Promise<Id<"versions">> {
  return await ctx.db.insert("versions", {
    documentId: doc._id,
    userId: doc.userId,
    title: doc.title,
    contentJson: doc.contentJson,
    source,
    ...(label ? { label } : {}),
  });
}

/**
 * Called from `documents.updateContent`. Only inserts a new snapshot
 * when the last one is older than AUTO_SNAPSHOT_INTERVAL_MS *and* the
 * content has actually changed. Prevents a keystroke storm from
 * creating hundreds of near-identical snapshots.
 */
export async function maybeAutoSnapshot(
  ctx: MutationCtx,
  doc: Doc<"documents">,
  nextContentJson: string,
): Promise<void> {
  // No-op if the content didn't actually change.
  if (nextContentJson === doc.contentJson) return;
  // Don't checkpoint an empty starter doc. Otherwise "Version 1"
  // permanently restores users to a blank page, which is never what
  // they meant when they clicked Restore.
  if (doc.contentJson === EMPTY_DOC_JSON) return;
  const latest = await ctx.db
    .query("versions")
    .withIndex("by_document", (q) => q.eq("documentId", doc._id))
    .order("desc")
    .first();
  const now = Date.now();
  if (latest !== null && now - latest._creationTime < AUTO_SNAPSHOT_INTERVAL_MS) {
    return;
  }
  // Auto-label with a short snippet from the doc's first text node so
  // the History list is scannable at a glance instead of a wall of
  // identical "Autosave" rows.
  const snippet = extractSnippet(doc.contentJson);
  await snapshotDocument(ctx, doc, "auto", snippet);
  await pruneOldVersions(ctx, doc._id);
}

/**
 * Pull a short human-readable snippet from a ProseMirror JSON doc so
 * auto snapshots can be labelled with something distinctive. Walks the
 * tree looking for the first non-empty text run, trims to ~40 chars.
 * Returns undefined if the doc has no text yet.
 */
function extractSnippet(contentJson: string): string | undefined {
  try {
    const parsed = JSON.parse(contentJson) as unknown;
    const text = firstText(parsed).trim();
    if (text.length === 0) return undefined;
    const clipped = text.length > 40 ? `${text.slice(0, 40)}…` : text;
    return clipped;
  } catch {
    return undefined;
  }
}

function firstText(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  const n = node as { type?: string; text?: string; content?: unknown[] };
  if (n.type === "text" && typeof n.text === "string") return n.text;
  if (!Array.isArray(n.content)) return "";
  for (const child of n.content) {
    const t = firstText(child);
    if (t.length > 0) return t;
  }
  return "";
}

/**
 * Keep at most MAX_VERSIONS_PER_DOC rows per document. When we
 * overflow, delete oldest `auto` snapshots first so manual saves and
 * restore checkpoints survive.
 *
 * Runs after every insert, so the overflow is normally one row. The
 * read is bounded to the newest MAX + PRUNE_SLACK rows; an older
 * backlog beyond that window is trimmed PRUNE_SLACK rows per call.
 */
const PRUNE_SLACK = 10;

async function pruneOldVersions(
  ctx: MutationCtx,
  documentId: Id<"documents">,
): Promise<void> {
  const rows = await ctx.db
    .query("versions")
    .withIndex("by_document", (q) => q.eq("documentId", documentId))
    .order("desc")
    .take(MAX_VERSIONS_PER_DOC + PRUNE_SLACK);
  if (rows.length <= MAX_VERSIONS_PER_DOC) return;
  const excess = rows.length - MAX_VERSIONS_PER_DOC;
  // Sort by (source-priority, creationTime asc) so autos die first.
  const priority: Record<string, number> = {
    auto: 0,
    "restore-checkpoint": 1,
    manual: 2,
  };
  const sorted = [...rows].sort((a, b) => {
    const pa = priority[a.source] ?? 0;
    const pb = priority[b.source] ?? 0;
    if (pa !== pb) return pa - pb;
    return a._creationTime - b._creationTime;
  });
  for (const row of sorted.slice(0, excess)) {
    await ctx.db.delete(row._id);
  }
}

const DELETE_BATCH = 100;

/**
 * Delete every version for a document. Called from `documents.remove`
 * and the project delete cascade. Deletes one bounded batch inline and
 * schedules `deleteVersionsBatch` to continue if more remain.
 */
export async function deleteAllVersions(
  ctx: MutationCtx,
  documentId: Id<"documents">,
): Promise<void> {
  const rows = await ctx.db
    .query("versions")
    .withIndex("by_document", (q) => q.eq("documentId", documentId))
    .take(DELETE_BATCH);
  for (const row of rows) {
    await ctx.db.delete(row._id);
  }
  if (rows.length === DELETE_BATCH) {
    await ctx.scheduler.runAfter(0, internal.versions.deleteVersionsBatch, {
      documentId,
    });
  }
}

export const deleteVersionsBatch = internalMutation({
  args: { documentId: v.id("documents") },
  returns: v.null(),
  handler: async (ctx, { documentId }) => {
    await deleteAllVersions(ctx, documentId);
    return null;
  },
});

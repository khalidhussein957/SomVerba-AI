import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { buildContextPreamble } from "./ai/context";
import { mutation, query } from "./_generated/server";

/**
 * Per-user AI personalisation. Everything is optional so the profile
 * is a soft overlay: unset fields fall back to the AI's default
 * behaviour. When any field is set the rewrite/chat context preamble
 * mentions it so the model can adjust its output accordingly.
 */

const CUSTOM_INSTRUCTIONS_MAX = 2000;

const academicLevel = v.union(
  v.literal("high-school"),
  v.literal("undergrad"),
  v.literal("masters"),
  v.literal("phd"),
  v.literal("professional"),
);
const tone = v.union(
  v.literal("professional"),
  v.literal("casual"),
  v.literal("academic"),
  v.literal("friendly"),
  v.literal("confident"),
  v.literal("concise"),
);
const documentType = v.union(
  v.literal("essay"),
  v.literal("memo"),
  v.literal("report"),
  v.literal("thesis"),
  v.literal("blog"),
  v.literal("email"),
  v.literal("other"),
);

const profileShape = v.object({
  _id: v.id("writingProfiles"),
  _creationTime: v.number(),
  role: v.optional(v.string()),
  academicLevel: v.optional(academicLevel),
  defaultTone: v.optional(tone),
  documentType: v.optional(documentType),
  customInstructions: v.optional(v.string()),
  updatedAt: v.number(),
});

export const getMine = query({
  args: {},
  returns: v.union(v.null(), profileShape),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const row = await ctx.db
      .query("writingProfiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (row === null) return null;
    return {
      _id: row._id,
      _creationTime: row._creationTime,
      role: row.role,
      academicLevel: row.academicLevel,
      defaultTone: row.defaultTone,
      documentType: row.documentType,
      customInstructions: row.customInstructions,
      updatedAt: row.updatedAt,
    };
  },
});

/**
 * Update the caller's profile with PATCH semantics: fields the caller
 * doesn't include in `args` are left alone. Fields passed as empty
 * strings (or the sentinel `null`) are cleared. Any field passed with
 * a non-empty value replaces the current one.
 *
 * This shape means:
 *   - The settings UI can send every field every time (idempotent).
 *   - A partial client (extension, script) can update one field
 *     without wiping the others.
 *   - Clearing a field is explicit: send `""` or `null`.
 */
export const upsertMine = mutation({
  args: {
    role: v.optional(v.union(v.string(), v.null())),
    academicLevel: v.optional(v.union(academicLevel, v.null())),
    defaultTone: v.optional(v.union(tone, v.null())),
    documentType: v.optional(v.union(documentType, v.null())),
    customInstructions: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.id("writingProfiles"),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    if (
      typeof args.customInstructions === "string" &&
      args.customInstructions.length > CUSTOM_INSTRUCTIONS_MAX
    ) {
      throw new ConvexError(
        `Custom instructions too long (${CUSTOM_INSTRUCTIONS_MAX} chars max)`,
      );
    }

    // Resolve string-or-null into "keep unchanged" | "clear" | "set".
    // Fields absent from `args` → keep. Fields with null/"" → clear.
    // Fields with a trimmed non-empty value → set.
    const patch: Record<string, string | undefined | null> = {};
    const applyString = (key: string, raw: string | null | undefined) => {
      if (raw === undefined) return; // keep existing
      if (raw === null) {
        patch[key] = undefined;
        return;
      }
      const trimmed = raw.trim();
      patch[key] = trimmed.length === 0 ? undefined : trimmed;
    };
    const applyEnum = <T extends string>(
      key: string,
      raw: T | null | undefined,
    ) => {
      if (raw === undefined) return;
      patch[key] = raw === null ? undefined : raw;
    };
    applyString("role", args.role);
    applyEnum("academicLevel", args.academicLevel ?? undefined);
    if (args.academicLevel === null) patch.academicLevel = undefined;
    applyEnum("defaultTone", args.defaultTone ?? undefined);
    if (args.defaultTone === null) patch.defaultTone = undefined;
    applyEnum("documentType", args.documentType ?? undefined);
    if (args.documentType === null) patch.documentType = undefined;
    applyString("customInstructions", args.customInstructions);

    const existing = await ctx.db
      .query("writingProfiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    const now = Date.now();
    if (existing !== null) {
      await ctx.db.patch(existing._id, { ...patch, updatedAt: now });
      return existing._id;
    }
    return await ctx.db.insert("writingProfiles", {
      userId,
      ...patch,
      updatedAt: now,
    });
  },
});

/**
 * Preview what the AI would see for the caller. Runs the same
 * `buildContextPreamble` the rewrite/chat/grammar path uses, so users
 * debugging their profile + workspace prompts get an exact answer to
 * "is this actually being applied?".
 *
 * Callers pass optional `workspaceId` / `documentId` anchors to
 * simulate a specific request; defaults to a bare user-level preamble.
 */
export const previewMyPreamble = query({
  args: {
    workspaceId: v.optional(v.id("workspaces")),
    documentId: v.optional(v.id("documents")),
    includeResearch: v.optional(v.boolean()),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return "";
    return await buildContextPreamble(ctx, userId, {
      workspaceId: args.workspaceId,
      documentId: args.documentId,
      includeResearch: args.includeResearch ?? false,
    });
  },
});

import { defineSchema, defineTable } from "convex/server";
import { authTables } from "@convex-dev/auth/server";
import { v } from "convex/values";

export default defineSchema({
  ...authTables,

  extensionTokens: defineTable({
    userId: v.id("users"),
    tokenHash: v.string(),
    expiresAt: v.number(),
  })
    .index("by_hash", ["tokenHash"])
    .index("by_user", ["userId"]),

  // Every AI action logs one row here so we can rebuild usage / cost /
  // latency dashboards later without instrumenting each call site.
  aiRequests: defineTable({
    userId: v.id("users"),
    feature: v.string(),
    model: v.string(),
    tier: v.optional(v.union(v.literal("small"), v.literal("large"))),
    inputTokens: v.number(),
    outputTokens: v.number(),
    latencyMs: v.number(),
    status: v.union(v.literal("success"), v.literal("error")),
    errorMessage: v.optional(v.string()),
  }).index("by_user", ["userId"]),

  // Admin-editable plan configuration. Nothing about pricing/quotas/models
  // is hard-coded in application source — seed defaults land in this
  // table on first run and admins edit rows via /admin.
  plans: defineTable({
    key: v.string(), // "free" | "pro" | "academic"
    displayName: v.string(),
    monthlyQuotaSmall: v.number(), // fast/cheap actions per month
    monthlyQuotaLarge: v.number(), // premium actions per month (0 = disabled)
    maxInputChars: v.number(), // largest single request allowed
    smallThresholdChars: v.number(), // <= this length → small tier
    smallModel: v.string(), // e.g. "gemini-2.5-flash"
    largeModel: v.string(), // e.g. "gemini-2.5-pro"
    allowedIntents: v.array(v.string()),
  }).index("by_key", ["key"]),

  // Which plan a user is on. Absence of a row = "free".
  userSubscriptions: defineTable({
    userId: v.id("users"),
    planKey: v.string(),
    since: v.number(),
  }).index("by_user", ["userId"]),

  // Monthly usage counters per user, per tier. O(1) lookup by (user, month).
  usage: defineTable({
    userId: v.id("users"),
    monthYear: v.string(), // "2026-07"
    smallCount: v.number(),
    largeCount: v.number(),
  }).index("by_user_and_month", ["userId", "monthYear"]),

  // Documents live inside a workspace. Ownership + read/write access is
  // resolved through workspaceMembers with roles (viewer / editor /
  // admin). `userId` is retained as the creator for audit + display
  // (e.g. "created by Alice"), but authorization goes through the
  // workspace, not this field.
  //
  // `workspaceId` is optional to allow a zero-downtime backfill: rows
  // created before Phase 3 land with the field unset and get filled in
  // by ensurePersonalWorkspaceAndBackfill on the owner's next request.
  // Once the backfill is confirmed done in prod, this can be tightened
  // to required.
  documents: defineTable({
    userId: v.id("users"),
    workspaceId: v.optional(v.id("workspaces")),
    title: v.string(),
    contentJson: v.string(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_and_updated", ["userId", "updatedAt"])
    .index("by_workspace_and_updated", ["workspaceId", "updatedAt"]),

  // A shared surface for one-or-more users. Every user has at least one
  // "personal" workspace (auto-created on first document interaction);
  // additional workspaces are created explicitly for team use.
  workspaces: defineTable({
    name: v.string(),
    ownerUserId: v.id("users"),
    personal: v.boolean(),
  }).index("by_owner", ["ownerUserId"]),

  // Role each user has inside a workspace.
  //   viewer  → read documents + versions
  //   editor  → read + create/update documents + versions
  //   admin   → editor + manage members and delete the workspace
  // The unique (workspaceId, userId) shape is enforced by the code path,
  // not the schema — Convex has no built-in unique constraint. The
  // by_workspace_and_user index makes the check O(log n).
  workspaceMembers: defineTable({
    workspaceId: v.id("workspaces"),
    userId: v.id("users"),
    role: v.union(
      v.literal("viewer"),
      v.literal("editor"),
      v.literal("admin"),
    ),
    invitedBy: v.optional(v.id("users")),
  })
    .index("by_workspace", ["workspaceId"])
    .index("by_user", ["userId"])
    .index("by_workspace_and_user", ["workspaceId", "userId"]),

  // Point-in-time snapshots of a document. Autosnapshot fires from
  // `documents.updateContent` (throttled to at most one per N minutes),
  // and users can create manual snapshots or restore from any past one.
  // `source` records how the snapshot was born so the History UI can
  // label rows and users can spot restore checkpoints.
  versions: defineTable({
    documentId: v.id("documents"),
    userId: v.id("users"),
    title: v.string(),
    contentJson: v.string(),
    source: v.union(
      v.literal("auto"),
      v.literal("manual"),
      v.literal("restore-checkpoint"),
    ),
    label: v.optional(v.string()),
  })
    .index("by_document_and_time", ["documentId", "_creationTime"])
    .index("by_document", ["documentId"]),
});

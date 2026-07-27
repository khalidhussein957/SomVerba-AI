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

  // Documents owned by a user. contentJson is a Tiptap ProseMirror doc
  // serialized to string — small enough to inline until we outgrow the
  // 1 MB row limit, then we'll split content into blocks.
  documents: defineTable({
    userId: v.id("users"),
    title: v.string(),
    contentJson: v.string(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_and_updated", ["userId", "updatedAt"]),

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

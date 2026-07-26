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
    feature: v.string(), // "improve" | "rewrite" | "fix" | "shorten" | ...
    model: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    latencyMs: v.number(),
    status: v.union(v.literal("success"), v.literal("error")),
    errorMessage: v.optional(v.string()),
  }).index("by_user", ["userId"]),
});

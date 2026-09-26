import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { mutation } from "../_generated/server";

/**
 * Record what the user did with a delivered AI suggestion: kept it
 * (accepted / rejected) and/or rated it (👍 / 👎). Written onto the
 * request's success row in aiRequests, keyed by the requestId the
 * stream returns in its `done` frame. Admin analytics aggregate these
 * per model + prompt (admin.aiFeedbackSummary).
 */
export const record = mutation({
  args: {
    requestId: v.string(),
    outcome: v.optional(v.union(v.literal("accepted"), v.literal("rejected"))),
    rating: v.optional(v.union(v.literal("up"), v.literal("down"))),
  },
  returns: v.null(),
  handler: async (ctx, { requestId, outcome, rating }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const rows = await ctx.db
      .query("aiRequests")
      .withIndex("by_request", (q) => q.eq("requestId", requestId))
      .take(20); // one request = its fallback attempts + one success row
    const row = rows.find((r) => r.status === "success");
    // Only the requester can rate their own request.
    if (row === undefined || row.userId !== userId) {
      throw new ConvexError("Request not found");
    }
    await ctx.db.patch(row._id, {
      ...(outcome !== undefined && { outcome }),
      ...(rating !== undefined && { rating }),
    });
    return null;
  },
});

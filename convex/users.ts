import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { query } from "./_generated/server";

export const currentUser = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const user = await ctx.db.get(userId);
    if (user === null) return null;
    return {
      _id: user._id,
      name: user.name ?? null,
      email: user.email ?? null,
      image: user.image ?? null,
      phone: user.phone ?? null,
    };
  },
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("users"),
      name: v.union(v.string(), v.null()),
      email: v.union(v.string(), v.null()),
      image: v.union(v.string(), v.null()),
      phone: v.union(v.string(), v.null()),
    }),
  ),
});

/**
 * Public check for whether a phone number is available before signup.
 * Returns `false` if any user already has that phone stored.
 *
 * There is a small TOCTOU window between this check and the actual insert
 * during signup. For a new/small product that is acceptable; a stricter
 * guarantee would require a component-level uniqueness helper.
 */
export const isPhoneAvailable = query({
  args: { phone: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { phone }) => {
    const existing = await ctx.db
      .query("users")
      .withIndex("phone", (q) => q.eq("phone", phone))
      .unique();
    return existing === null;
  },
});

import GitHub from "@auth/core/providers/github";
import Google from "@auth/core/providers/google";
import { Password } from "@convex-dev/auth/providers/Password";
import { convexAuth } from "@convex-dev/auth/server";
import { ConvexError } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { ResendOTPEmailVerification } from "./otp/ResendOTPEmailVerification";
import { ResendOTPPasswordReset } from "./otp/ResendOTPPasswordReset";

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [
    Password({
      reset: ResendOTPPasswordReset,
      // E2E_TEST (set only on the local end-to-end test backend) skips
      // the emailed code so Playwright can sign up throwaway users.
      ...(process.env.E2E_TEST ? {} : { verify: ResendOTPEmailVerification }),
      profile(params) {
        const email = params.email as string;
        const name = params.name as string | undefined;
        const phone = params.phone as string | undefined;
        return {
          email,
          ...(name ? { name } : {}),
          ...(phone ? { phone } : {}),
        };
      },
    }),
    Google,
    GitHub,
  ],
  callbacks: {
    // Phone numbers must be unique across accounts. Enforced here (in
    // the same transaction that created the user, so throwing rolls
    // the sign-up back) instead of a pre-signup public lookup that
    // let anyone enumerate registered numbers.
    async afterUserCreatedOrUpdated(genericCtx, { userId, existingUserId }) {
      if (existingUserId !== null) return;
      const ctx = genericCtx as unknown as MutationCtx;
      const user = await ctx.db.get(userId as Id<"users">);
      const phone = user?.phone;
      if (!phone) return;
      const holders = await ctx.db
        .query("users")
        .withIndex("phone", (q) => q.eq("phone", phone))
        .take(2);
      if (holders.some((u) => u._id !== userId)) {
        throw new ConvexError("This phone number is already in use.");
      }
    },
  },
});

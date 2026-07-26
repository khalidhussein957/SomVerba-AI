import GitHub from "@auth/core/providers/github";
import Google from "@auth/core/providers/google";
import Resend from "@auth/core/providers/resend";
import { Password } from "@convex-dev/auth/providers/Password";
import { convexAuth } from "@convex-dev/auth/server";
import { ResendOTPEmailVerification } from "./otp/ResendOTPEmailVerification";
import { ResendOTPPasswordReset } from "./otp/ResendOTPPasswordReset";

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [
    Password({
      reset: ResendOTPPasswordReset,
      verify: ResendOTPEmailVerification,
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
    Resend,
  ],
});

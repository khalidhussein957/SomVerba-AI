import Resend from "@auth/core/providers/resend";

function generateOtp(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return (buf[0] % 1_000_000).toString().padStart(6, "0");
}

export const ResendOTPEmailVerification = Resend({
  id: "resend-otp-email-verification",
  apiKey: process.env.AUTH_RESEND_KEY,
  async generateVerificationToken() {
    return generateOtp();
  },
  async sendVerificationRequest({ identifier: email, provider, token }) {
    const apiKey = provider.apiKey as string | undefined;
    if (!apiKey) {
      throw new Error(
        "AUTH_RESEND_KEY is not set on the Convex deployment. " +
          "Run: npx convex env set AUTH_RESEND_KEY <resend-api-key>",
      );
    }
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        from: "SomVerba <no-reply@updates.impetik.com>",
        to: [email],
        subject: "Verify your SomVerba email",
        text:
          `Welcome to SomVerba!\n\n` +
          `Your email verification code is: ${token}\n\n` +
          `Enter it in the app to finish signing up. This code expires soon. ` +
          `If you didn't sign up, you can ignore this email.`,
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `Failed to send verification email: ${res.status} ${detail}`,
      );
    }
  },
});

import { betterAuth } from "better-auth";
import { emailOTP } from "better-auth/plugins";
import type { Pool } from "pg";
import { database } from "./db";
import { z } from 'zod';

type Delivery = { email: string; otp: string; type: string };
export function createPostgresAuth(db: Pool, config: {
  url: string; secret: string; sendOtp: (message: Delivery) => Promise<void>;
  google?: { clientId: string; clientSecret: string };
  github?: { clientId: string; clientSecret: string };
}) {
  if (config.secret.length < 32) throw new Error("NEON_AUTH_SECRET must contain at least 32 characters");
  return betterAuth({
    database: db, baseURL: config.url, basePath: "/api/postgres/auth", secret: config.secret,
    trustedOrigins: [new URL(config.url).origin],
    advanced: { cookiePrefix: "somverba-postgres" },
    user: { modelName: "sv_auth_user", additionalFields: {
      phone: { type: "string", required: false, unique: true, input: true,
        validator: {input:z.string().regex(/^\+[1-9][0-9]{5,14}$/).optional()} },
    } },
    session: { modelName: "sv_auth_session", cookieCache: { enabled: false } },
    account: { modelName: "sv_auth_account" },
    verification: { modelName: "sv_auth_verification" },
    rateLimit: { enabled: true, storage: "database", modelName: "sv_auth_rate_limit" },
    emailAndPassword: { enabled: true, minPasswordLength: 10, requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true },
    emailVerification: { autoSignInAfterVerification:true },
    socialProviders: { ...(config.google ? { google: config.google } : {}),
      ...(config.github ? { github: config.github } : {}) },
    plugins: [emailOTP({ sendVerificationOTP: config.sendOtp, sendVerificationOnSignUp: true,
      overrideDefaultEmailVerification: true, storeOTP: "hashed", allowedAttempts: 3 })],
  });
}

let auth: ReturnType<typeof createPostgresAuth> | undefined;
export function postgresAuth() {
  if (auth) return auth;
  const url = process.env.NEON_AUTH_URL;
  const secret = process.env.NEON_AUTH_SECRET;
  if (!url || !secret) throw new Error("Configure NEON_AUTH_URL and NEON_AUTH_SECRET");
  auth = createPostgresAuth(database(), { url, secret,
    google: process.env.NEON_GOOGLE_CLIENT_ID && process.env.NEON_GOOGLE_CLIENT_SECRET
      ? { clientId: process.env.NEON_GOOGLE_CLIENT_ID, clientSecret: process.env.NEON_GOOGLE_CLIENT_SECRET } : undefined,
    github: process.env.NEON_GITHUB_CLIENT_ID && process.env.NEON_GITHUB_CLIENT_SECRET
      ? { clientId: process.env.NEON_GITHUB_CLIENT_ID, clientSecret: process.env.NEON_GITHUB_CLIENT_SECRET } : undefined,
    async sendOtp({ email, otp, type }) {
      if (!process.env.AUTH_RESEND_KEY || !process.env.NEON_EMAIL_FROM) throw new Error("Configure production email delivery");
      const response = await fetch("https://api.resend.com/emails", { method: "POST",
        headers: { Authorization: `Bearer ${process.env.AUTH_RESEND_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: process.env.NEON_EMAIL_FROM, to: [email],
          subject: "Your SomVerba verification code", text: `Your ${type} code is ${otp}. It expires in five minutes.` }) });
      if (!response.ok) throw new Error("Verification email delivery failed");
    },
  });
  return auth;
}

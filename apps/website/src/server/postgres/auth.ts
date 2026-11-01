import {serverEnvironment} from '../../../../../shared/server-environment';
import { betterAuth } from "better-auth";
import { emailOTP } from "better-auth/plugins";
import type { Pool } from "pg";
import { database } from "./db";
import { z } from 'zod';
import {postgresRequestContext} from './request-context';

type Delivery = { email: string; otp: string; type: string };
export function createPostgresAuth(db: Pool, config: {
  url: string; secret: string; sendOtp: (message: Delivery) => Promise<void>;
  google?: { clientId: string; clientSecret: string };
  github?: { clientId: string; clientSecret: string };
  cloudflare?: boolean;
}) {
  if (config.secret.length < 32) throw new Error("NEON_AUTH_SECRET must contain at least 32 characters");
  return betterAuth({
    database: db, baseURL: config.url, basePath: "/api/postgres/auth", secret: config.secret,
    trustedOrigins: [new URL(config.url).origin],
    advanced: { cookiePrefix: "somverba-postgres", ipAddress: {
      // The private API Worker trusts only the Cloudflare ingress/service binding.
      // Node development has no trusted proxy; never accept client-supplied XFF.
      ipAddressHeaders: config.cloudflare ? ["cf-connecting-ip"] : [],
    } },
    user: { modelName: "sv_auth_user", additionalFields: {
      phone: { type: "string", required: false, unique: true, input: true,
        validator: {input:z.string().regex(/^\+[1-9][0-9]{5,14}$/).optional()} },
    } },
    databaseHooks: {user: {create: {after: async user => {
      await db.query(`INSERT INTO sv_writing_profiles(user_id,value) VALUES($1,'{"onboardingStatus":"pending"}'::jsonb) ON CONFLICT(user_id) DO NOTHING`, [user.id]);
    }}}},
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
  const scoped=postgresRequestContext();
  if(scoped?.auth)return scoped.auth;
  if (!scoped && auth) return auth;
  const environment = serverEnvironment();
  const url = environment.NEON_AUTH_URL;
  const secret = environment.NEON_AUTH_SECRET;
  if (!url || !secret) throw new Error("Configure NEON_AUTH_URL and NEON_AUTH_SECRET");
  const created = createPostgresAuth(database(), { url, secret,
    cloudflare: !!scoped,
    google: environment.NEON_GOOGLE_CLIENT_ID && environment.NEON_GOOGLE_CLIENT_SECRET
      ? { clientId: environment.NEON_GOOGLE_CLIENT_ID, clientSecret: environment.NEON_GOOGLE_CLIENT_SECRET } : undefined,
    github: environment.NEON_GITHUB_CLIENT_ID && environment.NEON_GITHUB_CLIENT_SECRET
      ? { clientId: environment.NEON_GITHUB_CLIENT_ID, clientSecret: environment.NEON_GITHUB_CLIENT_SECRET } : undefined,
    async sendOtp({ email, otp, type }) {
      if (!environment.AUTH_RESEND_KEY || !environment.NEON_EMAIL_FROM) throw new Error("Configure production email delivery");
      const response = await fetch("https://api.resend.com/emails", { method: "POST",
        headers: { Authorization: `Bearer ${environment.AUTH_RESEND_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: environment.NEON_EMAIL_FROM, to: [email],
          subject: "Your SomVerba verification code", text: `Your ${type} code is ${otp}. It expires in five minutes.` }) });
      if (!response.ok) throw new Error("Verification email delivery failed");
    },
  });
  if(scoped)scoped.auth=created;else auth=created;
  return created;
}

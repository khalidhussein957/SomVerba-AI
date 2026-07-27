/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import { api } from "./_generated/api";
import schema from "./schema";

const appModules = import.meta.glob("./**/*.ts");
const rateLimiterModules = import.meta.glob(
  "../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts",
);

function setupTest() {
  const t = convexTest(schema, appModules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateLimiterModules);
  return t;
}

describe("Phase 4 intent backfill", () => {
  test("migratePhase4Intents unions in new intents without duplicating existing ones", async () => {
    const t = setupTest();
    const admin = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "boss@example.com" }),
    );
    // Seed a legacy plan row that predates Phase 4 (no chat/continue/outline).
    await t.run(async (ctx) =>
      ctx.db.insert("plans", {
        key: "free",
        displayName: "Free",
        monthlyQuotaSmall: 50,
        monthlyQuotaLarge: 0,
        maxInputChars: 1000,
        smallThresholdChars: 500,
        smallModel: "openrouter/google/gemini-2.5-flash-lite",
        largeModel: "openrouter/google/gemini-2.5-flash",
        allowedIntents: ["improve", "fix", "shorten", "tone"],
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("plans", {
        key: "pro",
        displayName: "Pro",
        monthlyQuotaSmall: 500,
        monthlyQuotaLarge: 200,
        maxInputChars: 4000,
        smallThresholdChars: 500,
        smallModel: "gemini-2.5-flash",
        largeModel: "gemini-2.5-pro",
        allowedIntents: [
          "improve",
          "fix",
          "shorten",
          "expand",
          "tone",
          "rewrite",
          "ask",
        ],
      }),
    );
    const asAdmin = t.withIdentity({ subject: admin, issuer: "test" });
    // ADMIN_EMAILS is read from process.env inside the mutation.
    process.env.ADMIN_EMAILS = "boss@example.com";
    try {
      const res = await asAdmin.mutation(api.admin.migratePhase4Intents, {});
      expect(res.updated).toBe(2);
      const plans = await asAdmin.query(api.admin.listPlans, {});
      const free = plans.find((p) => p.key === "free");
      const pro = plans.find((p) => p.key === "pro");
      expect(free?.allowedIntents).toContain("chat");
      // Free stays without continue/outline (Pro+ features).
      expect(free?.allowedIntents).not.toContain("continue");
      // Pro gets all three new intents.
      expect(pro?.allowedIntents).toEqual(
        expect.arrayContaining(["chat", "continue", "outline"]),
      );
      // Idempotency — a second run doesn't re-add or duplicate.
      const second = await asAdmin.mutation(
        api.admin.migratePhase4Intents,
        {},
      );
      expect(second.updated).toBe(0);
    } finally {
      delete process.env.ADMIN_EMAILS;
    }
  });
});

describe("Phase 4 intent gates", () => {
  test("Free plan seed allows chat but rejects continue/outline", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-free@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    // seedDefaults is idempotent + public — forces plans into a known
    // state without needing a quota gate call.
    await asAlice.mutation(api.plans.seedDefaults, {});
    const plans = await t.run(async (ctx) =>
      ctx.db.query("plans").collect(),
    );
    const free = plans.find((p) => p.key === "free");
    expect(free?.allowedIntents).toContain("chat");
    expect(free?.allowedIntents).not.toContain("continue");
    expect(free?.allowedIntents).not.toContain("outline");
  });

  test("Pro plan seed includes chat + continue + outline", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-pro@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    await asAlice.mutation(api.plans.seedDefaults, {});
    const plans = await t.run(async (ctx) =>
      ctx.db.query("plans").collect(),
    );
    const pro = plans.find((p) => p.key === "pro");
    expect(pro?.allowedIntents).toEqual(
      expect.arrayContaining(["chat", "continue", "outline"]),
    );
  });
});

describe("prompt registry hashes", () => {
  test("hashPromptSystem is deterministic and change-sensitive", async () => {
    const { hashPromptSystem, PROMPTS } = await import("./ai/prompts");
    const stableIds = Object.keys(PROMPTS) as Array<keyof typeof PROMPTS>;
    // Every prompt's hash must be stable across calls.
    for (const id of stableIds) {
      const p = PROMPTS[id];
      expect(hashPromptSystem(p.system)).toBe(hashPromptSystem(p.system));
    }
    // Changing a single character changes the hash — no silent drift.
    const base = "You are a helpful writing assistant.";
    expect(hashPromptSystem(base)).not.toBe(
      hashPromptSystem(`${base} `),
    );
  });
});

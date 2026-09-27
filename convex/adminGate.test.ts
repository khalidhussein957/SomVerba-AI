/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import prosemirrorSync from "@convex-dev/prosemirror-sync/test";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const appModules = import.meta.glob("./**/*.ts");
const rateLimiterModules = import.meta.glob(
  "../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts",
);

function setupTest() {
  const t = convexTest(schema, appModules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateLimiterModules);
  prosemirrorSync.register(t);
  return t;
}

// ADMIN_EMAILS is read from process.env inside the mutation/query, so we
// stub it in these tests. Reset between tests so no bleed.
beforeEach(() => {
  vi.stubEnv("ADMIN_EMAILS", "boss@example.com,cofounder@example.com");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("admin.isCurrentUserAdmin", () => {
  test("returns false when signed out", async () => {
    const t = setupTest();
    const result = await t.query(api.admin.isCurrentUserAdmin, {});
    expect(result).toBe(false);
  });

  test("returns true for a user whose email is in ADMIN_EMAILS", async () => {
    const t = setupTest();
    const userId = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "boss@example.com" }),
    );
    const asBoss = t.withIdentity({ subject: userId, issuer: "test" });
    const result = await asBoss.query(api.admin.isCurrentUserAdmin, {});
    expect(result).toBe(true);
  });

  test("email match is case-insensitive", async () => {
    const t = setupTest();
    const userId = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "BOSS@Example.COM" }),
    );
    const asBoss = t.withIdentity({ subject: userId, issuer: "test" });
    expect(await asBoss.query(api.admin.isCurrentUserAdmin, {})).toBe(true);
  });

  test("returns false for a non-admin user", async () => {
    const t = setupTest();
    const userId = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "random@example.com" }),
    );
    const asUser = t.withIdentity({ subject: userId, issuer: "test" });
    expect(await asUser.query(api.admin.isCurrentUserAdmin, {})).toBe(false);
  });
});

describe("admin gate on privileged endpoints", () => {
  test("listPlans rejects non-admin", async () => {
    const t = setupTest();
    const userId = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "random2@example.com" }),
    );
    const asUser = t.withIdentity({ subject: userId, issuer: "test" });
    await expect(asUser.query(api.admin.listPlans, {})).rejects.toThrow(
      /Not authorized/,
    );
  });

  test("listPlans works for admin", async () => {
    const t = setupTest();
    const userId = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "boss@example.com" }),
    );
    const asBoss = t.withIdentity({ subject: userId, issuer: "test" });
    const plans = await asBoss.query(api.admin.listPlans, {});
    expect(Array.isArray(plans)).toBe(true);
  });

  test("setUserPlan rejects non-admin", async () => {
    const t = setupTest();
    const boss = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "boss@example.com" }),
    );
    const random = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "random3@example.com" }),
    );
    const asBoss = t.withIdentity({ subject: boss, issuer: "test" });
    // Seed a plan so the mutation body reaches the auth check first.
    await asBoss.mutation(api.admin.seedPlans, {});
    const asRandom = t.withIdentity({ subject: random, issuer: "test" });
    await expect(
      asRandom.mutation(api.admin.setUserPlan, {
        userId: random,
        planKey: "pro",
      }),
    ).rejects.toThrow(/Not authorized/);
  });
});

describe("per-feature models", () => {
  async function bossWithFreePlan(t: ReturnType<typeof setupTest>) {
    const boss = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "boss@example.com" }),
    );
    const asBoss = t.withIdentity({ subject: boss, issuer: "test" });
    await asBoss.mutation(api.admin.seedPlans, {});
    const free = await t.run(async (ctx) =>
      ctx.db
        .query("plans")
        .withIndex("by_key", (q) => q.eq("key", "free"))
        .unique(),
    );
    return { boss, asBoss, free: free! };
  }

  test("the quota gate uses the feature's model, else the tier model", async () => {
    const t = setupTest();
    const { boss, asBoss, free } = await bossWithFreePlan(t);
    await asBoss.mutation(api.admin.updatePlan, {
      planId: free._id,
      patch: { featureModels: { grammar: "gemini-2.5-flash-lite" } },
    });
    const gate = (feature: string) =>
      t.mutation(internal.ai.quota.checkAndConsume, {
        userId: boss,
        textLength: 10,
        intent: "fix",
        feature,
      });
    expect((await gate("grammar")).model).toBe("gemini-2.5-flash-lite");
    expect((await gate("fix")).model).toBe(free.smallModel);
  });

  // The team plan carries seat fields the hand-copied return shape
  // lacked, so listPlans threw as soon as it was seeded.
  test("listPlans returns every seeded plan, including team", async () => {
    const t = setupTest();
    const { asBoss } = await bossWithFreePlan(t);
    const plans = await asBoss.query(api.admin.listPlans, {});
    expect(plans.map((p) => p.key)).toContain("team");
  });

  test("updatePlan rejects unknown features and unroutable models", async () => {
    const t = setupTest();
    const { asBoss, free } = await bossWithFreePlan(t);
    await expect(
      asBoss.mutation(api.admin.updatePlan, {
        planId: free._id,
        patch: { featureModels: { grammer: "gemini-2.5-flash" } },
      }),
    ).rejects.toThrow(/Unknown feature "grammer"/);
    await expect(
      asBoss.mutation(api.admin.updatePlan, {
        planId: free._id,
        patch: { featureModels: { grammar: "gemni-2.5-flash" } },
      }),
    ).rejects.toThrow(/Unknown model "gemni-2.5-flash"/);
  });
});

describe("admin.syncPlanIntents", () => {
  test("resets stale intent lists to code, leaves quotas and prices alone", async () => {
    const t = setupTest();
    const boss = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "boss@example.com" }),
    );
    const asBoss = t.withIdentity({ subject: boss, issuer: "test" });
    await asBoss.mutation(api.admin.seedPlans, {});
    const pro = await t.run(async (ctx) =>
      ctx.db
        .query("plans")
        .withIndex("by_key", (q) => q.eq("key", "pro"))
        .unique(),
    );
    const codeIntents = [...pro!.allowedIntents];
    await t.run(async (ctx) =>
      ctx.db.patch(pro!._id, {
        allowedIntents: ["fix", "legacy-intent"],
        monthlyQuotaSmall: 7,
        priceMonthlyCents: 123,
      }),
    );

    const changes = await asBoss.mutation(api.admin.syncPlanIntents, {});
    const proChange = changes.find((c) => c.key === "pro")!;
    expect(proChange.removed).toEqual(["legacy-intent"]);
    expect(proChange.added).toEqual(codeIntents.filter((i) => i !== "fix"));
    expect(changes.find((c) => c.key === "free")).toEqual({
      key: "free",
      added: [],
      removed: [],
    });

    const after = await t.run(async (ctx) => ctx.db.get(pro!._id));
    expect(after!.allowedIntents).toEqual(codeIntents);
    expect(after!.monthlyQuotaSmall).toBe(7);
    expect(after!.priceMonthlyCents).toBe(123);
  });

  test("rejects non-admin", async () => {
    const t = setupTest();
    const userId = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "random4@example.com" }),
    );
    const asUser = t.withIdentity({ subject: userId, issuer: "test" });
    await expect(
      asUser.mutation(api.admin.syncPlanIntents, {}),
    ).rejects.toThrow(/Not authorized/);
  });
});

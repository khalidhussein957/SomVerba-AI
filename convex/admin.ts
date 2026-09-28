import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, type Infer, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { AI_FEATURES } from "./ai/intents";
import { safeProviderForModel } from "./ai/providerStreams";
import { insertMissingCreditPacks, loadPacks } from "./credits";
import { insertMissingPlans, planDoc, SEED_PLANS } from "./plans";

/**
 * Admin surface for plans, subscriptions, and per-user usage.
 *
 * Access is gated by ADMIN_EMAILS on the Convex deployment: comma-separated
 * list of email addresses. A signed-in user whose `users.email` matches
 * one of them is considered an admin. Until proper RBAC lands this is the
 * pragmatic gate that keeps random signed-in users out.
 *
 *   npx convex env set ADMIN_EMAILS "you@example.com,teammate@example.com"
 */

async function requireAdmin(
  ctx: QueryCtx | MutationCtx,
): Promise<Doc<"users">> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new ConvexError("Not authenticated");
  const user = await ctx.db.get(userId);
  if (user === null) throw new ConvexError("User not found");
  const allowedRaw = process.env.ADMIN_EMAILS ?? "";
  const allowed = allowedRaw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const email = (user.email ?? "").toLowerCase();
  if (!email || !allowed.includes(email)) {
    throw new ConvexError(
      "Not authorized. Ask an admin to add your email to ADMIN_EMAILS.",
    );
  }
  return user;
}

/**
 * Public "am I admin?" check so the /admin page can render a friendly
 * "not authorized" state instead of a 500.
 */
export const isCurrentUserAdmin = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return false;
    const user = await ctx.db.get(userId);
    if (user === null || !user.email) return false;
    const allowedRaw = process.env.ADMIN_EMAILS ?? "";
    const allowed = allowedRaw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    return allowed.includes(user.email.toLowerCase());
  },
});

export const listPlans = query({
  args: {},
  returns: v.array(planDoc),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return await ctx.db.query("plans").collect();
  },
});

/** "Seed defaults" button: inserts any missing seed plans. */
export const seedPlans = mutation({
  args: {},
  returns: v.object({ inserted: v.number() }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return { inserted: await insertMissingPlans(ctx) };
  },
});

/**
 * "Sync actions from code": inserts missing plans, then resets each
 * existing plan's `allowedIntents` to the list in `SEED_PLANS`. Only the
 * intent list follows code; quotas, prices, models, featureModels and
 * display names are tuned by admins in the UI and are left alone.
 */
export const syncPlanIntents = mutation({
  args: {},
  returns: v.array(
    v.object({
      key: v.string(),
      added: v.array(v.string()),
      removed: v.array(v.string()),
    }),
  ),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    await insertMissingPlans(ctx);
    const changes = [];
    for (const plan of SEED_PLANS) {
      const row = await ctx.db
        .query("plans")
        .withIndex("by_key", (q) => q.eq("key", plan.key))
        .unique();
      if (row === null) continue;
      const code: string[] = [...plan.allowedIntents];
      const added = code.filter((i) => !row.allowedIntents.includes(i));
      const removed = row.allowedIntents.filter((i) => !code.includes(i));
      if (added.length || removed.length) {
        await ctx.db.patch(row._id, { allowedIntents: code });
      }
      changes.push({ key: plan.key, added, removed });
    }
    return changes;
  },
});

export const updatePlan = mutation({
  args: {
    planId: v.id("plans"),
    patch: v.object({
      displayName: v.optional(v.string()),
      monthlyQuotaSmall: v.optional(v.number()),
      monthlyQuotaLarge: v.optional(v.number()),
      maxInputChars: v.optional(v.number()),
      smallThresholdChars: v.optional(v.number()),
      smallModel: v.optional(v.string()),
      largeModel: v.optional(v.string()),
      featureModels: v.optional(v.record(v.string(), v.string())),
      allowedIntents: v.optional(v.array(v.string())),
      // Phase 7 knobs. `null` clears the field; `undefined` skips it.
      maxDocuments: v.optional(v.union(v.number(), v.null())),
      maxFileStorageMb: v.optional(v.union(v.number(), v.null())),
      monthlyResearchQueries: v.optional(v.union(v.number(), v.null())),
      priceMonthlyCents: v.optional(v.union(v.number(), v.null())),
      priceYearlyCents: v.optional(v.union(v.number(), v.null())),
      snapPriceIdMonthly: v.optional(v.union(v.string(), v.null())),
      snapPriceIdYearly: v.optional(v.union(v.string(), v.null())),
    }),
  },
  returns: v.null(),
  handler: async (ctx, { planId, patch }) => {
    await requireAdmin(ctx);
    // Reject typos up front: an unknown feature key or unroutable
    // model would otherwise fail silently or at request time.
    for (const [feature, model] of Object.entries(patch.featureModels ?? {})) {
      if (!(AI_FEATURES as readonly string[]).includes(feature)) {
        throw new ConvexError(
          `Unknown feature "${feature}". Use one of: ${AI_FEATURES.join(", ")}.`,
        );
      }
      if (!safeProviderForModel(model)) {
        throw new ConvexError(`Unknown model "${model}".`);
      }
    }
    for (const model of [patch.smallModel, patch.largeModel]) {
      if (model !== undefined && !safeProviderForModel(model)) {
        throw new ConvexError(`Unknown model "${model}".`);
      }
    }
    const dbPatch: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      if (typeof value === "number" && value < 0) {
        throw new ConvexError(`${key} must be >= 0`);
      }
      dbPatch[key] = value === null ? undefined : value;
    }
    await ctx.db.patch(planId, dbPatch);
    return null;
  },
});

/** Every credit pack, inactive ones included. */
export const listCreditPacks = query({
  args: {},
  returns: v.array(
    v.object({
      key: v.string(),
      credits: v.number(),
      priceCents: v.number(),
      active: v.boolean(),
    }),
  ),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return await loadPacks(ctx);
  },
});

export const updateCreditPack = mutation({
  args: {
    key: v.string(),
    priceCents: v.optional(v.number()),
    active: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, { key, priceCents, active }) => {
    await requireAdmin(ctx);
    if (
      priceCents !== undefined &&
      !(Number.isInteger(priceCents) && priceCents > 0 && priceCents <= 100_000)
    ) {
      throw new ConvexError("Price must be between $0.01 and $1,000.");
    }
    await insertMissingCreditPacks(ctx);
    const row = await ctx.db
      .query("creditPacks")
      .withIndex("by_key", (q) => q.eq("key", key))
      .unique();
    if (row === null) throw new ConvexError(`No credit pack "${key}"`);
    const patch: { priceCents?: number; active?: boolean } = {};
    if (priceCents !== undefined) patch.priceCents = priceCents;
    if (active !== undefined) patch.active = active;
    await ctx.db.patch(row._id, patch);
    return null;
  },
});

/** Override one feature's credit cost (see credits.featureCreditCost). */
export const updateCreditCost = mutation({
  args: { feature: v.string(), cost: v.number() },
  returns: v.null(),
  handler: async (ctx, { feature, cost }) => {
    await requireAdmin(ctx);
    if (!(AI_FEATURES as readonly string[]).includes(feature)) {
      throw new ConvexError(`Unknown feature "${feature}".`);
    }
    if (!(Number.isInteger(cost) && cost >= 0 && cost <= 1000)) {
      throw new ConvexError("Cost must be a whole number from 0 to 1000.");
    }
    const row = await ctx.db
      .query("creditCosts")
      .withIndex("by_feature", (q) => q.eq("feature", feature))
      .unique();
    if (row === null) await ctx.db.insert("creditCosts", { feature, cost });
    else await ctx.db.patch(row._id, { cost });
    return null;
  },
});

const userSummary = v.object({
  _id: v.id("users"),
  name: v.union(v.string(), v.null()),
  email: v.union(v.string(), v.null()),
  planKey: v.string(),
  smallCountThisMonth: v.number(),
  largeCountThisMonth: v.number(),
});

function currentMonthKey(): string {
  const d = new Date();
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export const listUsers = query({
  args: { limit: v.optional(v.number()) },
  returns: v.array(userSummary),
  handler: async (ctx, { limit }) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").take(limit ?? 100);
    const month = currentMonthKey();
    const summaries = await Promise.all(
      users.map(async (u) => {
        const sub = await ctx.db
          .query("userSubscriptions")
          .withIndex("by_user", (q) => q.eq("userId", u._id))
          .unique();
        const usage = await ctx.db
          .query("usage")
          .withIndex("by_user_and_month", (q) =>
            q.eq("userId", u._id).eq("monthYear", month),
          )
          .unique();
        return {
          _id: u._id,
          name: u.name ?? null,
          email: u.email ?? null,
          planKey: sub?.planKey ?? "free",
          smallCountThisMonth: usage?.smallCount ?? 0,
          largeCountThisMonth: usage?.largeCount ?? 0,
        };
      }),
    );
    return summaries;
  },
});

export const setUserPlan = mutation({
  args: { userId: v.id("users"), planKey: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, planKey }) => {
    await requireAdmin(ctx);
    const plan = await ctx.db
      .query("plans")
      .withIndex("by_key", (q) => q.eq("key", planKey))
      .unique();
    if (plan === null) throw new ConvexError(`No plan with key "${planKey}"`);

    const existing = await ctx.db
      .query("userSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (existing === null) {
      await ctx.db.insert("userSubscriptions", {
        userId,
        planKey,
        since: Date.now(),
      });
    } else {
      await ctx.db.patch(existing._id, { planKey, since: Date.now() });
    }
    return null;
  },
});

export const resetUserMonthlyUsage = mutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    await requireAdmin(ctx);
    const month = currentMonthKey();
    const row = await ctx.db
      .query("usage")
      .withIndex("by_user_and_month", (q) =>
        q.eq("userId", userId).eq("monthYear", month),
      )
      .unique();
    if (row !== null) {
      await ctx.db.patch(row._id, { smallCount: 0, largeCount: 0 });
    }
    return null;
  },
});

const dashboardStats = v.object({
  totalUsers: v.number(),
  totalPlans: v.number(),
  aiRequestsToday: v.number(),
  aiErrorsToday: v.number(),
  // Total estimated cost of today's AI requests in micro-USD. Zero
  // when no priced requests landed today; UI formats as $0.00.
  aiCostTodayMicroUsd: v.number(),
  aiCostMonthMicroUsd: v.number(),
});

export const getDashboardStats = query({
  args: {},
  returns: dashboardStats,
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").take(10_000);
    const plans = await ctx.db.query("plans").collect();
    const now = Date.now();
    const dayStart = (() => {
      const d = new Date();
      d.setUTCHours(0, 0, 0, 0);
      return d.getTime();
    })();
    const monthStart = now - 30 * 24 * 60 * 60 * 1000;
    const monthRows = await ctx.db
      .query("aiRequests")
      .withIndex("by_creation_time", (q) => q.gte("_creationTime", monthStart))
      .take(50_000);
    const today = monthRows.filter((r) => r._creationTime >= dayStart);
    const errors = today.filter((r) => r.status === "error").length;
    const sumCost = (rows: typeof monthRows) =>
      rows.reduce((acc, r) => acc + (r.costMicroUsd ?? 0), 0);
    return {
      totalUsers: users.length,
      totalPlans: plans.length,
      aiRequestsToday: today.length,
      aiErrorsToday: errors,
      aiCostTodayMicroUsd: sumCost(today),
      aiCostMonthMicroUsd: sumCost(monthRows),
    };
  },
});

/**
 * How users react to AI suggestions, per model + prompt over the last
 * 30 days: acceptance rate and 👍/👎 (ai/feedback.ts). The point is to
 * see which models and prompt versions actually help.
 */
const feedbackRow = v.object({
  model: v.string(),
  promptId: v.union(v.string(), v.null()),
  requests: v.number(),
  accepted: v.number(),
  rejected: v.number(),
  up: v.number(),
  down: v.number(),
});

export const aiFeedbackSummary = query({
  args: {},
  returns: v.array(feedbackRow),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const since = Date.now() - 30 * 24 * 60 * 60 * 1000;
    // ponytail: newest 10k rows of the window; add a daily rollup table
    // if AI traffic outgrows that.
    const rows = await ctx.db
      .query("aiRequests")
      .withIndex("by_creation_time", (q) => q.gte("_creationTime", since))
      .order("desc")
      .take(10_000);
    const groups = new Map<string, Infer<typeof feedbackRow>>();
    for (const r of rows) {
      // model "n/a" rows are research-quota counters, not suggestions.
      if (r.status !== "success" || r.model === "n/a") continue;
      const key = `${r.model}|${r.promptId ?? ""}`;
      const g = groups.get(key) ?? {
        model: r.model,
        promptId: r.promptId ?? null,
        requests: 0,
        accepted: 0,
        rejected: 0,
        up: 0,
        down: 0,
      };
      g.requests++;
      if (r.outcome === "accepted") g.accepted++;
      if (r.outcome === "rejected") g.rejected++;
      if (r.rating === "up") g.up++;
      if (r.rating === "down") g.down++;
      groups.set(key, g);
    }
    return [...groups.values()].sort((a, b) => b.requests - a.requests);
  },
});

/**
 * Recent AI errors surfaced to admins so upstream provider failures
 * (OpenRouter 402, rate limits, timeouts, etc.) are visible without
 * digging into the Convex logs. Ordered newest-first.
 */
export const recentAiErrors = query({
  args: { limit: v.optional(v.number()) },
  returns: v.array(
    v.object({
      _id: v.id("aiRequests"),
      _creationTime: v.number(),
      feature: v.string(),
      model: v.string(),
      tier: v.optional(v.union(v.literal("small"), v.literal("large"))),
      provider: v.optional(v.string()),
      errorCode: v.optional(v.string()),
      errorMessage: v.optional(v.string()),
      userEmail: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, { limit }) => {
    await requireAdmin(ctx);
    const cap = Math.min(Math.max(limit ?? 50, 1), 200);
    // Scan the most recent aiRequests and filter for errors. Index is
    // by_creation_time so newest come first.
    const rows = await ctx.db
      .query("aiRequests")
      .order("desc")
      .take(cap * 4);
    const errors = rows.filter((r) => r.status === "error").slice(0, cap);
    const results = [];
    for (const r of errors) {
      const user = await ctx.db.get(r.userId);
      results.push({
        _id: r._id,
        _creationTime: r._creationTime,
        feature: r.feature,
        model: r.model,
        tier: r.tier,
        provider: r.provider,
        errorCode: r.errorCode,
        errorMessage: r.errorMessage,
        userEmail: user?.email ?? null,
      });
    }
    return results;
  },
});

/**
 * One-shot migration: union the Phase 4 intents (chat / continue /
 * outline) into every existing plan row's allowedIntents. Idempotent —
 * running it twice leaves the same set. Needed because our seed data
 * only fires on empty tables; deployments with plans already seeded
 * before Phase 4 landed will otherwise never grant users access to the
 * new intents until an admin ticks them by hand per plan.
 *
 * Free tier: adds "chat" only (continue/outline stay Pro+).
 * Pro / Academic: adds all three.
 */
export const migratePhase4Intents = mutation({
  args: {},
  returns: v.object({ updated: v.number() }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const plans = await ctx.db.query("plans").collect();
    let updated = 0;
    for (const plan of plans) {
      const additions = plan.key === "free"
        ? ["chat"]
        : ["chat", "continue", "outline"];
      const merged = Array.from(new Set([...plan.allowedIntents, ...additions]));
      if (merged.length !== plan.allowedIntents.length) {
        await ctx.db.patch(plan._id, { allowedIntents: merged });
        updated++;
      }
    }
    return { updated };
  },
});

/**
 * Phase 7.5 sibling of the above: unions the new humanize / simplify /
 * formalize rewrite intents into existing plans. Free gets only
 * "simplify" (approachability); everyone else gets the full trio.
 */
export const migratePhase75Intents = mutation({
  args: {},
  returns: v.object({ updated: v.number() }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const plans = await ctx.db.query("plans").collect();
    let updated = 0;
    for (const plan of plans) {
      const additions = plan.key === "free"
        ? ["simplify"]
        : ["humanize", "simplify", "formalize"];
      const merged = Array.from(new Set([...plan.allowedIntents, ...additions]));
      if (merged.length !== plan.allowedIntents.length) {
        await ctx.db.patch(plan._id, { allowedIntents: merged });
        updated++;
      }
    }
    return { updated };
  },
});

/**
 * Phase-7.6 sibling: adds the two new rewrite intents (professional,
 * creative) and the four generation intents (introduction, conclusion,
 * title, abstract) into every existing plan row. Free stays lean —
 * generation is a paid affordance.
 */
export const migratePhase76Intents = mutation({
  args: {},
  returns: v.object({ updated: v.number() }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const plans = await ctx.db.query("plans").collect();
    let updated = 0;
    for (const plan of plans) {
      const additions = plan.key === "free"
        ? []
        : [
            "professional",
            "creative",
            "introduction",
            "conclusion",
            "title",
            "abstract",
          ];
      if (additions.length === 0) continue;
      const merged = Array.from(new Set([...plan.allowedIntents, ...additions]));
      if (merged.length !== plan.allowedIntents.length) {
        await ctx.db.patch(plan._id, { allowedIntents: merged });
        updated++;
      }
    }
    return { updated };
  },
});

/**
 * Admin-only view of every workspace's system prompt. Lets platform
 * admins spot workspace admins who've written broken or off-brand
 * instructions that are shaping every AI output for their team.
 * Bounded at 200 workspaces; realistic MVP scale.
 */
export const listWorkspacesWithPrompts = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("workspaces"),
      name: v.string(),
      personal: v.boolean(),
      ownerEmail: v.union(v.string(), v.null()),
      systemPrompt: v.optional(v.string()),
      memberCount: v.number(),
    }),
  ),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const workspaces = await ctx.db.query("workspaces").take(200);
    return await Promise.all(
      workspaces.map(async (w) => {
        const owner = await ctx.db.get(w.ownerUserId);
        const members = await ctx.db
          .query("workspaceMembers")
          .withIndex("by_workspace", (q) => q.eq("workspaceId", w._id))
          .take(500);
        return {
          _id: w._id,
          name: w.name,
          personal: w.personal,
          ownerEmail: owner?.email ?? null,
          systemPrompt: w.systemPrompt,
          memberCount: members.length,
        };
      }),
    );
  },
});

// ─── Phase 7: subscriptions + revenue rollups ─────────────────────

const subscriberRow = v.object({
  _id: v.id("userSubscriptions"),
  userId: v.id("users"),
  email: v.union(v.string(), v.null()),
  planKey: v.string(),
  status: v.optional(
    v.union(
      v.literal("incomplete"),
      v.literal("incomplete_expired"),
      v.literal("trialing"),
      v.literal("active"),
      v.literal("past_due"),
      v.literal("canceled"),
    ),
  ),
  interval: v.optional(v.union(v.literal("month"), v.literal("year"))),
  currentPeriodEnd: v.optional(v.number()),
  cancelAtPeriodEnd: v.optional(v.boolean()),
  snapCustomerId: v.optional(v.string()),
  since: v.number(),
});

/**
 * Every paying subscriber, most recent first. Bounded at 500 — larger
 * deployments should paginate. Free-plan users are excluded so the
 * table represents monetisable state, not the total user count.
 */
export const listSubscribers = query({
  args: {},
  returns: v.array(subscriberRow),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const subs = await ctx.db.query("userSubscriptions").take(500);
    const paid = subs.filter((s) => s.planKey !== "free");
    const rows = await Promise.all(
      paid.map(async (s) => {
        const user = await ctx.db.get(s.userId);
        return {
          _id: s._id,
          userId: s.userId,
          email: user?.email ?? null,
          planKey: s.planKey,
          status: s.status,
          interval: s.interval,
          currentPeriodEnd: s.currentPeriodEnd,
          cancelAtPeriodEnd: s.cancelAtPeriodEnd,
          snapCustomerId: s.snapCustomerId,
          since: s.since,
        };
      }),
    );
    rows.sort((a, b) => b.since - a.since);
    return rows;
  },
});

/**
 * Revenue rollup for the current + previous calendar months. Sums
 * `amountCents` on invoices marked `paid`. Small dataset — one row
 * per invoice — so a full scan is fine at MVP scale.
 */
export const revenueSummary = query({
  args: {},
  returns: v.object({
    thisMonthCents: v.number(),
    lastMonthCents: v.number(),
    activeSubscribers: v.number(),
    monthlyRecurringRevenueCents: v.number(),
  }),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const invoices = await ctx.db.query("invoices").collect();
    const now = new Date();
    const thisMonthStart = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      1,
      0,
      0,
      0,
      0,
    );
    const lastMonthStart = Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth() - 1,
      1,
      0,
      0,
      0,
      0,
    );
    let thisMonthCents = 0;
    let lastMonthCents = 0;
    for (const inv of invoices) {
      if (inv.status !== "paid" || inv.paidAt === undefined) continue;
      if (inv.paidAt >= thisMonthStart) thisMonthCents += inv.amountCents;
      else if (inv.paidAt >= lastMonthStart) lastMonthCents += inv.amountCents;
    }
    // MRR estimate: normalize each active subscription's plan price to
    // a monthly amount. Yearly subs are divided by 12.
    const subs = await ctx.db.query("userSubscriptions").collect();
    const active = subs.filter(
      (s) => s.status === "active" || s.status === "trialing",
    );
    let mrrCents = 0;
    const planCache = new Map<string, Doc<"plans"> | null>();
    for (const s of active) {
      let plan = planCache.get(s.planKey) ?? null;
      if (!planCache.has(s.planKey)) {
        plan = await ctx.db
          .query("plans")
          .withIndex("by_key", (q) => q.eq("key", s.planKey))
          .unique();
        planCache.set(s.planKey, plan);
      }
      if (plan === null) continue;
      const price =
        s.interval === "year"
          ? Math.round((plan.priceYearlyCents ?? 0) / 12)
          : (plan.priceMonthlyCents ?? 0);
      mrrCents += price;
    }
    return {
      thisMonthCents,
      lastMonthCents,
      activeSubscribers: active.length,
      monthlyRecurringRevenueCents: mrrCents,
    };
  },
});

/**
 * Latest 50 webhook events (id, type, processed status, error). Powers
 * the admin "recent events" panel so operators can spot signature
 * failures or unknown event types without opening the SNAP dashboard.
 */
export const recentBillingEvents = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("billingEvents"),
      _creationTime: v.number(),
      type: v.string(),
      livemode: v.boolean(),
      processedAt: v.optional(v.number()),
      errorMessage: v.optional(v.string()),
      ignoredReason: v.optional(v.string()),
      email: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const rows = await ctx.db.query("billingEvents").order("desc").take(50);
    return await Promise.all(
      rows.map(async (r) => {
        const email = r.userId
          ? ((await ctx.db.get(r.userId))?.email ?? null)
          : null;
        return {
          _id: r._id,
          _creationTime: r._creationTime,
          type: r.type,
          livemode: r.livemode,
          processedAt: r.processedAt,
          errorMessage: r.errorMessage,
          ignoredReason: r.ignoredReason,
          email,
        };
      }),
    );
  },
});

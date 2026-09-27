import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { ConvexError } from "convex/values";

/**
 * Resource-quota gates enforced at mutation time for:
 *   - documents (per-user count)
 *   - file storage (per-user total bytes)
 *   - research queries (per-user monthly count)
 *
 * Every helper resolves the caller's plan (defaulting to free) and
 * throws a friendly, upgrade-oriented error when the quota is met.
 * `undefined` on the plan field means "unlimited" — early-returns.
 *
 * These helpers intentionally live outside `ai/quota.ts` because that
 * file only speaks in AI-request-count terms; resource caps belong
 * to a distinct axis of the billing model.
 */

const FREE_PLAN_KEY = "free";

/**
 * The plan a subscription row actually entitles its holder to. A paid
 * `planKey` only counts while SNAP says the subscription is `active` or
 * `trialing`; incomplete / past_due / canceled rows fall back to free
 * (there is no grace-period concept in billing yet). Rows with no SNAP
 * subscription attached and no status are manual grants (admin
 * `setUserPlan`) and are honoured as-is. Works for both
 * `userSubscriptions` and `workspaceSubscriptions` rows.
 */
export function effectivePlanKey(
  sub: Pick<
    Doc<"userSubscriptions">,
    "planKey" | "status" | "snapSubscriptionId"
  > | null,
): string {
  if (sub === null) return FREE_PLAN_KEY;
  if (sub.status === "active" || sub.status === "trialing") return sub.planKey;
  if (sub.status === undefined && sub.snapSubscriptionId === undefined) {
    return sub.planKey;
  }
  return FREE_PLAN_KEY;
}

/** A paid subscription the provider is (or will keep) billing. */
export function isLiveSubscription(
  sub: Pick<Doc<"userSubscriptions">, "status" | "snapSubscriptionId"> | null,
): boolean {
  return (
    sub?.snapSubscriptionId !== undefined &&
    (sub.status === "active" ||
      sub.status === "trialing" ||
      sub.status === "past_due")
  );
}

export async function loadEffectivePlanKey(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<string> {
  const sub = await ctx.db
    .query("userSubscriptions")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  return effectivePlanKey(sub);
}

async function loadPlan(
  ctx: QueryCtx | MutationCtx,
  key: string,
): Promise<Doc<"plans"> | null> {
  return await ctx.db
    .query("plans")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
}

async function loadPlanForUser(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<Doc<"plans"> | null> {
  const key = await loadEffectivePlanKey(ctx, userId);
  const primary = await loadPlan(ctx, key);
  if (primary !== null) return primary;
  if (key !== FREE_PLAN_KEY) return await loadPlan(ctx, FREE_PLAN_KEY);
  return null;
}

/**
 * Throw when the caller has hit their plan's document cap. Counts
 * documents where `userId === self`; we don't count workspace-shared
 * documents against a viewer/editor invited into someone else's space.
 */
export async function requireDocumentQuota(
  ctx: MutationCtx,
  userId: Id<"users">,
): Promise<void> {
  const plan = await loadPlanForUser(ctx, userId);
  if (plan === null || plan.maxDocuments === undefined) return;
  // Reading at most `maxDocuments` rows is enough to know the cap is hit.
  const owned = await ctx.db
    .query("documents")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(plan.maxDocuments);
  if (owned.length >= plan.maxDocuments) {
    throw new ConvexError(
      `Document limit reached (${plan.maxDocuments} on ${plan.displayName}). Upgrade to add more.`,
    );
  }
}

/**
 * Throw when adding `incomingBytes` to the caller's stored files would
 * exceed the plan's `maxFileStorageMb`. Called from files.saveUpload
 * *after* the blob is uploaded but before the row is committed — a
 * quota failure triggers a `storage.delete` cleanup at the call site.
 */
export async function requireFileStorageQuota(
  ctx: MutationCtx,
  userId: Id<"users">,
  incomingBytes: number,
): Promise<void> {
  const plan = await loadPlanForUser(ctx, userId);
  if (plan === null || plan.maxFileStorageMb === undefined) return;
  const capBytes = plan.maxFileStorageMb * 1024 * 1024;
  // ponytail: stops as soon as the cap is crossed, but an under-cap user
  // with many tiny files still reads them all. Upgrade path: a per-user
  // storedBytes counter maintained by files.ts insert/delete.
  let used = 0;
  for await (const r of ctx.db
    .query("files")
    .withIndex("by_user", (q) => q.eq("userId", userId))) {
    used += r.size;
    if (used + incomingBytes > capBytes) break;
  }
  if (used + incomingBytes > capBytes) {
    const usedMb = Math.round(used / (1024 * 1024));
    throw new ConvexError(
      `File storage limit reached (${usedMb} MB used of ${plan.maxFileStorageMb} MB on ${plan.displayName}). Upgrade to store more.`,
    );
  }
}

/**
 * Throw when the caller has already hit their monthly research-query
 * cap. "Research query" = an aiRequests row with feature
 * "research-search" (the marker ai/log.ts:checkResearchLimit inserts).
 * Counted inside the current UTC month, matching the AI-quota reset
 * boundary. Reads at most `monthlyResearchQueries` rows.
 */
export async function requireResearchQuota(
  ctx: MutationCtx,
  userId: Id<"users">,
): Promise<void> {
  const plan = await loadPlanForUser(ctx, userId);
  if (plan === null || plan.monthlyResearchQueries === undefined) return;
  const boundary = startOfMonthUnixMs(new Date());
  const monthly = await ctx.db
    .query("aiRequests")
    .withIndex("by_user_and_feature", (q) =>
      q
        .eq("userId", userId)
        .eq("feature", "research-search")
        .gte("_creationTime", boundary),
    )
    .take(plan.monthlyResearchQueries);
  if (monthly.length >= plan.monthlyResearchQueries) {
    throw new ConvexError(
      `Monthly research search limit reached (${plan.monthlyResearchQueries} on ${plan.displayName}). Resets on the 1st.`,
    );
  }
}

function startOfMonthUnixMs(now: Date): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0);
}

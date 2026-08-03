import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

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

async function loadPlanKey(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<string> {
  const sub = await ctx.db
    .query("userSubscriptions")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  return sub?.planKey ?? FREE_PLAN_KEY;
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
  const key = await loadPlanKey(ctx, userId);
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
  const owned = await ctx.db
    .query("documents")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  if (owned.length >= plan.maxDocuments) {
    throw new Error(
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
  const rows = await ctx.db
    .query("files")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  const used = rows.reduce((sum, r) => sum + r.size, 0);
  if (used + incomingBytes > capBytes) {
    const usedMb = Math.round(used / (1024 * 1024));
    throw new Error(
      `File storage limit reached (${usedMb} MB used of ${plan.maxFileStorageMb} MB on ${plan.displayName}). Upgrade to store more.`,
    );
  }
}

/**
 * Throw when the caller has already hit their monthly research-query
 * cap. "Research query" = an aiRequests row whose feature starts with
 * "research-" (from ai/research.ts). Counted inside the current UTC
 * month, matching the AI-quota reset boundary.
 */
export async function requireResearchQuota(
  ctx: MutationCtx,
  userId: Id<"users">,
): Promise<void> {
  const plan = await loadPlanForUser(ctx, userId);
  if (plan === null || plan.monthlyResearchQueries === undefined) return;
  const boundary = startOfMonthUnixMs(new Date());
  const rows = await ctx.db
    .query("aiRequests")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  const monthly = rows.filter(
    (r) => r.feature.startsWith("research-") && r._creationTime >= boundary,
  );
  if (monthly.length >= plan.monthlyResearchQueries) {
    throw new Error(
      `Monthly research search limit reached (${plan.monthlyResearchQueries} on ${plan.displayName}). Resets on the 1st.`,
    );
  }
}

function startOfMonthUnixMs(now: Date): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0);
}

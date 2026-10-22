import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id, TableNames } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import { countOrgAdmins, incrementOrgMemberCount } from "./organizations";
import {
  CASCADE_BATCH,
  getMembership,
  resolveEffectiveWorkspaceRole,
  startWorkspaceDeletion,
} from "./workspaces";

/**
 * Data export + account deletion. Both operations only touch the
 * caller's own data — never someone else's.
 *
 * Users with an active paid SNAP subscription must cancel first. This
 * mutation refuses to delete an account that still has a live
 * subscription so an orphaned SNAP customer doesn't keep billing.
 */

// Per-section caps for the export. `truncated` tells the client when
// any section hit its cap.
const EXPORT_CAP = 500;
const EXPORT_AI_CAP = 5000;

export const exportMyData = query({
  args: {},
  // No `exportedAt`: queries can't read the clock — the client stamps
  // the download itself.
  returns: v.union(
    v.null(),
    v.object({
      truncated: v.boolean(),
      user: v.object({
        email: v.union(v.string(), v.null()),
        name: v.union(v.string(), v.null()),
        phone: v.union(v.string(), v.null()),
      }),
      subscription: v.union(
        v.null(),
        v.object({
          planKey: v.string(),
          status: v.optional(v.string()),
          interval: v.optional(v.string()),
          currentPeriodEnd: v.optional(v.number()),
          since: v.number(),
        }),
      ),
      documents: v.array(
        v.object({
          _id: v.id("documents"),
          title: v.string(),
          contentJson: v.string(),
          updatedAt: v.number(),
        }),
      ),
      files: v.array(
        v.object({
          _id: v.id("files"),
          name: v.string(),
          contentType: v.string(),
          size: v.number(),
          processingStatus: v.string(),
          updatedAt: v.number(),
        }),
      ),
      academicProjects: v.array(
        v.object({
          _id: v.id("academicProjects"),
          title: v.string(),
          status: v.string(),
          updatedAt: v.number(),
        }),
      ),
      invoices: v.array(
        v.object({
          _id: v.id("invoices"),
          amountCents: v.number(),
          currency: v.string(),
          status: v.string(),
          paidAt: v.optional(v.number()),
        }),
      ),
      aiRequestSummary: v.object({
        totalRequests: v.number(),
        totalInputTokens: v.number(),
        totalOutputTokens: v.number(),
        totalCostMicroUsd: v.number(),
      }),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const user = await ctx.db.get(userId);
    if (user === null) return null;

    const sub = await ctx.db
      .query("userSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    const documents = await ctx.db
      .query("documents")
      .withIndex("by_user_and_updated", (q) => q.eq("userId", userId))
      .order("desc")
      .take(EXPORT_CAP);
    const files = await ctx.db
      .query("files")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(EXPORT_CAP);
    const academicProjects = await ctx.db
      .query("academicProjects")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(EXPORT_CAP);
    // Creator IDs are audit fields; export still requires current read access.
    const readableWorkspaces = new Set<Id<"workspaces">>();
    const workspaceIds = new Set(
      [...documents, ...files, ...academicProjects].flatMap((row) =>
        row.workspaceId === undefined ? [] : [row.workspaceId],
      ),
    );
    for (const workspaceId of workspaceIds) {
      if (await resolveEffectiveWorkspaceRole(ctx, workspaceId, userId)) {
        readableWorkspaces.add(workspaceId);
      }
    }
    const canExport = (row: { workspaceId?: Id<"workspaces"> }) =>
      row.workspaceId === undefined || readableWorkspaces.has(row.workspaceId);
    const invoices = await ctx.db
      .query("invoices")
      .withIndex("by_user_and_updated", (q) => q.eq("userId", userId))
      .order("desc")
      .take(EXPORT_CAP);
    const aiRequests = await ctx.db
      .query("aiRequests")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(EXPORT_AI_CAP);

    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalCostMicroUsd = 0;
    for (const r of aiRequests) {
      totalInputTokens += r.inputTokens;
      totalOutputTokens += r.outputTokens;
      totalCostMicroUsd += r.costMicroUsd ?? 0;
    }

    return {
      truncated:
        documents.length === EXPORT_CAP ||
        files.length === EXPORT_CAP ||
        academicProjects.length === EXPORT_CAP ||
        invoices.length === EXPORT_CAP ||
        aiRequests.length === EXPORT_AI_CAP,
      user: {
        email: user.email ?? null,
        name: user.name ?? null,
        phone: user.phone ?? null,
      },
      subscription: sub
        ? {
            planKey: sub.planKey,
            status: sub.status,
            interval: sub.interval,
            currentPeriodEnd: sub.currentPeriodEnd,
            since: sub.since,
          }
        : null,
      documents: documents.filter(canExport).map((d) => ({
        _id: d._id,
        title: d.title,
        contentJson: d.contentJson,
        updatedAt: d.updatedAt,
      })),
      files: files.filter(canExport).map((f) => ({
        _id: f._id,
        name: f.name,
        contentType: f.contentType,
        size: f.size,
        processingStatus: f.processingStatus,
        updatedAt: f.updatedAt,
      })),
      academicProjects: academicProjects.filter(canExport).map((p) => ({
        _id: p._id,
        title: p.title,
        status: p.status,
        updatedAt: p.updatedAt,
      })),
      invoices: invoices.map((i) => ({
        _id: i._id,
        amountCents: i.amountCents,
        currency: i.currency,
        status: i.status,
        paidAt: i.paidAt,
      })),
      aiRequestSummary: {
        totalRequests: aiRequests.length,
        totalInputTokens,
        totalOutputTokens,
        totalCostMicroUsd,
      },
    };
  },
});

/**
 * Delete the caller's account. All refusals are checked up front
 * (this transaction), then the actual deletion runs in bounded
 * batches — the first inline, the rest via scheduled
 * `deleteAccountBatch` transactions.
 *
 * What goes:
 *   - sign-in state (auth sessions / refresh tokens / accounts /
 *     verification codes) — first, so the account is unusable at once
 *   - personal workspaces, via the workspace cascade
 *   - private rows: conversations + chatMessages, notifications,
 *     usage, aiRequests, writingProfiles, extensionTokens, billing
 *     rows, legacy documents with no workspace
 *   - memberships (workspace + org), studentAssignments links,
 *     pending invitations to the user's email
 *   - the users row, last
 * What stays: content the user created inside shared workspaces
 * (documents, files, sources, projects, comments) — it belongs to
 * the team. Assignment submission workspaces the student owns are
 * handed to the assignment's owner.
 */
export const deleteMyAccount = mutation({
  args: {
    // Guard: user must type their email so a single accidental click
    // can't wipe the account. Enforced client-side too, but keep it
    // server-side as a defence in depth.
    emailConfirmation: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { emailConfirmation }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const user = await ctx.db.get(userId);
    if (user === null) throw new ConvexError("User not found");
    if (
      !user.email ||
      user.email.trim().toLowerCase() !== emailConfirmation.trim().toLowerCase()
    ) {
      throw new ConvexError("Email confirmation does not match your account email");
    }

    const sub = await ctx.db
      .query("userSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (
      sub?.snapSubscriptionId !== undefined &&
      sub.status !== "canceled" &&
      sub.status !== "incomplete_expired"
    ) {
      throw new ConvexError(
        "Cancel your paid subscription first — deleting your account leaves an orphaned billing customer otherwise.",
      );
    }

    // Don't orphan an organization.
    for (const m of await ctx.db
      .query("organizationMembers")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(100)) {
      if (
        m.role === "orgAdmin" &&
        (await countOrgAdmins(ctx, m.organizationId, userId)) === 0
      ) {
        const org = await ctx.db.get(m.organizationId);
        throw new ConvexError(
          `You're the last admin of "${org?.name ?? "an organization"}". Promote another admin or delete the organization first.`,
        );
      }
    }

    // Shared workspaces the user owns: assignment submission
    // workspaces go to the assignment's owner; anything else needs
    // a manual transfer/delete first.
    for (const ws of await ctx.db
      .query("workspaces")
      .withIndex("by_owner", (q) => q.eq("ownerUserId", userId))
      .filter((q) => q.eq(q.field("personal"), false))
      .take(200)) {
      const link = await ctx.db
        .query("studentAssignments")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", ws._id))
        .filter((q) => q.eq(q.field("studentUserId"), userId))
        .first();
      const assignment = link && (await ctx.db.get(link.assignmentId));
      if (!assignment) {
        throw new ConvexError(
          `You own a shared workspace ("${ws.name}"). Transfer ownership or delete the workspace before deleting your account.`,
        );
      }
      await ctx.db.patch(ws._id, {
        ownerUserId: assignment.ownerUserId,
        // Drop the student's name from the workspace title.
        name: `${assignment.title} — former student`.slice(0, 80),
      });
      if (
        (await getMembership(ctx, ws._id, assignment.ownerUserId)) === null
      ) {
        await ctx.db.insert("workspaceMembers", {
          workspaceId: ws._id,
          userId: assignment.ownerUserId,
          role: "admin",
        });
      }
    }

    if (await deleteAccountRows(ctx, userId, user.email.toLowerCase())) {
      await ctx.scheduler.runAfter(0, internal.privacy.deleteAccountBatch, {
        userId,
        email: user.email.toLowerCase(),
      });
    }
    return null;
  },
});

export const deleteAccountBatch = internalMutation({
  args: { userId: v.id("users"), email: v.string() },
  returns: v.null(),
  handler: async (ctx, { userId, email }) => {
    if (await deleteAccountRows(ctx, userId, email)) {
      await ctx.scheduler.runAfter(0, internal.privacy.deleteAccountBatch, {
        userId,
        email,
      });
    }
    return null;
  },
});

// ponytail: fixed row budget per transaction; switch to
// ctx.meta.getTransactionMetrics() if large rows hit byte limits.
const ACCOUNT_DELETE_BATCH = 200;

/** Deletes up to ACCOUNT_DELETE_BATCH of the user's rows, the users
 *  row itself last. Returns true while work remains. */
async function deleteAccountRows(
  ctx: MutationCtx,
  userId: Id<"users">,
  email: string,
): Promise<boolean> {
  let budget = ACCOUNT_DELETE_BATCH;
  // Returns true once the budget is spent (caller should stop).
  const drain = async (rows: Array<{ _id: Id<TableNames> }>) => {
    for (const r of rows) await ctx.db.delete(r._id);
    budget -= rows.length;
    return budget <= 0;
  };

  // ── Sign-in state first ──────────────────────────────────────
  for (const s of await ctx.db
    .query("authSessions")
    .withIndex("userId", (q) => q.eq("userId", userId))
    .take(budget)) {
    if (
      (await drain(
        await ctx.db
          .query("authRefreshTokens")
          .withIndex("sessionId", (q) => q.eq("sessionId", s._id))
          .take(budget),
      )) ||
      (await drain([s]))
    )
      return true;
  }
  for (const a of await ctx.db
    .query("authAccounts")
    .withIndex("userIdAndProvider", (q) => q.eq("userId", userId))
    .take(budget)) {
    if (
      (await drain(
        await ctx.db
          .query("authVerificationCodes")
          .withIndex("accountId", (q) => q.eq("accountId", a._id))
          .take(budget),
      )) ||
      (await drain([a]))
    )
      return true;
  }

  // ── Personal workspaces (each runs its own batched cascade) ──
  for (const ws of await ctx.db
    .query("workspaces")
    .withIndex("by_owner", (q) => q.eq("ownerUserId", userId))
    .filter((q) => q.eq(q.field("personal"), true))
    .take(5)) {
    await startWorkspaceDeletion(ctx, ws);
    // Its inline batch spent up to CASCADE_BATCH of our headroom.
    budget -= CASCADE_BATCH;
    if (budget <= 0) return true;
  }

  // ── Memberships, links, invitations ──────────────────────────
  if (
    await drain(
      await ctx.db
        .query("workspaceMembers")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .take(budget),
    )
  )
    return true;
  const orgMemberships = await ctx.db
    .query("organizationMembers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(budget);
  for (const m of orgMemberships) {
    await incrementOrgMemberCount(ctx, m.organizationId, -1);
  }
  if (await drain(orgMemberships)) return true;
  const links = await ctx.db
    .query("studentAssignments")
    .withIndex("by_student", (q) => q.eq("studentUserId", userId))
    .take(budget);
  for (const link of links) {
    const assignment = await ctx.db.get(link.assignmentId);
    if (assignment !== null) {
      await ctx.db.patch(assignment._id, {
        studentCount: Math.max(0, (assignment.studentCount ?? 1) - 1),
      });
    }
  }
  if (await drain(links)) return true;
  if (
    (await drain(
      await ctx.db
        .query("workspaceInvitations")
        .withIndex("by_email", (q) => q.eq("email", email))
        .take(budget),
    )) ||
    (await drain(
      await ctx.db
        .query("organizationInvitations")
        .withIndex("by_email", (q) => q.eq("email", email))
        .take(budget),
    ))
  )
    return true;

  // ── Private rows ─────────────────────────────────────────────
  for (const conv of await ctx.db
    .query("conversations")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(budget)) {
    if (
      (await drain(
        await ctx.db
          .query("chatMessages")
          .withIndex("by_conversation", (q) => q.eq("conversationId", conv._id))
          .take(budget),
      )) ||
      (await drain([conv]))
    )
      return true;
  }
  // Legacy documents that never got a workspace (anything in a
  // workspace was handled by the personal cascade or stays shared).
  for (const doc of await ctx.db
    .query("documents")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .filter((q) => q.eq(q.field("workspaceId"), undefined))
    .take(budget)) {
    if (
      (await drain(
        await ctx.db
          .query("versions")
          .withIndex("by_document", (q) => q.eq("documentId", doc._id))
          .take(budget),
      )) ||
      (await drain([doc]))
    )
      return true;
  }
  if (
    (await drain(
      await ctx.db
        .query("notifications")
        .withIndex("by_user_and_created", (q) => q.eq("userId", userId))
        .take(budget),
    )) ||
    (await drain(
      await ctx.db
        .query("usage")
        .withIndex("by_user_and_month", (q) => q.eq("userId", userId))
        .take(budget),
    )) ||
    (await drain(
      await ctx.db
        .query("aiRequests")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .take(budget),
    )) ||
    (await drain(
      await ctx.db
        .query("writingProfiles")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .take(budget),
    )) ||
    (await drain(
      await ctx.db
        .query("extensionTokens")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .take(budget),
    )) ||
    (await drain(
      await ctx.db
        .query("invoices")
        .withIndex("by_user_and_updated", (q) => q.eq("userId", userId))
        .take(budget),
    )) ||
    (await drain(
      await ctx.db
        .query("billingEvents")
        .withIndex("by_user_and_time", (q) => q.eq("userId", userId))
        .take(budget),
    )) ||
    (await drain(
      await ctx.db
        .query("userSubscriptions")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .take(budget),
    ))
  )
    return true;

  // Finally the user row itself.
  if ((await ctx.db.get(userId)) !== null) await ctx.db.delete(userId);
  return false;
}

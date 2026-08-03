import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";

/**
 * Data export + account deletion. Both operations only touch the
 * caller's own data — never someone else's — and both cascade every
 * related row so a delete leaves no orphaned documents, files,
 * projects, invoices, or usage counters behind.
 *
 * Users with an active paid SNAP subscription must cancel first. This
 * mutation refuses to delete an account that still has a live
 * subscription so an orphaned SNAP customer doesn't keep billing.
 */

export const exportMyData = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      exportedAt: v.number(),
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
      .unique();

    const documents = await ctx.db
      .query("documents")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    const files = await ctx.db
      .query("files")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    const academicProjects = await ctx.db
      .query("academicProjects")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    const invoices = await ctx.db
      .query("invoices")
      .withIndex("by_user_and_updated", (q) => q.eq("userId", userId))
      .collect();
    const aiRequests = await ctx.db
      .query("aiRequests")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalCostMicroUsd = 0;
    for (const r of aiRequests) {
      totalInputTokens += r.inputTokens;
      totalOutputTokens += r.outputTokens;
      totalCostMicroUsd += r.costMicroUsd ?? 0;
    }

    return {
      exportedAt: Date.now(),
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
      documents: documents.map((d) => ({
        _id: d._id,
        title: d.title,
        contentJson: d.contentJson,
        updatedAt: d.updatedAt,
      })),
      files: files.map((f) => ({
        _id: f._id,
        name: f.name,
        contentType: f.contentType,
        size: f.size,
        processingStatus: f.processingStatus,
        updatedAt: f.updatedAt,
      })),
      academicProjects: academicProjects.map((p) => ({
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
 * Delete the caller's account and every row they own. Refuses if the
 * caller still has an active SNAP subscription so an orphaned SNAP
 * customer doesn't continue to bill without a way to log in.
 *
 * Cascade order (child → parent):
 *   invoices, billingEvents (their own), userSubscriptions
 *   chatMessages, conversations
 *   projectReviews, claimEvidence, outlineSections, academicProjects
 *   versions, documents
 *   fileChunks, researchSources, files (storage blobs deleted separately)
 *   usage, aiRequests, writingProfiles
 *   workspaces (personal-only), workspaceMembers rows for this user
 *   extensionTokens
 *   users record (auth-table row)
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
    if (userId === null) throw new Error("Not authenticated");
    const user = await ctx.db.get(userId);
    if (user === null) throw new Error("User not found");
    if (
      !user.email ||
      user.email.trim().toLowerCase() !== emailConfirmation.trim().toLowerCase()
    ) {
      throw new Error("Email confirmation does not match your account email");
    }

    const sub = await ctx.db
      .query("userSubscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (
      sub?.snapSubscriptionId !== undefined &&
      sub.status !== "canceled" &&
      sub.status !== "incomplete_expired"
    ) {
      throw new Error(
        "Cancel your paid subscription first — deleting your account leaves an orphaned billing customer otherwise.",
      );
    }

    // ── Billing side ────────────────────────────────────────────
    for (const inv of await ctx.db
      .query("invoices")
      .withIndex("by_user_and_updated", (q) => q.eq("userId", userId))
      .collect()) {
      await ctx.db.delete(inv._id);
    }
    for (const evt of await ctx.db
      .query("billingEvents")
      .withIndex("by_user_and_time", (q) => q.eq("userId", userId))
      .collect()) {
      await ctx.db.delete(evt._id);
    }
    if (sub) await ctx.db.delete(sub._id);

    // ── AI conversations ─────────────────────────────────────────
    const conversations = await ctx.db
      .query("conversations")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    for (const conv of conversations) {
      const msgs = await ctx.db
        .query("chatMessages")
        .withIndex("by_conversation", (q) =>
          q.eq("conversationId", conv._id),
        )
        .collect();
      for (const m of msgs) await ctx.db.delete(m._id);
      await ctx.db.delete(conv._id);
    }

    // ── Academic projects (cascade) ──────────────────────────────
    const projects = await ctx.db
      .query("academicProjects")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    for (const p of projects) {
      for (const rv of await ctx.db
        .query("projectReviews")
        .withIndex("by_project", (q) => q.eq("projectId", p._id))
        .collect()) {
        await ctx.db.delete(rv._id);
      }
      for (const ev of await ctx.db
        .query("claimEvidence")
        .withIndex("by_project", (q) => q.eq("projectId", p._id))
        .collect()) {
        await ctx.db.delete(ev._id);
      }
      for (const sec of await ctx.db
        .query("outlineSections")
        .withIndex("by_project_and_order", (q) =>
          q.eq("projectId", p._id),
        )
        .collect()) {
        await ctx.db.delete(sec._id);
      }
      await ctx.db.delete(p._id);
    }

    // ── Documents + versions ─────────────────────────────────────
    const documents = await ctx.db
      .query("documents")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    for (const doc of documents) {
      const versions = await ctx.db
        .query("versions")
        .withIndex("by_document", (q) => q.eq("documentId", doc._id))
        .collect();
      for (const v of versions) await ctx.db.delete(v._id);
      await ctx.db.delete(doc._id);
    }

    // ── Files, chunks, sources, storage blobs ────────────────────
    const files = await ctx.db
      .query("files")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    for (const f of files) {
      const chunks = await ctx.db
        .query("fileChunks")
        .withIndex("by_file_and_chunk", (q) => q.eq("fileId", f._id))
        .collect();
      for (const c of chunks) await ctx.db.delete(c._id);
      const sources = await ctx.db
        .query("researchSources")
        .withIndex("by_file", (q) => q.eq("fileId", f._id))
        .collect();
      for (const s of sources) await ctx.db.delete(s._id);
      await ctx.storage.delete(f.storageId).catch(() => {
        /* best effort */
      });
      await ctx.db.delete(f._id);
    }

    // Manually-created researchSources (not tied to a file) owned by
    // this user. Uses the by_user index so the delete-cascade doesn't
    // scan the whole table.
    for (const src of await ctx.db
      .query("researchSources")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()) {
      if (src.fileId === undefined) await ctx.db.delete(src._id);
    }

    // ── Usage + AI + writing profile ─────────────────────────────
    for (const u of await ctx.db
      .query("usage")
      .withIndex("by_user_and_month", (q) => q.eq("userId", userId))
      .collect()) {
      await ctx.db.delete(u._id);
    }
    for (const r of await ctx.db
      .query("aiRequests")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()) {
      await ctx.db.delete(r._id);
    }
    const profile = await ctx.db
      .query("writingProfiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (profile !== null) await ctx.db.delete(profile._id);

    // ── Workspaces owned + memberships ───────────────────────────
    const ownedWorkspaces = await ctx.db
      .query("workspaces")
      .withIndex("by_owner", (q) => q.eq("ownerUserId", userId))
      .collect();
    for (const ws of ownedWorkspaces) {
      // Only wipe personal workspaces cleanly. Shared workspaces
      // need a member transfer first — refuse the delete otherwise.
      if (!ws.personal) {
        throw new Error(
          `You own a shared workspace ("${ws.name}"). Transfer ownership or delete the workspace before deleting your account.`,
        );
      }
      const members = await ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", ws._id))
        .collect();
      for (const m of members) await ctx.db.delete(m._id);
      await ctx.db.delete(ws._id);
    }
    // Membership rows in other people's workspaces.
    for (const m of await ctx.db
      .query("workspaceMembers")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()) {
      await ctx.db.delete(m._id);
    }

    // ── Extension tokens ─────────────────────────────────────────
    for (const t of await ctx.db
      .query("extensionTokens")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()) {
      await ctx.db.delete(t._id);
    }

    // Finally: the user row itself. Auth flows will fail immediately
    // after, forcing the client to redirect to sign-in.
    await ctx.db.delete(userId as Id<"users">);
    return null;
  },
});

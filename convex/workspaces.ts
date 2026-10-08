import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { incrementOrgWorkspaceCount } from "./organizations";
import { assertSeatAvailable } from "./workspaceBilling";

/**
 * Workspaces + membership + role-based access control.
 *
 * Every authenticated user has a "personal" workspace, auto-created on
 * their first document interaction. Additional workspaces are created
 * explicitly (Phase 3C+ once we ship an invite UI). Access to documents
 * flows through workspaceMembers rows — direct user ownership on the
 * documents table is retained only as a creator/audit field.
 */

export const ROLE_ORDER = ["viewer", "editor", "admin"] as const;
export type Role = (typeof ROLE_ORDER)[number];

export function roleAtLeast(role: Role, minimum: Role): boolean {
  return ROLE_ORDER.indexOf(role) >= ROLE_ORDER.indexOf(minimum);
}

const workspaceShape = v.object({
  _id: v.id("workspaces"),
  _creationTime: v.number(),
  name: v.string(),
  ownerUserId: v.id("users"),
  personal: v.boolean(),
  systemPrompt: v.optional(v.string()),
  role: v.union(v.literal("viewer"), v.literal("editor"), v.literal("admin")),
});

const memberShape = v.object({
  _id: v.id("workspaceMembers"),
  userId: v.id("users"),
  role: v.union(v.literal("viewer"), v.literal("editor"), v.literal("admin")),
  email: v.union(v.string(), v.null()),
  name: v.union(v.string(), v.null()),
});

/**
 * Return the caller's own membership in a workspace, or null if they
 * don't belong. Used by the RBAC helpers below; also exported so
 * clients can conditionally render admin controls.
 */
export async function getMembership(
  ctx: QueryCtx | MutationCtx,
  workspaceId: Id<"workspaces">,
  userId: Id<"users">,
): Promise<Doc<"workspaceMembers"> | null> {
  return await ctx.db
    .query("workspaceMembers")
    .withIndex("by_workspace_and_user", (q) =>
      q.eq("workspaceId", workspaceId).eq("userId", userId),
    )
    .unique();
}

/**
 * Resolve the caller's effective role on a workspace, composing:
 *   1. Their direct `workspaceMembers` row (if any).
 *   2. Their org membership on the workspace's `organizationId`
 *      (Phase 9.3.2). Org roles map to effective workspace roles:
 *          orgAdmin   → admin
 *          supervisor → viewer  (read-only across the org)
 *          faculty    → editor, but ONLY on student workspaces
 *                       linked (via `studentAssignments`) to an
 *                       assignment the faculty member owns — per the
 *                       schema's organizationMembers contract.
 *          student    → (no implicit access — see fallback #3)
 *   3. Their `studentAssignments` linkage as a submission-workspace
 *      fallback: if the caller is the student on a linkage pointing
 *      at this workspace, they get `editor` even if their direct
 *      membership row was removed (review fix P2 #32).
 *
 * When both #1 and #2 grant access, the STRONGER role wins — a
 * user with `viewer` on a workspaceMembers row but `orgAdmin` on
 * the org shouldn't be silently demoted to viewer (review fix P1
 * #39). The stronger source is reported in `source`.
 *
 * Returns null if none of the paths grant access.
 */
export async function resolveEffectiveWorkspaceRole(
  ctx: QueryCtx | MutationCtx,
  workspaceId: Id<"workspaces">,
  userId: Id<"users">,
): Promise<{
  role: Role;
  membership: Doc<"workspaceMembers"> | null;
  source: "member" | "org" | "assignment";
} | null> {
  const direct = await getMembership(ctx, workspaceId, userId);
  let best: {
    role: Role;
    membership: Doc<"workspaceMembers"> | null;
    source: "member" | "org" | "assignment";
  } | null = null;
  if (direct !== null) {
    best = { role: direct.role, membership: direct, source: "member" };
  }
  const workspace = await ctx.db.get(workspaceId);
  if (workspace !== null && workspace.organizationId !== undefined) {
    const orgMembership = await ctx.db
      .query("organizationMembers")
      .withIndex("by_organization_and_user", (q) =>
        q
          .eq(
            "organizationId",
            workspace.organizationId as Id<"organizations">,
          )
          .eq("userId", userId),
      )
      .unique();
    if (orgMembership !== null) {
      let mapped = mapOrgRoleToWorkspaceRole(orgMembership.role);
      if (orgMembership.role === "faculty") {
        const links = await ctx.db
          .query("studentAssignments")
          .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
          .take(20);
        for (const link of links) {
          const assignment = await ctx.db.get(link.assignmentId);
          if (
            assignment?.ownerUserId === userId &&
            assignment.organizationId === workspace.organizationId
          ) {
            mapped = "editor";
            break;
          }
        }
      }
      if (mapped !== null) {
        if (best === null || roleAtLeast(mapped, best.role)) {
          if (best === null || !roleAtLeast(best.role, mapped)) {
            best = {
              role: mapped,
              membership: best?.membership ?? null,
              source: "org",
            };
          }
        }
      }
    }
  }
  // studentAssignments fallback — only checked when the previous
  // paths granted nothing, since being a student on a linkage
  // never trumps a real membership.
  if (best === null) {
    const link = await ctx.db
      .query("studentAssignments")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .filter((q) => q.eq(q.field("studentUserId"), userId))
      .first();
    if (link !== null) {
      best = { role: "editor", membership: null, source: "assignment" };
    }
  }
  return best;
}

function mapOrgRoleToWorkspaceRole(
  orgRole: "student" | "faculty" | "supervisor" | "orgAdmin",
): Role | null {
  switch (orgRole) {
    case "orgAdmin":
      return "admin";
    case "supervisor":
      return "viewer";
    case "faculty":
      // Scoped to own-assignment workspaces in
      // resolveEffectiveWorkspaceRole; no org-wide grant.
      return null;
    case "student":
      return null;
  }
}

/**
 * Authorize the caller for a specific workspace + minimum role.
 * Throws if the user isn't signed in, has no effective role, or the
 * effective role is below the minimum. Returns the caller's userId
 * + effective role + the direct `workspaceMembers` row when there
 * is one (null when access is org-derived).
 */
export async function requireWorkspaceRole(
  ctx: QueryCtx | MutationCtx,
  workspaceId: Id<"workspaces">,
  minimum: Role,
): Promise<{
  userId: Id<"users">;
  role: Role;
  membership: Doc<"workspaceMembers"> | null;
}> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new ConvexError("Not authenticated");
  return await requireWorkspaceRoleFor(ctx, workspaceId, userId, minimum);
}

/**
 * Same check as `requireWorkspaceRole` for an explicit userId —
 * for internal functions invoked by actions that pass the already-
 * authenticated caller's id through.
 */
export async function requireWorkspaceRoleFor(
  ctx: QueryCtx | MutationCtx,
  workspaceId: Id<"workspaces">,
  userId: Id<"users">,
  minimum: Role,
): Promise<{
  userId: Id<"users">;
  role: Role;
  membership: Doc<"workspaceMembers"> | null;
}> {
  const effective = await resolveEffectiveWorkspaceRole(
    ctx,
    workspaceId,
    userId,
  );
  if (effective === null) throw new ConvexError("Not authorized");
  if (!roleAtLeast(effective.role, minimum)) {
    throw new ConvexError(`Requires ${minimum} role`);
  }
  return { userId, role: effective.role, membership: effective.membership };
}

/**
 * Ensures the caller has a personal workspace. Called from any code
 * path that needs a workspaceId in-hand (creating a document, opening
 * the docs list on a fresh account, etc.). Idempotent — a repeat call
 * returns the existing personal workspace unchanged.
 *
 * Also backfills any pre-Phase-3 documents that the user owns directly
 * but which don't yet have a workspaceId, so the migration to workspace
 * ACL is invisible to existing users.
 */
export async function ensurePersonalWorkspace(
  ctx: MutationCtx,
  userId: Id<"users">,
): Promise<Doc<"workspaces">> {
  // Convex mutations run under OCC: two concurrent calls will both
  // see "no personal workspace" during their read phase, but only one
  // will commit — the other retries against the new snapshot and
  // returns the workspace the first one created. So the check→insert
  // pair here is race-safe under Convex's transactional model.
  //
  // We still `.take(2)` (not `.first()`) to defensively pick the
  // earliest row if a duplicate slipped in via a manual DB insert or
  // a bug in an earlier version. Prevents unbounded re-provisioning
  // by always returning the same canonical row.
  const existing = await ctx.db
    .query("workspaces")
    .withIndex("by_owner", (q) => q.eq("ownerUserId", userId))
    .filter((q) => q.eq(q.field("personal"), true))
    .take(2);
  if (existing.length > 0) {
    const canonical = [...existing].sort(
      (a, b) => a._creationTime - b._creationTime,
    )[0];
    await ensureAdminMembership(ctx, canonical._id, userId);
    await backfillLegacyDocumentsIfNeeded(ctx, userId, canonical._id);
    return canonical;
  }
  const user = await ctx.db.get(userId);
  const displayName = user?.name ?? user?.email ?? "My workspace";
  const workspaceId = await ctx.db.insert("workspaces", {
    name: `${displayName} — Personal`,
    ownerUserId: userId,
    personal: true,
  });
  await ensureAdminMembership(ctx, workspaceId, userId);
  await backfillLegacyDocumentsIfNeeded(ctx, userId, workspaceId);
  const created = await ctx.db.get(workspaceId);
  if (created === null) throw new ConvexError("Failed to create workspace");
  return created;
}

/**
 * Insert an admin membership if none exists. Called from personal
 * workspace provisioning and from any future invite flow that needs
 * "add or update". Race-safe on top of Convex OCC — if two concurrent
 * calls race, only one commits an insert; the second sees the row
 * and no-ops.
 */
async function ensureAdminMembership(
  ctx: MutationCtx,
  workspaceId: Id<"workspaces">,
  userId: Id<"users">,
): Promise<void> {
  const existing = await getMembership(ctx, workspaceId, userId);
  if (existing !== null) return;
  await ctx.db.insert("workspaceMembers", {
    workspaceId,
    userId,
    role: "admin",
  });
}

/**
 * Query variant of ensurePersonalWorkspace: returns null if the user
 * doesn't have one yet, since queries can't create rows. Used by the
 * client to know whether to trigger the provisioning mutation.
 */
async function findPersonalWorkspace(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<Doc<"workspaces"> | null> {
  return await ctx.db
    .query("workspaces")
    .withIndex("by_owner", (q) => q.eq("ownerUserId", userId))
    .filter((q) => q.eq(q.field("personal"), true))
    .first();
}

/**
 * Attach any pre-Phase-3 documents owned by this user to their
 * workspace. Cheap because pre-migration docs are bounded by the
 * user's own history, and we only touch ones where workspaceId is
 * still unset.
 */
/**
 * Attach any pre-Phase-3 documents owned by this user to their
 * workspace. Short-circuits on the fast path: if there's no legacy
 * document to migrate, we return without doing the full collect. Once
 * every legacy doc is migrated (or the user had none to begin with),
 * subsequent calls do a single indexed `.first()` and stop.
 */
async function backfillLegacyDocumentsIfNeeded(
  ctx: MutationCtx,
  userId: Id<"users">,
  workspaceId: Id<"workspaces">,
): Promise<void> {
  // Bounded batch; any remainder is picked up on the next call (this
  // runs on every ensurePersonalWorkspace).
  const orphans = await ctx.db
    .query("documents")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .filter((q) => q.eq(q.field("workspaceId"), undefined))
    .take(200);
  for (const doc of orphans) {
    await ctx.db.patch(doc._id, { workspaceId });
  }
}

// ─── Public query: workspaces I belong to ────────────────────────────

export const listMine = query({
  args: {},
  returns: v.array(workspaceShape),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    const memberships = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .take(500);
    // Fetch workspace docs in parallel — the sequential loop otherwise
    // pays for a round-trip per membership. Filter nulls (workspace
    // deleted but membership row wasn't cleaned up) before mapping.
    const fetched = await Promise.all(
      memberships.map(async (m) => {
        const w = await ctx.db.get(m.workspaceId);
        return w === null ? null : { w, m };
      }),
    );
    const rows = fetched
      .filter((r): r is { w: Doc<"workspaces">; m: Doc<"workspaceMembers"> } =>
        r !== null,
      )
      .map(({ w, m }) => ({
        _id: w._id,
        _creationTime: w._creationTime,
        name: w.name,
        ownerUserId: w.ownerUserId,
        personal: w.personal,
        systemPrompt: w.systemPrompt,
        role: m.role,
      }));
    // Personal first, then alphabetical by name for stable UI ordering.
    rows.sort((a, b) => {
      if (a.personal !== b.personal) return a.personal ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return rows;
  },
});

// ─── Public query: members of a specific workspace ───────────────────

export const listMembers = query({
  args: { workspaceId: v.id("workspaces") },
  returns: v.array(memberShape),
  handler: async (ctx, { workspaceId }) => {
    // Any member can see the roster; only admins can change it. Cap
    // at 500 so a future large workspace can't blow up the query.
    await requireWorkspaceRole(ctx, workspaceId, "viewer");
    const memberships = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .take(500);
    return await Promise.all(
      memberships.map(async (m) => {
        const user = await ctx.db.get(m.userId);
        return {
          _id: m._id,
          userId: m.userId,
          role: m.role,
          email: user?.email ?? null,
          name: user?.name ?? null,
        };
      }),
    );
  },
});

// ─── Public mutation: create-personal (idempotent) ───────────────────

export const ensureMinePersonal = mutation({
  args: {},
  returns: v.id("workspaces"),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const ws = await ensurePersonalWorkspace(ctx, userId);
    return ws._id;
  },
});

// ─── Public mutation: set a member's role (admin only) ───────────────

export const setMemberRole = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    userId: v.id("users"),
    role: v.union(
      v.literal("viewer"),
      v.literal("editor"),
      v.literal("admin"),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { workspaceId, userId, role }) => {
    const { userId: callerId } = await requireWorkspaceRole(
      ctx,
      workspaceId,
      "admin",
    );
    // Guardrail: you can't demote yourself out of the last admin seat.
    // We enforce it by counting other admins; if there are none and
    // you're stepping down, refuse.
    if (userId === callerId && role !== "admin") {
      // Only need existence, not the full list — use .first() so we
      // don't scan every member of a large workspace to prove one
      // other admin exists.
      const otherAdmin = await ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .filter((q) =>
          q.and(
            q.eq(q.field("role"), "admin"),
            q.neq(q.field("userId"), callerId),
          ),
        )
        .first();
      if (otherAdmin === null) {
        throw new ConvexError("Cannot remove the last admin from the workspace");
      }
    }
    const target = await getMembership(ctx, workspaceId, userId);
    if (target === null) throw new ConvexError("Member not found");
    await ctx.db.patch(target._id, { role });
    return null;
  },
});

// ─── Public mutation: create a non-personal workspace ───────────────

export const createWorkspace = mutation({
  args: { name: v.string() },
  returns: v.id("workspaces"),
  handler: async (ctx, { name }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const trimmed = name.trim();
    if (trimmed.length === 0) throw new ConvexError("Workspace name required");
    if (trimmed.length > 80) {
      throw new ConvexError("Workspace name too long (max 80 chars)");
    }
    const workspaceId = await ctx.db.insert("workspaces", {
      name: trimmed,
      ownerUserId: userId,
      personal: false,
    });
    await ctx.db.insert("workspaceMembers", {
      workspaceId,
      userId,
      role: "admin",
    });
    return workspaceId;
  },
});

// ─── Public mutation: invite a user by email (admin only) ───────────

export const inviteByEmail = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    email: v.string(),
    role: v.union(
      v.literal("viewer"),
      v.literal("editor"),
      v.literal("admin"),
    ),
  },
  // Existing members get a role patch (`membershipId`); everyone else
  // gets a pending `workspaceInvitations` row (`invitationId`) they
  // must accept — nobody is added to a workspace without consent.
  returns: v.object({
    membershipId: v.optional(v.id("workspaceMembers")),
    invitationId: v.optional(v.id("workspaceInvitations")),
    updated: v.boolean(),
  }),
  handler: async (ctx, { workspaceId, email, role }) => {
    const { userId: callerId } = await requireWorkspaceRole(
      ctx,
      workspaceId,
      "admin",
    );
    const normalized = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      throw new ConvexError("Enter a valid email address.");
    }
    const target = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", normalized))
      .first();
    // If they're already a member, patch their role instead of
    // inserting a duplicate.
    const existing =
      target === null ? null : await getMembership(ctx, workspaceId, target._id);
    if (existing !== null) {
      await ctx.db.patch(existing._id, { role });
      return { membershipId: existing._id, updated: true };
    }
    // Phase 9.2: tell the admin now if the workspace is full; accept
    // re-checks since pending invites don't hold a seat.
    await assertSeatAvailable(ctx, workspaceId);
    const invitationId = await upsertWorkspaceInvitation(ctx, {
      workspaceId,
      email: normalized,
      role,
      invitedBy: callerId,
    });
    return { invitationId, updated: false };
  },
});

const INVITATION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/** Create or refresh the pending invitation for (workspace, email).
 *  Shared by `inviteByEmail` and `workspaceInvitations.invite`. */
export async function upsertWorkspaceInvitation(
  ctx: MutationCtx,
  args: {
    workspaceId: Id<"workspaces">;
    email: string;
    role: Role;
    invitedBy: Id<"users">;
  },
): Promise<Id<"workspaceInvitations">> {
  const prior = await ctx.db
    .query("workspaceInvitations")
    .withIndex("by_workspace_and_email", (q) =>
      q.eq("workspaceId", args.workspaceId).eq("email", args.email),
    )
    .first();
  const now = Date.now();
  const fields = {
    role: args.role,
    invitedBy: args.invitedBy,
    createdAt: now,
    expiresAt: now + INVITATION_TTL_MS,
  };
  if (prior !== null) {
    await ctx.db.patch(prior._id, fields);
    return prior._id;
  }
  return await ctx.db.insert("workspaceInvitations", {
    workspaceId: args.workspaceId,
    email: args.email,
    ...fields,
  });
}

// ─── Public mutation: remove a member (admin only) ──────────────────

export const removeMember = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    userId: v.id("users"),
  },
  returns: v.null(),
  handler: async (ctx, { workspaceId, userId }) => {
    const { userId: callerId } = await requireWorkspaceRole(
      ctx,
      workspaceId,
      "admin",
    );
    const target = await getMembership(ctx, workspaceId, userId);
    if (target === null) throw new ConvexError("Member not found");
    // Same last-admin guard as setMemberRole: refuse to remove the
    // only admin. Prevents accidental lockout.
    if (target.role === "admin") {
      const otherAdmin = await ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .filter((q) =>
          q.and(
            q.eq(q.field("role"), "admin"),
            q.neq(q.field("userId"), userId),
          ),
        )
        .first();
      if (otherAdmin === null) {
        throw new ConvexError("Cannot remove the last admin from the workspace");
      }
    }
    // Allowed to remove yourself unless you're the last admin.
    void callerId;
    await ctx.db.delete(target._id);
    return null;
  },
});

// ─── Public mutation: delete workspace + cascade ────────────────────

/**
 * Delete a workspace and everything in it. Refuses to delete personal
 * workspaces — those are the user's fallback and deleting one would
 * strand the user in a "no workspaces" state. Admin-only.
 */
export const deleteWorkspace = mutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.null(),
  handler: async (ctx, { workspaceId }) => {
    await requireWorkspaceRole(ctx, workspaceId, "admin");
    const ws = await ctx.db.get(workspaceId);
    if (ws === null) throw new ConvexError("Workspace not found");
    if (ws.personal) {
      throw new ConvexError("Personal workspaces can't be deleted");
    }
    const sub = await ctx.db
      .query("workspaceSubscriptions")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .first();
    if (
      sub?.snapSubscriptionId !== undefined &&
      sub.status !== "canceled" &&
      sub.status !== "incomplete_expired"
    ) {
      throw new ConvexError(
        "Cancel the workspace subscription first — deleting the workspace would leave it billing.",
      );
    }
    await startWorkspaceDeletion(ctx, ws);
    return null;
  },
});

/**
 * Delete the workspace row now (so it vanishes from every list and
 * the org-role path stops resolving), then sweep its children in
 * bounded batches: the first inline, the rest in scheduled
 * `cascadeDeleteWorkspace` transactions. No auth needed past this
 * point, so follow-up batches can't be locked out. Also used by
 * `privacy.deleteMyAccount` for personal workspaces.
 */
export async function startWorkspaceDeletion(
  ctx: MutationCtx,
  ws: Doc<"workspaces">,
): Promise<void> {
  await ctx.db.delete(ws._id);
  if (ws.organizationId !== undefined) {
    await incrementOrgWorkspaceCount(ctx, ws.organizationId, -1);
  }
  if (await deleteWorkspaceChildrenBatch(ctx, ws._id)) {
    await ctx.scheduler.runAfter(0, internal.workspaces.cascadeDeleteWorkspace, {
      workspaceId: ws._id,
    });
  }
}

export const cascadeDeleteWorkspace = internalMutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.null(),
  handler: async (ctx, { workspaceId }) => {
    if (await deleteWorkspaceChildrenBatch(ctx, workspaceId)) {
      await ctx.scheduler.runAfter(
        0,
        internal.workspaces.cascadeDeleteWorkspace,
        { workspaceId },
      );
    }
    return null;
  },
});

// ponytail: fixed row budget per transaction; switch to
// ctx.meta.getTransactionMetrics() if huge documents hit byte limits.
export const CASCADE_BATCH = 100;

/**
 * Deletes up to CASCADE_BATCH rows belonging to a (deleted) workspace.
 * Access-granting rows go first; children always before parents so a
 * partial run never orphans anything unreachable. Returns true while
 * work remains.
 */
async function deleteWorkspaceChildrenBatch(
  ctx: MutationCtx,
  workspaceId: Id<"workspaces">,
): Promise<boolean> {
  let budget = CASCADE_BATCH;
  // Returns true once the budget is spent (caller should stop).
  const drain = async (rows: Array<{ _id: Id<TableNames> }>) => {
    for (const r of rows) await ctx.db.delete(r._id);
    budget -= rows.length;
    return budget <= 0;
  };

  if (
    await drain(
      await ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .take(budget),
    )
  )
    return true;
  const links = await ctx.db
    .query("studentAssignments")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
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
    await drain(
      await ctx.db
        .query("workspaceInvitations")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .take(budget),
    )
  )
    return true;
  // deleteWorkspace refuses while a SNAP subscription is live, so
  // whatever row remains here is canceled/expired or an admin grant.
  if (
    await drain(
      await ctx.db
        .query("workspaceSubscriptions")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .take(budget),
    )
  )
    return true;
  // Workspace AI credits (paymentOrders stay as the purchase record).
  if (
    (await drain(
      await ctx.db
        .query("creditBalances")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .take(budget),
    )) ||
    (await drain(
      await ctx.db
        .query("creditLedger")
        .withIndex("by_workspace_and_createdAt", (q) =>
          q.eq("workspaceId", workspaceId),
        )
        .take(budget),
    ))
  )
    return true;

  // Academic projects + their children.
  const projects = await ctx.db
    .query("academicProjects")
    .withIndex("by_workspace_and_updated", (q) =>
      q.eq("workspaceId", workspaceId),
    )
    .take(budget);
  for (const p of projects) {
    if (
      (await drain(
        await ctx.db
          .query("claimEvidence")
          .withIndex("by_project", (q) => q.eq("projectId", p._id))
          .take(budget),
      )) ||
      (await drain(
        await ctx.db
          .query("outlineSections")
          .withIndex("by_project_and_order", (q) => q.eq("projectId", p._id))
          .take(budget),
      )) ||
      (await drain(
        await ctx.db
          .query("projectReviews")
          .withIndex("by_project", (q) => q.eq("projectId", p._id))
          .take(budget),
      )) ||
      (await drain([p]))
    )
      return true;
  }

  // Research sources, file chunks, files (+ storage blobs).
  if (
    await drain(
      await ctx.db
        .query("researchSources")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .take(budget),
    )
  )
    return true;
  if (
    await drain(
      await ctx.db
        .query("fileChunks")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .take(budget),
    )
  )
    return true;
  const files = await ctx.db
    .query("files")
    .withIndex("by_workspace_and_updated", (q) =>
      q.eq("workspaceId", workspaceId),
    )
    .take(budget);
  for (const f of files) {
    await ctx.storage.delete(f.storageId).catch(() => {
      /* best effort — blob may already be gone */
    });
  }
  if (await drain(files)) return true;

  // Documents + their versions, comment threads and inline images.
  const docs = await ctx.db
    .query("documents")
    .withIndex("by_workspace_and_updated", (q) =>
      q.eq("workspaceId", workspaceId),
    )
    .take(budget);
  for (const d of docs) {
    const images = await ctx.db
      .query("editorImages")
      .withIndex("by_document", (q) => q.eq("documentId", d._id))
      .take(budget);
    const exhausted = await drain(images);
    for (const img of images) {
      // Assignment templates share blobs across cloned docs — only
      // drop the blob once nothing references it.
      const stillUsed = await ctx.db
        .query("editorImages")
        .withIndex("by_storage", (q) => q.eq("storageId", img.storageId))
        .first();
      if (stillUsed === null) {
        await ctx.storage.delete(img.storageId).catch(() => {});
      }
    }
    if (exhausted) return true;
    if (
      (await drain(
        await ctx.db
          .query("versions")
          .withIndex("by_document", (q) => q.eq("documentId", d._id))
          .take(budget),
      )) ||
      (await drain(
        await ctx.db
          .query("commentThreads")
          .withIndex("by_document", (q) => q.eq("documentId", d._id))
          .take(budget),
      )) ||
      // Claim evidence goes with the workspace's sources (above).
      (await drain(
        await ctx.db
          .query("claims")
          .withIndex("by_document", (q) => q.eq("documentId", d._id))
          .take(budget),
      )) ||
      (await drain([d]))
    )
      return true;
  }
  return false;
}

// ─── Public mutation: update workspace-level AI instructions ────────

const WORKSPACE_SYSTEM_PROMPT_MAX = 2000;

export const updateSystemPrompt = mutation({
  args: {
    workspaceId: v.id("workspaces"),
    systemPrompt: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { workspaceId, systemPrompt }) => {
    await requireWorkspaceRole(ctx, workspaceId, "admin");
    const trimmed = systemPrompt.trim();
    if (trimmed.length > WORKSPACE_SYSTEM_PROMPT_MAX) {
      throw new ConvexError(
        `System prompt too long (${WORKSPACE_SYSTEM_PROMPT_MAX} chars max)`,
      );
    }
    // Store undefined when blanked so the context builder can cheaply
    // check "is there a workspace prompt?" via a single truthy test.
    await ctx.db.patch(workspaceId, {
      systemPrompt: trimmed.length === 0 ? undefined : trimmed,
    });
    return null;
  },
});

// ─── Internal helper for tests ───────────────────────────────────────

export { findPersonalWorkspace };

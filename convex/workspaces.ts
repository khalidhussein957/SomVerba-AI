import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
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
 *          faculty    → editor  (can create + edit under the org)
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
      const mapped = mapOrgRoleToWorkspaceRole(orgMembership.role);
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
      return "editor";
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
  if (userId === null) throw new Error("Not authenticated");
  const effective = await resolveEffectiveWorkspaceRole(
    ctx,
    workspaceId,
    userId,
  );
  if (effective === null) throw new Error("Not authorized");
  if (!roleAtLeast(effective.role, minimum)) {
    throw new Error(`Requires ${minimum} role`);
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
  if (created === null) throw new Error("Failed to create workspace");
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
  const firstOrphan = await ctx.db
    .query("documents")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .filter((q) => q.eq(q.field("workspaceId"), undefined))
    .first();
  if (firstOrphan === null) return;
  const orphans = await ctx.db
    .query("documents")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .filter((q) => q.eq(q.field("workspaceId"), undefined))
    .collect();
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
      .collect();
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
    if (userId === null) throw new Error("Not authenticated");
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
        throw new Error("Cannot remove the last admin from the workspace");
      }
    }
    const target = await getMembership(ctx, workspaceId, userId);
    if (target === null) throw new Error("Member not found");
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
    if (userId === null) throw new Error("Not authenticated");
    const trimmed = name.trim();
    if (trimmed.length === 0) throw new Error("Workspace name required");
    if (trimmed.length > 80) {
      throw new Error("Workspace name too long (max 80 chars)");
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
  returns: v.object({
    membershipId: v.id("workspaceMembers"),
    updated: v.boolean(),
  }),
  handler: async (ctx, { workspaceId, email, role }) => {
    const { userId: callerId } = await requireWorkspaceRole(
      ctx,
      workspaceId,
      "admin",
    );
    const normalized = email.trim().toLowerCase();
    if (normalized.length === 0) throw new Error("Email required");
    // Look up an existing user by email. This scans users.email —
    // users table is bounded (admins-only invitations at MVP) and
    // there's no `by_email` index yet, so cap the scan at 10k.
    const users = await ctx.db.query("users").take(10_000);
    const target = users.find((u) => u.email?.toLowerCase() === normalized);
    if (!target) {
      // Prefixed with `ERR_NO_ACCOUNT:` so the client can decide to
      // fall back to the pending-invitation flow without matching on
      // the human copy (which is a translator's problem to change).
      throw new Error(
        "ERR_NO_ACCOUNT: No account with that email. They need to sign up first.",
      );
    }
    // If they're already a member, patch their role instead of
    // inserting a duplicate — preserves the "no duplicate membership"
    // invariant even without a unique index.
    const existing = await getMembership(ctx, workspaceId, target._id);
    if (existing !== null) {
      await ctx.db.patch(existing._id, { role });
      return { membershipId: existing._id, updated: true };
    }
    // Phase 9.2: refuse when the workspace is at its plan seat cap.
    // Role patches above don't count against the cap — this is only
    // for genuinely new memberships.
    await assertSeatAvailable(ctx, workspaceId);
    const membershipId = await ctx.db.insert("workspaceMembers", {
      workspaceId,
      userId: target._id,
      role,
      invitedBy: callerId,
    });
    return { membershipId, updated: false };
  },
});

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
    if (target === null) throw new Error("Member not found");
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
        throw new Error("Cannot remove the last admin from the workspace");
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
 * Delete a workspace, its members, and every document (and each
 * document's version rows). Refuses to delete personal workspaces —
 * those are the user's fallback and deleting one would strand the
 * user in a "no workspaces" state. Admin-only.
 */
export const deleteWorkspace = mutation({
  args: { workspaceId: v.id("workspaces") },
  returns: v.null(),
  handler: async (ctx, { workspaceId }) => {
    await requireWorkspaceRole(ctx, workspaceId, "admin");
    const ws = await ctx.db.get(workspaceId);
    if (ws === null) throw new Error("Workspace not found");
    if (ws.personal) {
      throw new Error("Personal workspaces can't be deleted");
    }
    // Delete every document in the workspace, plus each doc's
    // versions. Take a bounded slice so a runaway workspace can't
    // hit the mutation's function-limit ceiling; a follow-up call
    // will finish the tail if needed.
    const docs = await ctx.db
      .query("documents")
      .withIndex("by_workspace_and_updated", (q) =>
        q.eq("workspaceId", workspaceId),
      )
      .take(500);
    for (const d of docs) {
      const versions = await ctx.db
        .query("versions")
        .withIndex("by_document", (q) => q.eq("documentId", d._id))
        .collect();
      for (const v of versions) await ctx.db.delete(v._id);
      await ctx.db.delete(d._id);
    }
    // Delete every membership row.
    const memberships = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .take(500);
    for (const m of memberships) await ctx.db.delete(m._id);
    // Sweep any pending invitations so they don't linger in the
    // invitee's inbox pointing at a dead workspace.
    const invites = await ctx.db
      .query("workspaceInvitations")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .take(500);
    for (const inv of invites) await ctx.db.delete(inv._id);
    await ctx.db.delete(workspaceId);
    return null;
  },
});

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
      throw new Error(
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

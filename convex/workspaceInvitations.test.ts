/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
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

async function createWorkspaceForOwner(
  t: ReturnType<typeof setupTest>,
  ownerEmail: string,
  workspaceName: string,
) {
  const owner = await t.run(async (ctx) =>
    ctx.db.insert("users", { email: ownerEmail }),
  );
  const asOwner = t.withIdentity({ subject: owner, issuer: "test" });
  await asOwner.mutation(api.documents.create, {});
  const workspaces = await asOwner.query(api.workspaces.listMine, {});
  const wsId = await asOwner.mutation(api.workspaces.createWorkspace, {
    name: workspaceName,
  });
  // Return the newly-created team workspace, not the personal one.
  void workspaces;
  return { owner, asOwner, wsId };
}

describe("workspaceInvitations", () => {
  test("invite → accept flow adds the member with the invited role", async () => {
    const t = setupTest();
    const { asOwner, wsId } = await createWorkspaceForOwner(
      t,
      "owner-inv@example.com",
      "Team A",
    );
    const invitee = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "invitee@example.com" }),
    );
    const invitationId = await asOwner.mutation(
      api.workspaceInvitations.invite,
      { workspaceId: wsId, email: "invitee@example.com", role: "editor" },
    );

    const asInvitee = t.withIdentity({ subject: invitee, issuer: "test" });
    const joinedId = await asInvitee.mutation(
      api.workspaceInvitations.accept,
      { invitationId },
    );
    expect(joinedId).toBe(wsId);
    // Invitation row is consumed.
    const listed = await asOwner.query(
      api.workspaceInvitations.listForWorkspace,
      { workspaceId: wsId, now: Date.now() },
    );
    expect(listed).toHaveLength(0);
    // Membership landed.
    const workspaces = await asInvitee.query(api.workspaces.listMine, {});
    const joined = workspaces.find((w) => w._id === wsId);
    expect(joined?.role).toBe("editor");
  });

  test("invite is case-insensitive on the email column", async () => {
    const t = setupTest();
    const { asOwner, wsId } = await createWorkspaceForOwner(
      t,
      "owner-case@example.com",
      "Team B",
    );
    const invitee = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "Case.User@Example.com" }),
    );
    await asOwner.mutation(api.workspaceInvitations.invite, {
      workspaceId: wsId,
      email: "CASE.USER@example.COM",
      role: "viewer",
    });
    const asInvitee = t.withIdentity({ subject: invitee, issuer: "test" });
    const mine = await asInvitee.query(api.workspaceInvitations.listMine, {
      now: Date.now(),
    });
    expect(mine).toHaveLength(1);
    expect(mine[0].workspaceId).toBe(wsId);
  });

  test("re-invite of same email upserts (patches role + expiry)", async () => {
    const t = setupTest();
    const { asOwner, wsId } = await createWorkspaceForOwner(
      t,
      "owner-reup@example.com",
      "Team C",
    );
    const first = await asOwner.mutation(api.workspaceInvitations.invite, {
      workspaceId: wsId,
      email: "reup@example.com",
      role: "viewer",
    });
    const second = await asOwner.mutation(api.workspaceInvitations.invite, {
      workspaceId: wsId,
      email: "reup@example.com",
      role: "admin",
    });
    expect(second).toBe(first);
    const listed = await asOwner.query(
      api.workspaceInvitations.listForWorkspace,
      { workspaceId: wsId, now: Date.now() },
    );
    expect(listed).toHaveLength(1);
    expect(listed[0].role).toBe("admin");
  });

  test("accept refuses when the invitee's account email doesn't match", async () => {
    const t = setupTest();
    const { asOwner, wsId } = await createWorkspaceForOwner(
      t,
      "owner-mismatch@example.com",
      "Team D",
    );
    const invitationId = await asOwner.mutation(
      api.workspaceInvitations.invite,
      { workspaceId: wsId, email: "target@example.com", role: "editor" },
    );
    const otherUser = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "someone-else@example.com" }),
    );
    const asOther = t.withIdentity({ subject: otherUser, issuer: "test" });
    await expect(
      asOther.mutation(api.workspaceInvitations.accept, { invitationId }),
    ).rejects.toThrow(/different email/i);
  });

  test("expired invitation refuses on accept and is hidden from listMine", async () => {
    const t = setupTest();
    const { wsId } = await createWorkspaceForOwner(
      t,
      "owner-expiry@example.com",
      "Team E",
    );
    const invitee = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "late@example.com" }),
    );
    // Insert directly to force an already-expired row.
    const owner = await t.run(async (ctx) =>
      ctx.db
        .query("users")
        .filter((q) => q.eq(q.field("email"), "owner-expiry@example.com"))
        .first(),
    );
    const invitationId = await t.run(async (ctx) =>
      ctx.db.insert("workspaceInvitations", {
        workspaceId: wsId,
        email: "late@example.com",
        role: "editor",
        invitedBy: owner!._id,
        createdAt: Date.now() - 60_000,
        expiresAt: Date.now() - 1_000,
      }),
    );
    const asInvitee = t.withIdentity({ subject: invitee, issuer: "test" });
    const mine = await asInvitee.query(api.workspaceInvitations.listMine, {
      now: Date.now(),
    });
    expect(mine).toHaveLength(0);
    await expect(
      asInvitee.mutation(api.workspaceInvitations.accept, { invitationId }),
    ).rejects.toThrow(/expired/i);
  });

  test("deleteWorkspace sweeps pending invitations", async () => {
    const t = setupTest();
    const { asOwner, wsId } = await createWorkspaceForOwner(
      t,
      "owner-cascade@example.com",
      "Team F",
    );
    await asOwner.mutation(api.workspaceInvitations.invite, {
      workspaceId: wsId,
      email: "orphan@example.com",
      role: "editor",
    });
    await asOwner.mutation(api.workspaces.deleteWorkspace, {
      workspaceId: wsId,
    });
    // The invitation row should be gone; there's no listForWorkspace
    // to call any more (workspace deleted), so read the table directly.
    const remaining = await t.run(async (ctx) =>
      ctx.db
        .query("workspaceInvitations")
        .filter((q) => q.eq(q.field("workspaceId"), wsId))
        .collect(),
    );
    expect(remaining).toHaveLength(0);
  });

  test("sweepExpired cron deletes only past-expiry rows", async () => {
    const t = setupTest();
    const { asOwner, wsId } = await createWorkspaceForOwner(
      t,
      "owner-sweep@example.com",
      "Team G",
    );
    // A live invite (default 30-day TTL).
    await asOwner.mutation(api.workspaceInvitations.invite, {
      workspaceId: wsId,
      email: "live@example.com",
      role: "viewer",
    });
    // An expired one inserted directly.
    const owner = await t.run(async (ctx) =>
      ctx.db
        .query("users")
        .filter((q) => q.eq(q.field("email"), "owner-sweep@example.com"))
        .first(),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("workspaceInvitations", {
        workspaceId: wsId,
        email: "dead@example.com",
        role: "viewer",
        invitedBy: owner!._id,
        createdAt: Date.now() - 60_000,
        expiresAt: Date.now() - 1_000,
      }),
    );
    const deleted = await t.mutation(
      internal.workspaceInvitations.sweepExpired,
      {},
    );
    expect(deleted).toBe(1);
    const remaining = await asOwner.query(
      api.workspaceInvitations.listForWorkspace,
      { workspaceId: wsId, now: Date.now() },
    );
    expect(remaining).toHaveLength(1);
    expect(remaining[0].email).toBe("live@example.com");
  });
});

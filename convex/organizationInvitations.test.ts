/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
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
  return t;
}

async function makeUser(t: ReturnType<typeof setupTest>, email: string) {
  const userId = await t.run(async (ctx) =>
    ctx.db.insert("users", { email }),
  );
  return { userId, as: t.withIdentity({ subject: userId, issuer: "test" }) };
}

async function makeAdminOrg(t: ReturnType<typeof setupTest>, email: string) {
  const user = await makeUser(t, email);
  const orgId = await user.as.mutation(
    api.organizations.createOrganization,
    { name: "Test Org" },
  );
  return { ...user, orgId };
}

describe("organizationInvitations", () => {
  test("invite → accept adds the invitee with the picked role + bumps memberCount", async () => {
    const t = setupTest();
    const alice = await makeAdminOrg(t, "org-inv-a@example.com");
    const invitationId = await alice.as.mutation(
      api.organizationInvitations.invite,
      {
        organizationId: alice.orgId,
        email: "future-member@example.com",
        role: "faculty",
      },
    );
    // Invitee shows up after signing up.
    const bob = await makeUser(t, "future-member@example.com");
    const orgId = await bob.as.mutation(api.organizationInvitations.accept, {
      invitationId,
    });
    expect(orgId).toBe(alice.orgId);
    const mine = await bob.as.query(api.organizations.listMine, {});
    expect(mine).toHaveLength(1);
    expect(mine[0].role).toBe("faculty");
    // memberCount was 1 (creator) + 1 = 2.
    expect(mine[0].memberCount).toBe(2);
    // Invitation row is consumed.
    const remaining = await alice.as.query(
      api.organizationInvitations.listForOrganization,
      { organizationId: alice.orgId, now: Date.now() },
    );
    expect(remaining).toHaveLength(0);
  });

  test("re-invite of same email upserts (patches role + expiry)", async () => {
    const t = setupTest();
    const alice = await makeAdminOrg(t, "org-inv-reup@example.com");
    const first = await alice.as.mutation(api.organizationInvitations.invite, {
      organizationId: alice.orgId,
      email: "future@example.com",
      role: "student",
    });
    const second = await alice.as.mutation(
      api.organizationInvitations.invite,
      {
        organizationId: alice.orgId,
        email: "future@example.com",
        role: "faculty",
      },
    );
    expect(second).toBe(first);
    const list = await alice.as.query(
      api.organizationInvitations.listForOrganization,
      { organizationId: alice.orgId, now: Date.now() },
    );
    expect(list).toHaveLength(1);
    expect(list[0].role).toBe("faculty");
  });

  test("invite refuses when the target is already a member", async () => {
    const t = setupTest();
    const alice = await makeAdminOrg(t, "org-inv-dup@example.com");
    const bob = await makeUser(t, "already@example.com");
    await alice.as.mutation(api.organizations.inviteMember, {
      organizationId: alice.orgId,
      email: "already@example.com",
      role: "student",
    });
    void bob;
    await expect(
      alice.as.mutation(api.organizationInvitations.invite, {
        organizationId: alice.orgId,
        email: "already@example.com",
        role: "faculty",
      }),
    ).rejects.toThrow(/already an organization member/i);
  });

  test("accept refuses when email doesn't match the invitation", async () => {
    const t = setupTest();
    const alice = await makeAdminOrg(t, "org-inv-mm@example.com");
    const invitationId = await alice.as.mutation(
      api.organizationInvitations.invite,
      {
        organizationId: alice.orgId,
        email: "intended@example.com",
        role: "student",
      },
    );
    const other = await makeUser(t, "other-person@example.com");
    await expect(
      other.as.mutation(api.organizationInvitations.accept, {
        invitationId,
      }),
    ).rejects.toThrow(/different email/i);
  });

  test("expired invitation hidden from listMine + refused on accept", async () => {
    const t = setupTest();
    const alice = await makeAdminOrg(t, "org-inv-exp@example.com");
    const invitee = await makeUser(t, "late@example.com");
    // Insert directly as expired.
    const invitationId = await t.run(async (ctx) =>
      ctx.db.insert("organizationInvitations", {
        organizationId: alice.orgId,
        email: "late@example.com",
        role: "student",
        invitedBy: alice.userId,
        createdAt: Date.now() - 60_000,
        expiresAt: Date.now() - 1_000,
      }),
    );
    const mine = await invitee.as.query(api.organizationInvitations.listMine, {
      now: Date.now(),
    });
    expect(mine).toHaveLength(0);
    await expect(
      invitee.as.mutation(api.organizationInvitations.accept, {
        invitationId,
      }),
    ).rejects.toThrow(/expired/i);
  });

  test("deleteOrganization sweeps pending invitations", async () => {
    const t = setupTest();
    const alice = await makeAdminOrg(t, "org-inv-cas@example.com");
    await alice.as.mutation(api.organizationInvitations.invite, {
      organizationId: alice.orgId,
      email: "orphan@example.com",
      role: "student",
    });
    await alice.as.mutation(api.organizations.deleteOrganization, {
      organizationId: alice.orgId,
    });
    const remaining = await t.run(async (ctx) =>
      ctx.db
        .query("organizationInvitations")
        .filter((q) => q.eq(q.field("organizationId"), alice.orgId))
        .collect(),
    );
    expect(remaining).toHaveLength(0);
  });

  test("sweepExpired cron deletes only past-expiry rows", async () => {
    const t = setupTest();
    const alice = await makeAdminOrg(t, "org-inv-sw@example.com");
    await alice.as.mutation(api.organizationInvitations.invite, {
      organizationId: alice.orgId,
      email: "live@example.com",
      role: "student",
    });
    await t.run(async (ctx) =>
      ctx.db.insert("organizationInvitations", {
        organizationId: alice.orgId,
        email: "dead@example.com",
        role: "student",
        invitedBy: alice.userId,
        createdAt: Date.now() - 60_000,
        expiresAt: Date.now() - 1_000,
      }),
    );
    const deleted = await t.mutation(
      internal.organizationInvitations.sweepExpired,
      {},
    );
    expect(deleted).toBe(1);
    const remaining = await alice.as.query(
      api.organizationInvitations.listForOrganization,
      { organizationId: alice.orgId, now: Date.now() },
    );
    expect(remaining).toHaveLength(1);
    expect(remaining[0].email).toBe("live@example.com");
  });
});

describe("organizationInvitations — review-fix hardening", () => {
  test("non-orgAdmin can't invite (RBAC coverage)", async () => {
    const t = setupTest();
    const alice = await makeAdminOrg(t, "adm-rbac@example.com");
    const bob = await makeUser(t, "fac-rbac@example.com");
    await alice.as.mutation(api.organizations.inviteMember, {
      organizationId: alice.orgId,
      email: "fac-rbac@example.com",
      role: "faculty",
    });
    await expect(
      bob.as.mutation(api.organizationInvitations.invite, {
        organizationId: alice.orgId,
        email: "new@example.com",
        role: "student",
      }),
    ).rejects.toThrow(/orgAdmin/i);
  });

  test("accept is idempotent + memberCount not double-bumped", async () => {
    const t = setupTest();
    const alice = await makeAdminOrg(t, "adm-idem@example.com");
    const invitationId = await alice.as.mutation(
      api.organizationInvitations.invite,
      {
        organizationId: alice.orgId,
        email: "future-idem@example.com",
        role: "student",
      },
    );
    const bob = await makeUser(t, "future-idem@example.com");
    await bob.as.mutation(api.organizationInvitations.accept, {
      invitationId,
    });
    // Insert a second pending invitation directly (same person,
    // same org) — accept must NOT double-bump memberCount.
    const secondId = await t.run(async (ctx) =>
      ctx.db.insert("organizationInvitations", {
        organizationId: alice.orgId,
        email: "future-idem@example.com",
        role: "faculty",
        invitedBy: alice.userId,
        createdAt: Date.now(),
        expiresAt: Date.now() + 30 * 24 * 3600_000,
      }),
    );
    await bob.as.mutation(api.organizationInvitations.accept, {
      invitationId: secondId,
    });
    const mine = await bob.as.query(api.organizations.listMine, {});
    // 2 members: alice + bob.
    expect(mine[0].memberCount).toBe(2);
  });

  test("decline on someone else's invite returns null silently", async () => {
    const t = setupTest();
    const alice = await makeAdminOrg(t, "adm-dec@example.com");
    const invitationId = await alice.as.mutation(
      api.organizationInvitations.invite,
      {
        organizationId: alice.orgId,
        email: "intended-dec@example.com",
        role: "student",
      },
    );
    const other = await makeUser(t, "different-account@example.com");
    // No throw + no delete — the invitation should still exist.
    await other.as.mutation(api.organizationInvitations.decline, {
      invitationId,
    });
    const stillThere = await t.run(async (ctx) => ctx.db.get(invitationId));
    expect(stillThere).not.toBeNull();
  });

  test("revoke on a non-existent invitation returns null (idempotent)", async () => {
    const t = setupTest();
    const alice = await makeAdminOrg(t, "adm-rev@example.com");
    // Insert then delete directly to get a stale id.
    const invitationId = await t.run(async (ctx) =>
      ctx.db.insert("organizationInvitations", {
        organizationId: alice.orgId,
        email: "gone@example.com",
        role: "student",
        invitedBy: alice.userId,
        createdAt: Date.now(),
        expiresAt: Date.now() + 30 * 24 * 3600_000,
      }),
    );
    await t.run(async (ctx) => ctx.db.delete(invitationId));
    // Second revoke on the now-missing id should not throw.
    await alice.as.mutation(api.organizationInvitations.revoke, {
      invitationId,
    });
  });

  test("sweepExpired also nukes rows pointing at deleted orgs", async () => {
    const t = setupTest();
    const alice = await makeAdminOrg(t, "adm-orphan@example.com");
    // Insert a live (unexpired) invite, then delete the org
    // directly so the invitation is orphaned.
    const orphanId = await t.run(async (ctx) =>
      ctx.db.insert("organizationInvitations", {
        organizationId: alice.orgId,
        email: "orphan-target@example.com",
        role: "student",
        invitedBy: alice.userId,
        createdAt: Date.now(),
        expiresAt: Date.now() + 30 * 24 * 3600_000,
      }),
    );
    // Bypass deleteOrganization's cascade so we can prove the
    // sweeper cleans up orphans on its own.
    await t.run(async (ctx) => ctx.db.delete(alice.orgId));
    const deleted = await t.mutation(
      internal.organizationInvitations.sweepExpired,
      {},
    );
    expect(deleted).toBeGreaterThanOrEqual(1);
    const stillThere = await t.run(async (ctx) => ctx.db.get(orphanId));
    expect(stillThere).toBeNull();
  });
});

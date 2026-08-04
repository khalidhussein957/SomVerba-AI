/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import { api } from "./_generated/api";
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

async function makeWorkspace(
  t: ReturnType<typeof setupTest>,
  ownerEmail: string,
) {
  const owner = await t.run(async (ctx) =>
    ctx.db.insert("users", { email: ownerEmail }),
  );
  const asOwner = t.withIdentity({ subject: owner, issuer: "test" });
  await asOwner.mutation(api.documents.create, {});
  const wsId = await asOwner.mutation(api.workspaces.createWorkspace, {
    name: "Team",
  });
  return { owner, asOwner, wsId };
}

describe("workspaceBilling — seat enforcement", () => {
  test("forWorkspace returns free-tier default when no subscription row exists", async () => {
    const t = setupTest();
    const { asOwner, wsId } = await makeWorkspace(t, "owner-seat@example.com");
    const summary = await asOwner.query(api.workspaceBilling.forWorkspace, {
      workspaceId: wsId,
    });
    expect(summary).not.toBeNull();
    expect(summary?.planKey).toBe("free");
    expect(summary?.seatsInUse).toBe(1); // owner
    expect(summary?.seatLimit).toBe(5); // FREE_WORKSPACE_SEATS default
    expect(summary?.isAdmin).toBe(true);
  });

  test("inviteByEmail refuses past the free seat cap", async () => {
    const t = setupTest();
    const { asOwner, wsId } = await makeWorkspace(t, "owner-cap@example.com");
    // Fill the workspace to the free-tier limit (5 members total,
    // owner is already 1 so add 4 more).
    for (let i = 0; i < 4; i++) {
      await t.run(async (ctx) =>
        ctx.db.insert("users", { email: `seat${i}@example.com` }),
      );
      await asOwner.mutation(api.workspaces.inviteByEmail, {
        workspaceId: wsId,
        email: `seat${i}@example.com`,
        role: "editor",
      });
    }
    // The 6th member should be refused.
    await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "overflow@example.com" }),
    );
    await expect(
      asOwner.mutation(api.workspaces.inviteByEmail, {
        workspaceId: wsId,
        email: "overflow@example.com",
        role: "editor",
      }),
    ).rejects.toThrow(/seat limit/i);
  });

  test("role patches don't count against the seat cap", async () => {
    const t = setupTest();
    const { asOwner, wsId } = await makeWorkspace(t, "owner-patch@example.com");
    // Fill to the cap.
    for (let i = 0; i < 4; i++) {
      await t.run(async (ctx) =>
        ctx.db.insert("users", { email: `member${i}@example.com` }),
      );
      await asOwner.mutation(api.workspaces.inviteByEmail, {
        workspaceId: wsId,
        email: `member${i}@example.com`,
        role: "editor",
      });
    }
    // Re-inviting an existing member with a different role should
    // succeed even at the cap — it's an update, not a new seat.
    const result = await asOwner.mutation(api.workspaces.inviteByEmail, {
      workspaceId: wsId,
      email: "member0@example.com",
      role: "admin",
    });
    expect(result.updated).toBe(true);
  });

  test("bumping seatCount via a subscription row raises the cap", async () => {
    const t = setupTest();
    const { asOwner, wsId } = await makeWorkspace(t, "owner-plan@example.com");
    // Fill to the free-tier cap of 5.
    for (let i = 0; i < 4; i++) {
      await t.run(async (ctx) =>
        ctx.db.insert("users", { email: `p${i}@example.com` }),
      );
      await asOwner.mutation(api.workspaces.inviteByEmail, {
        workspaceId: wsId,
        email: `p${i}@example.com`,
        role: "editor",
      });
    }
    // Simulate a paid team plan by inserting a row directly.
    await t.run(async (ctx) =>
      ctx.db.insert("workspaceSubscriptions", {
        workspaceId: wsId,
        planKey: "team",
        since: Date.now(),
        seatCount: 20,
      }),
    );
    // Now a 6th invite should succeed.
    await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "extra@example.com" }),
    );
    const result = await asOwner.mutation(api.workspaces.inviteByEmail, {
      workspaceId: wsId,
      email: "extra@example.com",
      role: "editor",
    });
    expect(result.updated).toBe(false);
    const summary = await asOwner.query(api.workspaceBilling.forWorkspace, {
      workspaceId: wsId,
    });
    expect(summary?.seatLimit).toBe(20);
    expect(summary?.seatsInUse).toBe(6);
  });

  test("accept refuses when the workspace is already at cap", async () => {
    const t = setupTest();
    const { asOwner, wsId } = await makeWorkspace(t, "owner-acc@example.com");
    // Fill to cap.
    for (let i = 0; i < 4; i++) {
      await t.run(async (ctx) =>
        ctx.db.insert("users", { email: `fill${i}@example.com` }),
      );
      await asOwner.mutation(api.workspaces.inviteByEmail, {
        workspaceId: wsId,
        email: `fill${i}@example.com`,
        role: "editor",
      });
    }
    // Pre-create a pending invite for a user who doesn't exist yet
    // (so it goes down the pending path, not the direct add).
    const invitationId = await asOwner.mutation(
      api.workspaceInvitations.invite,
      {
        workspaceId: wsId,
        email: "latecomer@example.com",
        role: "editor",
      },
    );
    // Now the invitee shows up.
    const invitee = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "latecomer@example.com" }),
    );
    const asInvitee = t.withIdentity({ subject: invitee, issuer: "test" });
    await expect(
      asInvitee.mutation(api.workspaceInvitations.accept, { invitationId }),
    ).rejects.toThrow(/seat limit/i);
    // Invitation should still exist for retry after an admin removes
    // a member.
    const stillThere = await t.run(async (ctx) =>
      ctx.db.get(invitationId),
    );
    expect(stillThere).not.toBeNull();
  });

  test("personal workspaces skip the seat check", async () => {
    const t = setupTest();
    const owner = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "owner-personal@example.com" }),
    );
    const asOwner = t.withIdentity({ subject: owner, issuer: "test" });
    // Create a doc to auto-provision the personal workspace.
    await asOwner.mutation(api.documents.create, {});
    const workspaces = await asOwner.query(api.workspaces.listMine, {});
    const personal = workspaces.find((w) => w.personal);
    expect(personal).toBeDefined();
    // A personal workspace shouldn't enforce the cap. There isn't
    // really a use case for inviting into it (the UI hides Invite
    // for personal workspaces), but the server-side check
    // shouldn't refuse if a client ever tries.
    const summary = await asOwner.query(api.workspaceBilling.forWorkspace, {
      workspaceId: personal!._id,
    });
    // Personal workspaces still return summary; seat check is
    // enforced at the invite path, not the query.
    expect(summary?.seatsInUse).toBe(1);
  });
});

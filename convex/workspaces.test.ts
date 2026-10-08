/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test, vi } from "vitest";
import prosemirrorSync from "@convex-dev/prosemirror-sync/test";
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
  prosemirrorSync.register(t);
  return t;
}

describe("workspaces — personal provisioning", () => {
  test("creating a doc auto-creates the personal workspace + admin membership", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-ws@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const docId = await asAlice.mutation(api.documents.create, {});
    const workspaces = await asAlice.query(api.workspaces.listMine, {});
    expect(workspaces).toHaveLength(1);
    expect(workspaces[0].personal).toBe(true);
    expect(workspaces[0].role).toBe("admin");
    const doc = await asAlice.query(api.documents.get, { id: docId });
    expect(doc?.workspaceId).toBe(workspaces[0]._id);
    expect(doc?.role).toBe("admin");
  });

  test("ensureMinePersonal is idempotent", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-ws2@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const first = await asAlice.mutation(api.workspaces.ensureMinePersonal, {});
    const second = await asAlice.mutation(api.workspaces.ensureMinePersonal, {});
    expect(first).toBe(second);
  });

  test("legacy documents get backfilled on personal workspace creation", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-ws3@example.com" }),
    );
    // Simulate a pre-Phase-3 document by inserting directly with no
    // workspaceId — the equivalent of an old row.
    const legacyDocId = await t.run(async (ctx) =>
      ctx.db.insert("documents", {
        userId: alice,
        title: "Old draft",
        contentJson: JSON.stringify({ type: "doc", content: [] }),
        updatedAt: Date.now(),
      }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    await asAlice.mutation(api.workspaces.ensureMinePersonal, {});
    const doc = await asAlice.query(api.documents.get, { id: legacyDocId });
    expect(doc).not.toBeNull();
    expect(doc?.workspaceId).toBeDefined();
  });
});

describe("workspaces — RBAC on documents", () => {
  test("non-member can't read or write a doc from another workspace", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-rbac@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-rbac@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });
    const docId = await asAlice.mutation(api.documents.create, {
      title: "Private",
    });
    // Bob has no membership in Alice's workspace.
    expect(await asBob.query(api.documents.get, { id: docId })).toBeNull();
    await expect(
      asBob.mutation(api.documents.updateContent, {
        id: docId,
        title: "hijack",
      }),
    ).rejects.toThrow(/authorized/);
  });

  test("viewer can read but not update", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-view@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-view@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });
    const docId = await asAlice.mutation(api.documents.create, {});
    const [ws] = await asAlice.query(api.workspaces.listMine, {});
    // Manually seed Bob as a viewer in Alice's workspace.
    await t.run(async (ctx) =>
      ctx.db.insert("workspaceMembers", {
        workspaceId: ws._id,
        userId: bob,
        role: "viewer",
      }),
    );
    const doc = await asBob.query(api.documents.get, { id: docId });
    expect(doc?.role).toBe("viewer");
    await expect(
      asBob.mutation(api.documents.updateContent, {
        id: docId,
        title: "no",
      }),
    ).rejects.toThrow(/editor role/);
  });

  test("editor can update but can't demote themselves out of admin", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-editor@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-editor@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });
    const docId = await asAlice.mutation(api.documents.create, {});
    const [ws] = await asAlice.query(api.workspaces.listMine, {});
    await t.run(async (ctx) =>
      ctx.db.insert("workspaceMembers", {
        workspaceId: ws._id,
        userId: bob,
        role: "editor",
      }),
    );
    // Editor can update.
    await asBob.mutation(api.documents.updateContent, {
      id: docId,
      title: "Bob edited this",
    });
    // Bob (editor) can't touch member roles.
    await expect(
      asBob.mutation(api.workspaces.setMemberRole, {
        workspaceId: ws._id,
        userId: alice,
        role: "editor",
      }),
    ).rejects.toThrow(/admin role/);
    // Alice (admin) can't demote herself since there's no other admin.
    await expect(
      asAlice.mutation(api.workspaces.setMemberRole, {
        workspaceId: ws._id,
        userId: alice,
        role: "editor",
      }),
    ).rejects.toThrow(/last admin/);
  });

  test("parallel ensureMinePersonal converges on a single workspace", async () => {
    // Convex OCC serializes concurrent writes: two racing calls should
    // land on the same personal workspace, with exactly one admin
    // membership row.
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-race@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const [a, b] = await Promise.all([
      asAlice.mutation(api.workspaces.ensureMinePersonal, {}),
      asAlice.mutation(api.workspaces.ensureMinePersonal, {}),
    ]);
    expect(a).toBe(b);
    const workspaces = await t.run(async (ctx) =>
      ctx.db
        .query("workspaces")
        .withIndex("by_owner", (q) => q.eq("ownerUserId", alice))
        .collect(),
    );
    expect(workspaces).toHaveLength(1);
    const memberships = await t.run(async (ctx) =>
      ctx.db
        .query("workspaceMembers")
        .withIndex("by_user", (q) => q.eq("userId", alice))
        .collect(),
    );
    expect(memberships).toHaveLength(1);
    expect(memberships[0].role).toBe("admin");
  });

  test("create doc with explicit workspaceId enforces editor role", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-explicit@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-explicit@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });
    // Alice creates a team workspace and adds Bob as viewer.
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Team",
    });
    await t.run(async (ctx) =>
      ctx.db.insert("workspaceMembers", {
        workspaceId: wsId,
        userId: bob,
        role: "viewer",
      }),
    );
    // Alice can create in her team workspace.
    const aliceDoc = await asAlice.mutation(api.documents.create, {
      workspaceId: wsId,
      title: "team doc",
    });
    expect(aliceDoc).toBeDefined();
    // Bob (viewer) can't create in the same workspace.
    await expect(
      asBob.mutation(api.documents.create, {
        workspaceId: wsId,
        title: "bob's attempt",
      }),
    ).rejects.toThrow(/editor role/);
  });

  test("inviteByEmail only invites; membership needs the invitee's accept", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-invite@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-invite@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Squad",
    });
    // First invite: pending invitation, no membership yet.
    const first = await asAlice.mutation(api.workspaces.inviteByEmail, {
      workspaceId: wsId,
      email: "bob-invite@example.com",
      role: "editor",
    });
    expect(first.updated).toBe(false);
    expect(first.invitationId).toBeDefined();
    expect(first.membershipId).toBeUndefined();
    expect(await asBob.query(api.workspaces.listMine, {})).toHaveLength(0);
    // Bob accepts through the existing invitations flow.
    await asBob.mutation(api.workspaceInvitations.accept, {
      invitationId: first.invitationId!,
    });
    // Second invite (same person, different role): patches, doesn't
    // duplicate the row.
    const second = await asAlice.mutation(api.workspaces.inviteByEmail, {
      workspaceId: wsId,
      email: "BOB-INVITE@example.com",
      role: "admin",
    });
    expect(second.updated).toBe(true);
    // Only one membership row for Bob.
    const bobMemberships = await t.run(async (ctx) =>
      ctx.db
        .query("workspaceMembers")
        .withIndex("by_user", (q) => q.eq("userId", bob))
        .collect(),
    );
    expect(bobMemberships).toHaveLength(1);
    expect(bobMemberships[0]._id).toBe(second.membershipId);
    expect(bobMemberships[0].role).toBe("admin");
  });

  test("removeMember drops the row; refuses to remove last admin", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-remove@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-remove@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Crew",
    });
    const { invitationId } = await asAlice.mutation(
      api.workspaces.inviteByEmail,
      { workspaceId: wsId, email: "bob-remove@example.com", role: "editor" },
    );
    await t
      .withIdentity({ subject: bob, issuer: "test" })
      .mutation(api.workspaceInvitations.accept, {
        invitationId: invitationId!,
      });
    await asAlice.mutation(api.workspaces.removeMember, {
      workspaceId: wsId,
      userId: bob,
    });
    const members = await asAlice.query(api.workspaces.listMembers, {
      workspaceId: wsId,
    });
    expect(members).toHaveLength(1);
    // Removing Alice (last admin) is blocked.
    await expect(
      asAlice.mutation(api.workspaces.removeMember, {
        workspaceId: wsId,
        userId: alice,
      }),
    ).rejects.toThrow(/last admin/);
  });

  test("deleteWorkspace cascades docs + versions + members; refuses personal", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-delete@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Doomed",
    });
    const docId = await asAlice.mutation(api.documents.create, {
      workspaceId: wsId,
    });
    await asAlice.mutation(api.versions.createSnapshot, { documentId: docId });
    await t.run(async (ctx) => {
      await ctx.db.insert("creditBalances", { workspaceId: wsId, balance: 5 });
      await ctx.db.insert("creditLedger", {
        workspaceId: wsId,
        actorUserId: alice,
        delta: 5,
        reason: "purchase",
        createdAt: Date.now(),
      });
    });
    await asAlice.mutation(api.workspaces.deleteWorkspace, {
      workspaceId: wsId,
    });
    const remainingCredits = await t.run(async (ctx) => [
      ...(await ctx.db.query("creditBalances").collect()),
      ...(await ctx.db.query("creditLedger").collect()),
    ]);
    expect(remainingCredits).toHaveLength(0);
    const remainingDocs = await t.run(async (ctx) =>
      ctx.db
        .query("documents")
        .withIndex("by_workspace_and_updated", (q) => q.eq("workspaceId", wsId))
        .collect(),
    );
    expect(remainingDocs).toHaveLength(0);
    const remainingVersions = await t.run(async (ctx) =>
      ctx.db.query("versions").collect(),
    );
    expect(remainingVersions).toHaveLength(0);
    const remainingMembers = await t.run(async (ctx) =>
      ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", wsId))
        .collect(),
    );
    expect(remainingMembers).toHaveLength(0);
    // Personal workspaces can't be deleted. The refusal is a ConvexError
    // carrying the text, so production clients see it (not "Server Error").
    const personalId = await asAlice.mutation(
      api.workspaces.ensureMinePersonal,
      {},
    );
    await expect(
      asAlice.mutation(api.workspaces.deleteWorkspace, {
        workspaceId: personalId,
      }),
    ).rejects.toMatchObject({ data: expect.stringMatching(/personal/i) });
  });

  test("deleteWorkspace sweeps >1 batch of children via scheduled continuations", async () => {
    vi.useFakeTimers();
    try {
      const t = setupTest();
      const alice = await t.run(async (ctx) =>
        ctx.db.insert("users", { email: "alice-bigdel@example.com" }),
      );
      const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
      const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
        name: "Big",
      });
      // 150 docs x 2 versions + a project with sections: well past one
      // CASCADE_BATCH, so the tail must run in scheduled batches.
      const projectId = await t.run(async (ctx) => {
        for (let i = 0; i < 150; i++) {
          const documentId = await ctx.db.insert("documents", {
            userId: alice,
            workspaceId: wsId,
            title: `d${i}`,
            contentJson: "{}",
            updatedAt: i,
          });
          for (let j = 0; j < 2; j++) {
            await ctx.db.insert("versions", {
              documentId,
              userId: alice,
              title: "v",
              contentJson: "{}",
              source: "manual",
            });
          }
        }
        const projectId = await ctx.db.insert("academicProjects", {
          workspaceId: wsId,
          userId: alice,
          title: "P",
          status: "draft",
          updatedAt: 0,
        });
        for (let i = 0; i < 5; i++) {
          await ctx.db.insert("outlineSections", {
            projectId,
            workspaceId: wsId,
            order: i,
            title: "s",
            status: "outline",
            updatedAt: 0,
          });
        }
        return projectId;
      });
      await asAlice.mutation(api.workspaces.deleteWorkspace, {
        workspaceId: wsId,
      });
      // Workspace row + access are gone immediately.
      expect(await t.run(async (ctx) => ctx.db.get(wsId))).toBeNull();
      expect(
        (await asAlice.query(api.workspaces.listMine, {})).some(
          (w) => w._id === wsId,
        ),
      ).toBe(false);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      const counts = await t.run(async (ctx) => ({
        docs: (await ctx.db.query("documents").collect()).length,
        versions: (await ctx.db.query("versions").collect()).length,
        sections: (await ctx.db.query("outlineSections").collect()).length,
        project: await ctx.db.get(projectId),
        members: (
          await ctx.db
            .query("workspaceMembers")
            .withIndex("by_workspace", (q) => q.eq("workspaceId", wsId))
            .collect()
        ).length,
      }));
      expect(counts).toEqual({
        docs: 0,
        versions: 0,
        sections: 0,
        project: null,
        members: 0,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  test("versions.list requires membership; restore requires editor", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-vers@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-vers@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });
    const docId = await asAlice.mutation(api.documents.create, {});
    const [ws] = await asAlice.query(api.workspaces.listMine, {});
    const versionId = await asAlice.mutation(api.versions.createSnapshot, {
      documentId: docId,
    });

    // Non-member: reject.
    await expect(
      asBob.query(api.versions.list, { documentId: docId }),
    ).rejects.toThrow(/authorized/);

    // Add Bob as a viewer: list works, restore does not.
    await t.run(async (ctx) =>
      ctx.db.insert("workspaceMembers", {
        workspaceId: ws._id,
        userId: bob,
        role: "viewer",
      }),
    );
    const versions = await asBob.query(api.versions.list, {
      documentId: docId,
    });
    expect(versions).toHaveLength(1);
    await expect(
      asBob.mutation(api.versions.restore, { versionId }),
    ).rejects.toThrow(/editor role/);
  });
});

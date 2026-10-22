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

async function makeUser(t: ReturnType<typeof setupTest>, email: string) {
  const userId = await t.run(async (ctx) =>
    ctx.db.insert("users", { email }),
  );
  return { userId, as: t.withIdentity({ subject: userId, issuer: "test" }) };
}

test("export excludes shared content after access is revoked, but keeps personal and legacy documents", async () => {
  const t = setupTest();
  const owner = await makeUser(t, "export-owner@example.com");
  const writer = await makeUser(t, "export-writer@example.com");
  const workspaceId = await owner.as.mutation(api.workspaces.createWorkspace, { name: "Team" });
  await t.run(async (ctx) => {
    await ctx.db.insert("workspaceMembers", { workspaceId, userId: writer.userId, role: "editor" });
  });
  const sharedId = await writer.as.mutation(api.documents.create, { workspaceId, title: "Team draft" });
  const personalId = await writer.as.mutation(api.documents.create, { title: "Personal" });
  const legacyId = await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob(["source"]));
    await ctx.db.insert("files", {
      workspaceId, userId: writer.userId, storageId, name: "Team source",
      contentType: "application/pdf", size: 6, processingStatus: "done", updatedAt: 1,
    });
    await ctx.db.insert("academicProjects", {
      workspaceId, userId: writer.userId, title: "Team project", status: "draft", updatedAt: 1,
    });
    return await ctx.db.insert("documents", {
      userId: writer.userId, title: "Legacy", contentJson: "{}", updatedAt: 1,
    });
  });
  const before = await writer.as.query(api.privacy.exportMyData, {});
  expect(before?.documents.map((d) => d._id)).toContain(sharedId);
  expect(before?.files).toHaveLength(1);
  expect(before?.academicProjects).toHaveLength(1);

  await owner.as.mutation(api.workspaces.removeMember, { workspaceId, userId: writer.userId });
  await owner.as.mutation(api.documents.updateContent, { id: sharedId, contentJson: "Confidential new edits" });
  expect(await writer.as.query(api.documents.get, { id: sharedId })).toBeNull();
  const after = await writer.as.query(api.privacy.exportMyData, {});
  expect(after?.documents.map((d) => d._id).sort()).toEqual([personalId, legacyId].sort());
  expect(after?.files).toEqual([]);
  expect(after?.academicProjects).toEqual([]);
});

describe("privacy.deleteMyAccount", () => {
  test("a student who owns an assignment workspace can delete their account", async () => {
    const t = setupTest();
    const prof = await makeUser(t, "prof-del@example.com");
    const orgId = await prof.as.mutation(api.organizations.createOrganization, {
      name: "Uni",
    });
    const assignmentId = await prof.as.mutation(
      api.assignments.createAssignment,
      { organizationId: orgId, title: "Essay" },
    );
    const stu = await makeUser(t, "stu-del@example.com");
    const { invitationId } = await prof.as.mutation(
      api.assignments.addStudent,
      { assignmentId, email: "stu-del@example.com" },
    );
    const { workspaceId } = await stu.as.mutation(
      api.organizations.acceptInvitation,
      { invitationId: invitationId! },
    );
    await stu.as.mutation(api.privacy.deleteMyAccount, {
      emailConfirmation: "stu-del@example.com",
    });
    const after = await t.run(async (ctx) => ({
      user: await ctx.db.get(stu.userId),
      ws: await ctx.db.get(workspaceId!),
      links: await ctx.db.query("studentAssignments").collect(),
      orgMembers: await ctx.db.query("organizationMembers").collect(),
      assignment: await ctx.db.get(assignmentId),
      org: await ctx.db.get(orgId),
    }));
    expect(after.user).toBeNull();
    // Submission workspace handed to the assignment owner, name scrubbed.
    expect(after.ws?.ownerUserId).toBe(prof.userId);
    expect(after.ws?.name).not.toContain("stu-del");
    expect(after.links).toHaveLength(0);
    expect(after.orgMembers.map((m) => m.userId)).toEqual([prof.userId]);
    expect(after.assignment?.studentCount).toBe(0);
    expect(after.org?.memberCount).toBe(1);
  });

  test("keeps documents the user wrote in someone else's shared workspace", async () => {
    const t = setupTest();
    const owner = await makeUser(t, "owner-shared@example.com");
    const leaver = await makeUser(t, "leaver@example.com");
    const wsId = await owner.as.mutation(api.workspaces.createWorkspace, {
      name: "Team",
    });
    await t.run(async (ctx) =>
      ctx.db.insert("workspaceMembers", {
        workspaceId: wsId,
        userId: leaver.userId,
        role: "editor",
      }),
    );
    const sharedDoc = await leaver.as.mutation(api.documents.create, {
      workspaceId: wsId,
      title: "Team notes",
    });
    const personalDoc = await leaver.as.mutation(api.documents.create, {
      title: "Mine",
    });
    await leaver.as.mutation(api.privacy.deleteMyAccount, {
      emailConfirmation: "leaver@example.com",
    });
    const after = await t.run(async (ctx) => ({
      user: await ctx.db.get(leaver.userId),
      shared: await ctx.db.get(sharedDoc),
      personal: await ctx.db.get(personalDoc),
      memberships: await ctx.db
        .query("workspaceMembers")
        .withIndex("by_user", (q) => q.eq("userId", leaver.userId))
        .collect(),
    }));
    expect(after.user).toBeNull();
    expect(after.shared).not.toBeNull();
    expect(after.personal).toBeNull();
    expect(after.memberships).toHaveLength(0);
  });

  test("refuses when the caller is an org's last admin", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "last-admin@example.com");
    await alice.as.mutation(api.organizations.createOrganization, {
      name: "Solo",
    });
    await expect(
      alice.as.mutation(api.privacy.deleteMyAccount, {
        emailConfirmation: "last-admin@example.com",
      }),
    ).rejects.toThrow(/last admin/i);
  });

  test("large accounts finish in scheduled batches, auth state first", async () => {
    vi.useFakeTimers();
    try {
      const t = setupTest();
      const alice = await makeUser(t, "big-acct@example.com");
      await alice.as.mutation(api.documents.create, { title: "d" });
      await t.run(async (ctx) => {
        await ctx.db.insert("authSessions", {
          userId: alice.userId,
          expirationTime: Date.now() + 1000,
        });
        await ctx.db.insert("authAccounts", {
          userId: alice.userId,
          provider: "password",
          providerAccountId: "big-acct@example.com",
        });
        for (let i = 0; i < 450; i++) {
          await ctx.db.insert("aiRequests", {
            userId: alice.userId,
            feature: "rewrite",
            model: "m",
            inputTokens: 1,
            outputTokens: 1,
            latencyMs: 1,
            status: "success",
          });
        }
      });
      await alice.as.mutation(api.privacy.deleteMyAccount, {
        emailConfirmation: "big-acct@example.com",
      });
      // First batch already signed the user out everywhere.
      const mid = await t.run(async (ctx) => ({
        sessions: (await ctx.db.query("authSessions").collect()).length,
        accounts: (await ctx.db.query("authAccounts").collect()).length,
      }));
      expect(mid).toEqual({ sessions: 0, accounts: 0 });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      const after = await t.run(async (ctx) => ({
        user: await ctx.db.get(alice.userId),
        ai: (await ctx.db.query("aiRequests").collect()).length,
        docs: (await ctx.db.query("documents").collect()).length,
        workspaces: (await ctx.db.query("workspaces").collect()).length,
      }));
      expect(after).toEqual({ user: null, ai: 0, docs: 0, workspaces: 0 });
    } finally {
      vi.useRealTimers();
    }
  });
});

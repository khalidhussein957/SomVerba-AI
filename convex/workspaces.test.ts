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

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

describe("documents.list", () => {
  test("returns [] silently for unauthenticated callers", async () => {
    // Silent auth avoids a crash during the sign-out transition — the
    // Convex client keeps the subscription open until the dashboard
    // unmounts, and the auth cookie clears first.
    const t = setupTest();
    expect(await t.query(api.documents.list, {})).toEqual([]);
  });

  test("returns only the caller's documents", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });

    await asAlice.mutation(api.documents.create, { title: "Alice's draft" });
    await asBob.mutation(api.documents.create, { title: "Bob's memo" });

    const aliceDocs = await asAlice.query(api.documents.list, {});
    const bobDocs = await asBob.query(api.documents.list, {});
    expect(aliceDocs).toHaveLength(1);
    expect(aliceDocs[0].title).toBe("Alice's draft");
    expect(bobDocs).toHaveLength(1);
    expect(bobDocs[0].title).toBe("Bob's memo");
  });
});

describe("documents.get", () => {
  test("returns null (not throws) for another user's document", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice2@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob2@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });

    const docId = await asAlice.mutation(api.documents.create, {});
    const asBobResult = await asBob.query(api.documents.get, { id: docId });
    expect(asBobResult).toBeNull();

    const asAliceResult = await asAlice.query(api.documents.get, { id: docId });
    expect(asAliceResult).not.toBeNull();
    expect(asAliceResult?._id).toBe(docId);
  });
});

describe("documents.updateContent + remove", () => {
  test("owner can update; non-owner cannot", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice3@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob3@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });

    const docId = await asAlice.mutation(api.documents.create, {});
    await asAlice.mutation(api.documents.updateContent, {
      id: docId,
      title: "Renamed",
    });
    const updated = await asAlice.query(api.documents.get, { id: docId });
    expect(updated?.title).toBe("Renamed");

    await expect(
      asBob.mutation(api.documents.updateContent, {
        id: docId,
        title: "Hijacked",
      }),
    ).rejects.toThrow(/authorized/);

    await expect(
      asBob.mutation(api.documents.remove, { id: docId }),
    ).rejects.toThrow(/authorized/);

    await asAlice.mutation(api.documents.remove, { id: docId });
    const gone = await asAlice.query(api.documents.get, { id: docId });
    expect(gone).toBeNull();
  });

  test("empty title falls back to 'Untitled'", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice4@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const docId = await asAlice.mutation(api.documents.create, {
      title: "   ",
    });
    const doc = await asAlice.query(api.documents.get, { id: docId });
    expect(doc?.title).toBe("Untitled");
  });
});

describe("faculty scope (org role composition)", () => {
  test("faculty A can't read a workspace from faculty B's assignment; B can edit it", async () => {
    const t = setupTest();
    const seeded = await t.run(async (ctx) => {
      const facultyA = await ctx.db.insert("users", { email: "fa@uni.edu" });
      const facultyB = await ctx.db.insert("users", { email: "fb@uni.edu" });
      const student = await ctx.db.insert("users", { email: "st@uni.edu" });
      const organizationId = await ctx.db.insert("organizations", {
        name: "Uni",
        createdBy: facultyB,
      });
      for (const userId of [facultyA, facultyB]) {
        await ctx.db.insert("organizationMembers", {
          organizationId,
          userId,
          role: "faculty",
        });
      }
      const workspaceId = await ctx.db.insert("workspaces", {
        name: "Student WS",
        ownerUserId: student,
        personal: false,
        organizationId,
      });
      const assignmentId = await ctx.db.insert("assignments", {
        organizationId,
        ownerUserId: facultyB,
        title: "B's essay",
        createdAt: Date.now(),
      });
      await ctx.db.insert("studentAssignments", {
        assignmentId,
        organizationId,
        studentUserId: student,
        workspaceId,
        status: "assigned",
      });
      const documentId = await ctx.db.insert("documents", {
        userId: student,
        workspaceId,
        title: "Draft",
        contentJson: JSON.stringify({ type: "doc", content: [] }),
        updatedAt: Date.now(),
      });
      return { facultyA, facultyB, documentId };
    });
    const asA = t.withIdentity({ subject: seeded.facultyA, issuer: "test" });
    const asB = t.withIdentity({ subject: seeded.facultyB, issuer: "test" });

    expect(await asA.query(api.documents.get, { id: seeded.documentId })).toBeNull();
    await expect(
      asA.query(api.versions.list, { documentId: seeded.documentId }),
    ).rejects.toThrow(/Not authorized/);

    const asOwner = await asB.query(api.documents.get, { id: seeded.documentId });
    expect(asOwner?.role).toBe("editor");
  });
});

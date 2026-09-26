/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import prosemirrorSync from "@convex-dev/prosemirror-sync/test";
import presence from "@convex-dev/presence/test";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import { api, components } from "./_generated/api";
import schema from "./schema";

const appModules = import.meta.glob("./**/*.ts");
const rateLimiterModules = import.meta.glob(
  "../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts",
);

function setupTest() {
  const t = convexTest(schema, appModules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateLimiterModules);
  prosemirrorSync.register(t);
  presence.register(t);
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

describe("documents.listForWorkspace", () => {
  test("pages newest edit first and is member-gated", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-pages@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-pages@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });
    for (const title of ["a", "b", "c"]) {
      await asAlice.mutation(api.documents.create, { title });
    }
    const workspaceId = (await asAlice.query(api.documents.list, {}))[0]
      .workspaceId!;
    const first = await asAlice.query(api.documents.listForWorkspace, {
      workspaceId,
      paginationOpts: { numItems: 2, cursor: null },
    });
    expect(first.page.map((d) => d.title)).toEqual(["c", "b"]);
    const rest = await asAlice.query(api.documents.listForWorkspace, {
      workspaceId,
      paginationOpts: { numItems: 2, cursor: first.continueCursor },
    });
    expect(rest.page.map((d) => d.title)).toEqual(["a"]);
    expect(rest.isDone).toBe(true);
    await expect(
      asBob.query(api.documents.listForWorkspace, {
        workspaceId,
        paginationOpts: { numItems: 2, cursor: null },
      }),
    ).rejects.toThrow();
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

describe("real-time sync (collab)", () => {
  test("editors write, viewers read, outsiders neither; snapshots update the doc", async () => {
    const t = setupTest();
    const user = async (email: string) => {
      const id = await t.run((ctx) => ctx.db.insert("users", { email }));
      return { id, as: t.withIdentity({ subject: id, issuer: "test" }) };
    };
    const alice = await user("alice@example.com");
    const bob = await user("bob@example.com");
    const eve = await user("eve@example.com");
    const id = await alice.as.mutation(api.documents.create, {});
    const doc = await t.run((ctx) => ctx.db.get(id));
    await t.run((ctx) =>
      ctx.db.insert("workspaceMembers", {
        workspaceId: doc!.workspaceId!,
        userId: bob.id,
        role: "viewer",
      }),
    );
    const content = JSON.stringify({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }],
    });

    await alice.as.mutation(api.collab.submitSnapshot, { id, version: 1, content });
    expect((await t.run((ctx) => ctx.db.get(id)))!.contentJson).toBe(content);

    expect(await bob.as.query(api.collab.latestVersion, { id })).toBe(1);
    await expect(
      bob.as.mutation(api.collab.submitSnapshot, { id, version: 2, content }),
    ).rejects.toThrow();
    await expect(eve.as.query(api.collab.latestVersion, { id })).rejects.toThrow();

    // Deleting the document drops its synced copy too.
    await alice.as.mutation(api.documents.remove, { id });
    await t.finishAllScheduledFunctions(() => {});
    expect(
      await t.run((ctx) =>
        ctx.runQuery(components.prosemirrorSync.lib.latestVersion, { id }),
      ),
    ).toBeNull();
  });
});

describe("presence", () => {
  test("members see each other in a doc's room; outsiders are rejected", async () => {
    const t = setupTest();
    const user = async (email: string, name?: string) => {
      const id = await t.run((ctx) => ctx.db.insert("users", { email, name }));
      return { id, as: t.withIdentity({ subject: id, issuer: "test" }) };
    };
    const alice = await user("alice@example.com", "Alice");
    const bob = await user("bob@example.com");
    const eve = await user("eve@example.com");
    const id = await alice.as.mutation(api.documents.create, {});
    const doc = await t.run((ctx) => ctx.db.get(id));
    await t.run((ctx) =>
      ctx.db.insert("workspaceMembers", {
        workspaceId: doc!.workspaceId!,
        userId: bob.id,
        role: "viewer",
      }),
    );
    // The client's userId is ignored: the server uses the caller's.
    const beat = { roomId: id, userId: "spoofed", interval: 10000 };
    await alice.as.mutation(api.presence.heartbeat, { ...beat, sessionId: "a" });
    const { roomToken } = await bob.as.mutation(api.presence.heartbeat, {
      ...beat,
      sessionId: "b",
    });

    const seenByBob = await bob.as.query(api.presence.list, { roomToken });
    expect(seenByBob.map((p) => [p.userId, p.name])).toEqual([[alice.id, "Alice"]]);
    const seenByAlice = await alice.as.query(api.presence.list, { roomToken });
    expect(seenByAlice.map((p) => [p.userId, p.name])).toEqual([[bob.id, "Collaborator"]]);

    await expect(
      eve.as.mutation(api.presence.heartbeat, { ...beat, sessionId: "e" }),
    ).rejects.toThrow();
    // Silent for outsiders so a revoked editor tab doesn't crash.
    expect(await eve.as.query(api.presence.list, { roomToken })).toEqual([]);
  });

  test("cursors: members write their own and see others' (names, no emails)", async () => {
    const t = setupTest();
    const user = async (email: string, name?: string) => {
      const id = await t.run((ctx) => ctx.db.insert("users", { email, name }));
      return { id, as: t.withIdentity({ subject: id, issuer: "test" }) };
    };
    const alice = await user("alice@example.com", "Alice");
    const bob = await user("bob@example.com");
    const eve = await user("eve@example.com");
    const documentId = await alice.as.mutation(api.documents.create, {});
    const doc = await t.run((ctx) => ctx.db.get(documentId));
    await t.run((ctx) =>
      ctx.db.insert("workspaceMembers", {
        workspaceId: doc!.workspaceId!,
        userId: bob.id,
        role: "viewer",
      }),
    );
    const beat = { roomId: documentId, userId: "x", interval: 10000 };
    await alice.as.mutation(api.presence.heartbeat, { ...beat, sessionId: "a" });
    await bob.as.mutation(api.presence.heartbeat, { ...beat, sessionId: "b" });

    const pos = { documentId, anchor: 3, head: 5, version: 1 };
    await alice.as.mutation(api.presence.setCursor, pos);
    await alice.as.mutation(api.presence.setCursor, { ...pos, head: 7 }); // overwrites
    await bob.as.mutation(api.presence.setCursor, pos); // viewers may broadcast

    const seenByBob = await bob.as.query(api.presence.cursors, { documentId });
    expect(seenByBob).toEqual([
      { userId: alice.id, name: "Alice", anchor: 3, head: 7, version: 1 },
    ]);
    const seenByAlice = await alice.as.query(api.presence.cursors, { documentId });
    expect(seenByAlice.map((c) => [c.userId, c.name])).toEqual([[bob.id, "Collaborator"]]);
    expect(JSON.stringify([seenByBob, seenByAlice])).not.toContain("@");

    await expect(eve.as.mutation(api.presence.setCursor, pos)).rejects.toThrow();
    expect(await eve.as.query(api.presence.cursors, { documentId })).toEqual([]);
  });
});

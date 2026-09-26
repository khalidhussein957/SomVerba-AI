/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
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

describe("versions", () => {
  test("createSnapshot + list returns the manual save", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-v@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const docId = await asAlice.mutation(api.documents.create, {
      title: "Draft",
    });
    await asAlice.mutation(api.versions.createSnapshot, {
      documentId: docId,
      label: "checkpoint one",
    });
    const versions = await asAlice.query(api.versions.list, {
      documentId: docId,
    });
    expect(versions).toHaveLength(1);
    expect(versions[0].source).toBe("manual");
    expect(versions[0].label).toBe("checkpoint one");
  });

  test("non-owner cannot list, snapshot, or restore", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-v2@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-v@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });
    const docId = await asAlice.mutation(api.documents.create, {});
    const versionId = await asAlice.mutation(api.versions.createSnapshot, {
      documentId: docId,
    });
    await expect(
      asBob.query(api.versions.list, { documentId: docId }),
    ).rejects.toThrow(/authorized|not found/i);
    await expect(
      asBob.mutation(api.versions.createSnapshot, { documentId: docId }),
    ).rejects.toThrow(/authorized|not found/i);
    await expect(
      asBob.mutation(api.versions.restore, { versionId }),
    ).rejects.toThrow(/authorized|not found/i);
  });

  test("restore rewinds title + content and leaves a checkpoint", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-v3@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const docId = await asAlice.mutation(api.documents.create, {
      title: "v1 title",
    });
    // Snapshot v1, then rewrite to v2.
    const v1 = await asAlice.mutation(api.versions.createSnapshot, {
      documentId: docId,
    });
    await asAlice.mutation(api.documents.updateContent, {
      id: docId,
      title: "v2 title",
      contentJson: JSON.stringify({ type: "doc", content: [] }),
    });
    const beforeRestore = await asAlice.query(api.documents.get, { id: docId });
    expect(beforeRestore?.title).toBe("v2 title");

    await asAlice.mutation(api.versions.restore, { versionId: v1 });
    const afterRestore = await asAlice.query(api.documents.get, { id: docId });
    expect(afterRestore?.title).toBe("v1 title");

    // A restore-checkpoint should now exist capturing the v2 state.
    const versions = await asAlice.query(api.versions.list, {
      documentId: docId,
    });
    const checkpoints = versions.filter(
      (v) => v.source === "restore-checkpoint",
    );
    expect(checkpoints).toHaveLength(1);
    expect(checkpoints[0].title).toBe("v2 title");
  });

  test("autosnapshot skips when the doc is still the empty starter", async () => {
    // First edit on a fresh doc should NOT create an auto snapshot of
    // the empty state — otherwise "Version 1" always restores the user
    // to a blank page.
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-v-empty@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const docId = await asAlice.mutation(api.documents.create, {});
    await asAlice.mutation(api.documents.updateContent, {
      id: docId,
      contentJson: JSON.stringify({
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "hi" }] }],
      }),
    });
    const versions = await asAlice.query(api.versions.list, {
      documentId: docId,
    });
    // Expect zero: the pre-edit state was empty and we skip it.
    expect(versions).toHaveLength(0);
  });

  test("deleting a document also deletes its versions", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-v4@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const docId = await asAlice.mutation(api.documents.create, {});
    await asAlice.mutation(api.versions.createSnapshot, {
      documentId: docId,
    });
    await asAlice.mutation(api.versions.createSnapshot, {
      documentId: docId,
    });
    await asAlice.mutation(api.documents.remove, { id: docId });
    // Query the raw table directly since the doc is gone (list() would
    // reject on the deleted document lookup).
    const remaining = await t.run(async (ctx) =>
      ctx.db.query("versions").collect(),
    );
    expect(remaining.filter((v) => v.documentId === docId)).toHaveLength(0);
  });
});

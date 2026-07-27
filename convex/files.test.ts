/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import { api } from "./_generated/api";
import schema from "./schema";
import type { Id } from "./_generated/dataModel";

const appModules = import.meta.glob("./**/*.ts");
const rateLimiterModules = import.meta.glob(
  "../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts",
);

function setupTest() {
  const t = convexTest(schema, appModules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateLimiterModules);
  return t;
}

// Helper: get a storage id we can plug into saveUpload without an
// actual upload. convex-test's storage.store returns a real id.
async function stashBytes(
  t: ReturnType<typeof setupTest>,
  body: string,
): Promise<Id<"_storage">> {
  return await t.run(async (ctx) => {
    return await ctx.storage.store(new Blob([body]));
  });
}

describe("files.saveUpload — validation gates", () => {
  test("rejects unsupported content types", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-files@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Files WS",
    });
    const storageId = await stashBytes(t, "not a pdf");
    await expect(
      asAlice.mutation(api.files.saveUpload, {
        workspaceId: wsId,
        storageId,
        name: "hack.exe",
        contentType: "application/x-msdownload",
        size: 100,
      }),
    ).rejects.toThrow(/Unsupported file type/);
  });

  test("rejects files over the size cap", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-files2@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Files WS",
    });
    const storageId = await stashBytes(t, "%PDF-x");
    await expect(
      asAlice.mutation(api.files.saveUpload, {
        workspaceId: wsId,
        storageId,
        name: "big.pdf",
        contentType: "application/pdf",
        // 20 MB, well past the 10 MB cap.
        size: 20 * 1024 * 1024,
      }),
    ).rejects.toThrow(/too large/i);
  });

  test("non-editor can't upload", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-files3@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-files@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });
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
    const storageId = await stashBytes(t, "%PDF-x");
    await expect(
      asBob.mutation(api.files.generateUploadUrl, { workspaceId: wsId }),
    ).rejects.toThrow(/editor role/);
    // saveUpload path also rejects.
    await expect(
      asBob.mutation(api.files.saveUpload, {
        workspaceId: wsId,
        storageId,
        name: "note.pdf",
        contentType: "application/pdf",
        size: 100,
      }),
    ).rejects.toThrow(/editor role/);
  });

  test("valid upload lands the file row in `pending`", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-files4@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Files WS",
    });
    const storageId = await stashBytes(t, "%PDF-fake");
    const fileId = await asAlice.mutation(api.files.saveUpload, {
      workspaceId: wsId,
      storageId,
      name: "note.pdf",
      contentType: "application/pdf",
      size: 100,
    });
    const files = await asAlice.query(api.files.listForWorkspace, {
      workspaceId: wsId,
    });
    const found = files.find((f) => f._id === fileId);
    expect(found?.processingStatus).toBe("pending");
    expect(found?.name).toBe("note.pdf");
  });
});

describe("files.remove — cascade", () => {
  test("removes chunks, sources, and the file row atomically", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-cascade@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Cascade WS",
    });
    const storageId = await stashBytes(t, "%PDF-fake");
    const fileId = await asAlice.mutation(api.files.saveUpload, {
      workspaceId: wsId,
      storageId,
      name: "cascade.pdf",
      contentType: "application/pdf",
      size: 100,
    });
    // Seed a source + chunks pointing at this file (bypassing the
    // extractor, which requires real bytes).
    const sourceId = await t.run(async (ctx) =>
      ctx.db.insert("researchSources", {
        workspaceId: wsId,
        userId: alice,
        title: "cascade.pdf",
        content: "preview",
        fileId,
        origin: "upload",
        updatedAt: Date.now(),
      }),
    );
    await t.run(async (ctx) => {
      await ctx.db.insert("fileChunks", {
        fileId,
        workspaceId: wsId,
        sourceId,
        chunkIndex: 0,
        content: "chunk 0",
      });
      await ctx.db.insert("fileChunks", {
        fileId,
        workspaceId: wsId,
        sourceId,
        chunkIndex: 1,
        content: "chunk 1",
      });
    });
    await asAlice.mutation(api.files.remove, { fileId });
    const filesLeft = await asAlice.query(api.files.listForWorkspace, {
      workspaceId: wsId,
    });
    expect(filesLeft.find((f) => f._id === fileId)).toBeUndefined();
    const sourcesLeft = await t.run(async (ctx) =>
      ctx.db
        .query("researchSources")
        .withIndex("by_file", (q) => q.eq("fileId", fileId))
        .collect(),
    );
    expect(sourcesLeft).toHaveLength(0);
    const chunksLeft = await t.run(async (ctx) =>
      ctx.db
        .query("fileChunks")
        .withIndex("by_file_and_chunk", (q) => q.eq("fileId", fileId))
        .collect(),
    );
    expect(chunksLeft).toHaveLength(0);
  });
});

describe("files.retryProcessing", () => {
  test("resets a failed file to pending and clears leftover chunks", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-retry@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Retry WS",
    });
    const storageId = await stashBytes(t, "%PDF-fake");
    const fileId = await asAlice.mutation(api.files.saveUpload, {
      workspaceId: wsId,
      storageId,
      name: "retry.pdf",
      contentType: "application/pdf",
      size: 100,
    });
    // Simulate a previous failed run leaving a chunk behind.
    await t.run(async (ctx) => {
      await ctx.db.patch(fileId, {
        processingStatus: "failed",
        errorMessage: "boom",
      });
      const sid = await ctx.db.insert("researchSources", {
        workspaceId: wsId,
        userId: alice,
        title: "retry.pdf",
        content: "half-done",
        fileId,
        origin: "upload",
        updatedAt: Date.now(),
      });
      await ctx.db.insert("fileChunks", {
        fileId,
        workspaceId: wsId,
        sourceId: sid,
        chunkIndex: 0,
        content: "stale",
      });
    });
    await asAlice.mutation(api.files.retryProcessing, { fileId });
    const files = await asAlice.query(api.files.listForWorkspace, {
      workspaceId: wsId,
    });
    const found = files.find((f) => f._id === fileId);
    expect(found?.processingStatus).toBe("pending");
    expect(found?.errorMessage).toBeUndefined();
    const chunksLeft = await t.run(async (ctx) =>
      ctx.db.query("fileChunks").collect(),
    );
    expect(chunksLeft).toHaveLength(0);
  });

  test("refuses to retry while a run is in progress", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-retry2@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Retry WS 2",
    });
    const storageId = await stashBytes(t, "%PDF-fake");
    const fileId = await asAlice.mutation(api.files.saveUpload, {
      workspaceId: wsId,
      storageId,
      name: "busy.pdf",
      contentType: "application/pdf",
      size: 100,
    });
    await t.run(async (ctx) =>
      ctx.db.patch(fileId, { processingStatus: "processing" }),
    );
    await expect(
      asAlice.mutation(api.files.retryProcessing, { fileId }),
    ).rejects.toThrow(/Already processing/);
  });
});

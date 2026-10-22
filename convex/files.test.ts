/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import prosemirrorSync from "@convex-dev/prosemirror-sync/test";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import type { Id } from "./_generated/dataModel";

const appModules = import.meta.glob("./**/*.ts");
const rateLimiterModules = import.meta.glob(
  "../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts",
);

test.each(["before start", "during extraction", "after insertion"])("deleting a file %s leaves no extracted text", async (when) => {
  const t = setupTest();
  const { userId, workspaceId, fileId } = await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { email: "delete-race@example.com" });
    const workspaceId = await ctx.db.insert("workspaces", { name: "Files", ownerUserId: userId, personal: false });
    await ctx.db.insert("workspaceMembers", { workspaceId, userId, role: "admin" });
    const storageId = await ctx.storage.store(new Blob(["%PDF-fake"]));
    const fileId = await ctx.db.insert("files", {
      userId, workspaceId, storageId, name: "source.pdf", contentType: "application/pdf",
      size: 9, processingStatus: "pending", updatedAt: 1,
    });
    return { userId, workspaceId, fileId };
  });
  const asUser = t.withIdentity({ subject: userId, issuer: "test" });
  const extracted = { fileId, workspaceId, userId, title: "Source", chunks: ["Private extracted text"] };
  if (when !== "before start") {
    expect(await t.mutation(internal.files.markProcessing, { fileId })).toBe(true);
    expect(await t.mutation(internal.files.markProcessing, { fileId })).toBe(false);
  }
  if (when === "after insertion") {
    expect(await t.mutation(internal.files.insertExtractedSources, extracted)).toBe(1);
  }
  await asUser.mutation(api.files.remove, { fileId });
  expect(await t.mutation(internal.files.markProcessing, { fileId })).toBe(false);
  expect(await t.mutation(internal.files.insertExtractedSources, extracted)).toBe(0);
  await t.mutation(internal.files.markProcessed, { fileId, extractedChars: 22, sourceCount: 1 });
  await t.mutation(internal.files.markFailed, { fileId, errorMessage: "Deleted while extracting" });
  await t.run(async (ctx) => {
    expect(await ctx.db.get(fileId)).toBeNull();
    expect(await ctx.db.query("researchSources").collect()).toEqual([]);
    expect(await ctx.db.query("fileChunks").collect()).toEqual([]);
  });
});

function setupTest() {
  const t = convexTest(schema, appModules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateLimiterModules);
  prosemirrorSync.register(t);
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
    // The real blob size is what counts — declare a tiny size to prove
    // the client value is ignored.
    const storageId = await stashBytes(t, "x".repeat(11 * 1024 * 1024));
    await expect(
      asAlice.mutation(api.files.saveUpload, {
        workspaceId: wsId,
        storageId,
        name: "big.pdf",
        contentType: "application/pdf",
        size: 100,
      }),
    ).rejects.toThrow(/too large/i);
  });

  test("records the stored blob size, not the declared one", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-files-size@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Files WS",
    });
    const storageId = await stashBytes(t, "%PDF-1234");
    const fileId = await asAlice.mutation(api.files.saveUpload, {
      workspaceId: wsId,
      storageId,
      name: "small.pdf",
      contentType: "application/pdf",
      size: 1,
    });
    const row = await t.run(async (ctx) => ctx.db.get(fileId));
    expect(row?.size).toBe(9);
  });

  test("can't adopt (or delete) a blob another file row owns", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-owner@example.com" }),
    );
    const mallory = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "mallory@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asMallory = t.withIdentity({ subject: mallory, issuer: "test" });
    const aliceWs = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Alice WS",
    });
    const malloryWs = await asMallory.mutation(
      api.workspaces.createWorkspace,
      { name: "Mallory WS" },
    );
    const storageId = await stashBytes(t, "%PDF-secret");
    await asAlice.mutation(api.files.saveUpload, {
      workspaceId: aliceWs,
      storageId,
      name: "secret.pdf",
      contentType: "application/pdf",
      size: 100,
    });
    // Adopting into Mallory's workspace is refused...
    await expect(
      asMallory.mutation(api.files.saveUpload, {
        workspaceId: malloryWs,
        storageId,
        name: "stolen.pdf",
        contentType: "application/pdf",
        size: 100,
      }),
    ).rejects.toThrow(/already registered/);
    // ...and a would-be rejection (bad type) doesn't delete Alice's blob.
    await expect(
      asMallory.mutation(api.files.saveUpload, {
        workspaceId: malloryWs,
        storageId,
        name: "x.exe",
        contentType: "application/x-msdownload",
        size: 100,
      }),
    ).rejects.toThrow(/already registered/);
    const meta = await t.run(async (ctx) => ctx.db.system.get(storageId));
    expect(meta).not.toBeNull();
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
    expect(await t.run(async (ctx) => ctx.db.system.get(storageId))).toBeNull();
  });

  test("deletes claimEvidence pointing at the file's sources", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-evidence@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Evidence WS",
    });
    const storageId = await stashBytes(t, "%PDF-fake");
    const fileId = await asAlice.mutation(api.files.saveUpload, {
      workspaceId: wsId,
      storageId,
      name: "ev.pdf",
      contentType: "application/pdf",
      size: 100,
    });
    const projectId = await asAlice.mutation(api.academicProjects.create, {
      workspaceId: wsId,
      title: "P",
    });
    await t.run(async (ctx) => {
      const sourceId = await ctx.db.insert("researchSources", {
        workspaceId: wsId,
        userId: alice,
        title: "ev.pdf",
        content: "preview",
        fileId,
        origin: "upload",
        updatedAt: Date.now(),
      });
      await ctx.db.insert("claimEvidence", {
        projectId,
        workspaceId: wsId,
        sourceId,
        claim: "c",
        role: "supporting",
      });
    });
    await asAlice.mutation(api.files.remove, { fileId });
    const left = await t.run(async (ctx) =>
      ctx.db.query("claimEvidence").collect(),
    );
    expect(left).toHaveLength(0);
  });
});

describe("importDocxUpload.claimImportUpload", () => {
  test("requires auth and refuses blobs owned by a files row", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-import@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Import WS",
    });
    const fresh = await stashBytes(t, "PK-docx");
    await expect(
      t.mutation(internal.importDocxUpload.claimImportUpload, {
        storageId: fresh,
      }),
    ).rejects.toThrow(/Not authenticated/);
    // A fresh, unregistered upload is accepted.
    await asAlice.mutation(internal.importDocxUpload.claimImportUpload, {
      storageId: fresh,
    });
    // Someone's registered file is not an import upload.
    const owned = await stashBytes(t, "%PDF-owned");
    await asAlice.mutation(api.files.saveUpload, {
      workspaceId: wsId,
      storageId: owned,
      name: "owned.pdf",
      contentType: "application/pdf",
      size: 100,
    });
    await expect(
      asAlice.mutation(internal.importDocxUpload.claimImportUpload, {
        storageId: owned,
      }),
    ).rejects.toThrow(/Not an import upload/);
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

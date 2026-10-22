/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const MAX_BYTES = 8 * 1024 * 1024;

test.each([1, 0, -1, NaN])("rejects an oversized image despite declared size %s", async (size) => {
  const t = convexTest(schema, modules);
  const { userId, documentId, storageId } = await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { email: "image@example.com" });
    const documentId = await ctx.db.insert("documents", {
      userId, title: "Images", contentJson: "{}", updatedAt: 1,
    });
    const bytes = new Uint8Array(MAX_BYTES + 1);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const storageId = await ctx.storage.store(new Blob([bytes], { type: "image/png" }));
    return { userId, documentId, storageId };
  });
  const asUser = t.withIdentity({ subject: userId, issuer: "test" });
  await expect(asUser.action(api.editorImages.saveEditorImage, {
    documentId, storageId, contentType: "image/png", size,
  })).rejects.toThrow(/Image too large/);
  await t.run(async (ctx) => {
    expect(await ctx.storage.get(storageId)).toBeNull();
    expect(await ctx.db.query("editorImages").collect()).toEqual([]);
  });
});

test("accepts the exact image limit and records actual bytes despite an inflated declaration", async () => {
  const t = convexTest(schema, modules);
  const { userId, documentId, storageId } = await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { email: "image-limit@example.com" });
    const documentId = await ctx.db.insert("documents", {
      userId, title: "Images", contentJson: "{}", updatedAt: 1,
    });
    const bytes = new Uint8Array(MAX_BYTES);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const storageId = await ctx.storage.store(new Blob([bytes], { type: "image/png" }));
    return { userId, documentId, storageId };
  });
  const result = await t.withIdentity({ subject: userId, issuer: "test" }).action(api.editorImages.saveEditorImage, {
    documentId, storageId, contentType: "image/png", size: MAX_BYTES + 1,
  });
  expect(result.url).toBeTruthy();
  const rows = await t.run(async (ctx) => ctx.db.query("editorImages").collect());
  expect(rows).toHaveLength(1);
  expect(rows[0].size).toBe(MAX_BYTES);
});

// @vitest-environment node
import { afterEach, expect, test } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectSnapshot } from "./import-snapshot";

const directories: string[] = [];
afterEach(async () => { for (const path of directories.splice(0)) await rm(path, { recursive: true, force: true }); });
async function snapshot(content: string | Buffer) {
  const root = await mkdtemp(join(tmpdir(), "sv-inspect-")); directories.push(root);
  await mkdir(join(root, "users"));
  await writeFile(join(root, "users", "documents.jsonl"), content);
  return root;
}
test("snapshot digest covers source, unknown tables and binary storage without revealing records", async () => {
  const root = await snapshot('{"_id":"u","_creationTime":1,"email":"private@example.test"}\n');
  await mkdir(join(root, "_storage"));
  await writeFile(join(root, "_storage", "sample"), Buffer.from([0, 255, 0]));
  const first = await inspectSnapshot(root, "dev:source");
  expect(first.files.find(f => f.path === "users/documents.jsonl")?.rows).toBe(1);
  expect(JSON.stringify(first)).not.toContain("private@example.test");
  expect(await inspectSnapshot(root, "dev:source")).toEqual(first);
  expect((await inspectSnapshot(root, "dev:another")).digest).not.toBe(first.digest);
  await writeFile(join(root, "_storage", "sample"), Buffer.from([0, 254, 0]));
  expect((await inspectSnapshot(root, "dev:source")).digest).not.toBe(first.digest);
});
test.each([
  '{"_id":"u","_creationTime":1}\n{"_id":"u","_creationTime":2}',
  '{"_id":"u"}',
  '{broken',
  Buffer.from([0xff]),
])("rejects malformed snapshots before any database writes (%#)", async content => {
  await expect(inspectSnapshot(await snapshot(content), "dev:source")).rejects.toThrow();
});

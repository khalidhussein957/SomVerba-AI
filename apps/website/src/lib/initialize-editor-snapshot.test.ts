import { expect, test, vi } from "vitest";
import { initializeEditorSnapshot } from "./initialize-editor-snapshot";

const document = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "Saved student edits" }] }],
};
const seedJson = JSON.stringify(document);

test("loading snapshots never seed, even when create and document content are available", async () => {
  const create = vi.fn(async () => {});
  await initializeEditorSnapshot(true, create, seedJson);
  // Another document update while the snapshot query remains unresolved.
  await initializeEditorSnapshot(true, create, JSON.stringify({ ...document, attrs: { paperSize: "A4" } }));
  expect(create).not.toHaveBeenCalled();
});

test("loading followed by an existing snapshot never reseeds version 1", async () => {
  const create = vi.fn(async () => {});
  await initializeEditorSnapshot(true, create, seedJson);
  // The library stops offering create once an existing snapshot is loaded.
  await initializeEditorSnapshot(false, undefined, seedJson);
  expect(create).not.toHaveBeenCalled();
});

test("loading followed by a missing snapshot seeds once with the saved document", async () => {
  const create = vi.fn(async () => {});
  await initializeEditorSnapshot(true, create, seedJson);
  expect(create).not.toHaveBeenCalled();
  await initializeEditorSnapshot(false, create, seedJson);
  expect(create).toHaveBeenCalledExactlyOnceWith(document);
  // Creation makes a snapshot available; subsequent renders must not reseed.
  await initializeEditorSnapshot(false, undefined, seedJson);
  expect(create).toHaveBeenCalledTimes(1);
});

test("a missing snapshot waits for editable document content", async () => {
  const create = vi.fn(async () => {});
  // Undefined also represents a viewer, who must never initialize sync.
  await initializeEditorSnapshot(false, create, undefined);
  expect(create).not.toHaveBeenCalled();
  await initializeEditorSnapshot(false, create, seedJson);
  expect(create).toHaveBeenCalledExactlyOnceWith(document);
});

test("invalid stored JSON retains the existing empty-document fallback", async () => {
  const create = vi.fn(async () => {});
  await initializeEditorSnapshot(false, create, "invalid json");
  expect(create).toHaveBeenCalledExactlyOnceWith({ type: "doc", content: [{ type: "paragraph" }] });
});

test("initialization waits for creation and propagates failures to the editor error handler", async () => {
  let rejectCreation!: (error: Error) => void;
  const create = vi.fn(() => new Promise<void>((_, reject) => { rejectCreation = reject; }));
  const error = new Error("Snapshot write failed");
  const result = initializeEditorSnapshot(false, create, seedJson);
  const rejected = expect(result).rejects.toBe(error);
  rejectCreation(error);
  await rejected;
  expect(create).toHaveBeenCalledExactlyOnceWith(document);
});

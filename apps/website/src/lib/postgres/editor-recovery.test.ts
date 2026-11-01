import { describe, expect, it } from "vitest";
import { Transform } from "@tiptap/pm/transform";
import { postgresEditorSchema as schema } from "./editor-schema";
import { readEditorRecovery } from "./editor-recovery";

describe("shared notes recovery", () => {
  it("reads every step of a long offline session beyond 5,000 edits", () => {
    const content = schema.node("doc", null, [schema.node("paragraph")]);
    const transform = new Transform(content);
    for (let i = 0; i < 5001; i++) transform.insert(i + 1, schema.text("a"));
    const raw = JSON.stringify({ clientId: crypto.randomUUID(), version: 0,
      content: content.toJSON(), steps: transform.steps.map(s => s.toJSON()) });
    expect(readEditorRecovery(raw)?.steps).toHaveLength(5001);
  });
  it("accepts a valid persisted record larger than the former byte limit", () => {
    // Repeated replace operations can exceed 4 MB while the final document is small.
    const content = schema.node("doc", null, [schema.node("paragraph")]);
    const transform = new Transform(content);
    for (let i = 0; i < 5; i++) transform.replaceWith(1, transform.doc.content.size - 1, schema.text("a".repeat(850000)));
    const raw = JSON.stringify({ clientId: crypto.randomUUID(), version: 0,
      content: content.toJSON(), steps: transform.steps.map(s => s.toJSON()) });
    expect(raw.length).toBeGreaterThan(4_000_000);
    expect(readEditorRecovery(raw)?.steps).toHaveLength(5);
  });
  it("still refuses invalid steps without changing the source", () => {
    const raw = JSON.stringify({ clientId: crypto.randomUUID(), version: 0,
      content: { type: "doc", content: [{ type: "paragraph" }] }, steps: [{ stepType: "replace", from: 999, to: 999 }] });
    expect(readEditorRecovery(raw)).toBeNull();
  });
});

import { expect, test } from "vitest";
import { EditorState } from "@tiptap/pm/state";
import { Transform } from "@tiptap/pm/transform";
import { collab, receiveTransaction } from "prosemirror-collab";
import { postgresEditorSchema as schema } from "./editor-schema";
import { correctedSteps } from "./editor-retry";

const doc = () => schema.nodeFromJSON({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "hello world" }] }] });
test("corrected retry preserves remote edits between separate local changes", () => {
  const base = doc();
  const edits = new Transform(base).insert(12, schema.text("!"));
  edits.insert(1, schema.text("Hi "));
  let state = EditorState.create({ schema, doc: base, plugins: [collab({ clientID: "local" })] });
  const tr = state.tr;
  for (const step of correctedSteps(base, edits.doc, edits.steps)) tr.step(step);
  state = state.apply(tr);
  const remote = new Transform(base).insert(7, schema.text("REMOTE "));
  state = state.apply(receiveTransaction(state, remote.steps, ["remote"]));
  expect(state.doc.textContent).toBe("Hi hello REMOTE world!");
});
test("oversized insertion followed by correction compacts to the final small edit", () => {
  const base = doc();
  const edits = new Transform(base).insert(12, schema.text("x".repeat(1_000_100)));
  edits.delete(12, 1_000_112).insert(12, schema.text("!"));
  const steps = correctedSteps(base, edits.doc, edits.steps);
  expect(JSON.stringify(steps.map(step => step.toJSON())).length).toBeLessThan(1000);
  const result = new Transform(base);
  for (const step of steps) result.step(step);
  expect(result.doc.eq(edits.doc)).toBe(true);
});
test("formatting-only corrections retain their marks", () => {
  const base = doc();
  const edits = new Transform(base).addMark(1, 6, schema.marks.bold.create());
  const result = new Transform(base);
  for (const step of correctedSteps(base, edits.doc, edits.steps)) result.step(step);
  expect(result.doc.eq(edits.doc)).toBe(true);
});

test.each(["marks", "attributes"])("oversized history is discarded while preserving %s", kind => {
  const base = kind === "attributes"
    ? schema.nodeFromJSON({ type: "doc", content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "hello world" }] }] })
    : doc();
  const edits = new Transform(base).insert(12, schema.text("x".repeat(2_000_100)));
  if (kind === "marks") edits.addMark(1, 6, schema.marks.bold.create());
  else edits.setNodeMarkup(0, undefined, { level: 2 });
  edits.delete(12, 2_000_112);
  const steps = correctedSteps(base, edits.doc, edits.steps);
  expect(JSON.stringify(steps.map(step => step.toJSON())).length).toBeLessThan(1000);
  const result = new Transform(base);
  for (const step of steps) result.step(step);
  expect(result.doc.eq(edits.doc)).toBe(true);
});

test("compacted formatting changes preserve concurrent text and remove partial old marks", () => {
  const base = new Transform(doc()).addMark(3, 5, schema.marks.bold.create()).doc;
  const edits = new Transform(base).insert(12, schema.text("x".repeat(2_000_100)));
  edits.removeMark(1, 6).addMark(7, 12, schema.marks.italic.create()).delete(12, 2_000_112);
  let state = EditorState.create({ schema, doc: base, plugins: [collab({ clientID: "local" })] });
  const tr = state.tr;
  for (const step of correctedSteps(base, edits.doc, edits.steps)) tr.step(step);
  state = state.apply(tr);
  expect(state.doc.eq(edits.doc)).toBe(true);
  expect(JSON.stringify(tr.steps.map(step => step.toJSON())).length).toBeLessThan(1000);
  const remote = new Transform(base).insert(7, schema.text("REMOTE "));
  state = state.apply(receiveTransaction(state, remote.steps, ["remote"]));
  expect(state.doc.textContent).toBe("hello REMOTE world");
});

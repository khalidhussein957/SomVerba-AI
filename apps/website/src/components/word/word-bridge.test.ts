import {expect, test, vi} from "vitest";
import {applyWordSuggestion, readWordSelection, releaseWordSelection, UncertainWordWriteError, type WordContext, type WordRange, type WordRuntime} from "./word-bridge";

function fixture(text = "Selected evidence") {
  const range: WordRange = {text, load: vi.fn(), insertText: vi.fn()};
  const context: WordContext = {document: {getSelection: vi.fn(() => range)}, trackedObjects: {add: vi.fn(), remove: vi.fn()}, sync: vi.fn(async () => {})};
  const run = vi.fn(async (...args: unknown[]) => (args.at(-1) as (context: WordContext) => Promise<unknown>)(context));
  return {range, context, word: {run} as WordRuntime, run};
}
test("reading explicitly captures and tracks the selected range", async () => {
  const f = fixture(); const captured = await readWordSelection(f.word);
  expect(captured).toEqual({text: "Selected evidence", range: f.range});
  expect(f.context.trackedObjects.add).toHaveBeenCalledWith(f.range);
  expect(f.range.insertText).not.toHaveBeenCalled();
});
test.each(["", "  ", "a".repeat(12001)])("rejects empty or oversized selection without tracking", async text => {
  const f = fixture(text); await expect(readWordSelection(f.word)).rejects.toThrow();
  expect(f.context.trackedObjects.add).not.toHaveBeenCalled();
});

test("a failed tracking acknowledgement releases the range before rejecting the read", async () => {
  const f = fixture(); const readError = new Error("Tracking acknowledgement lost");
  const tracked = new Set<WordRange>();
  vi.mocked(f.context.trackedObjects.add).mockImplementation(range => {tracked.add(range);});
  vi.mocked(f.context.trackedObjects.remove).mockImplementation(range => {tracked.delete(range);});
  vi.mocked(f.context.sync).mockResolvedValueOnce(undefined).mockRejectedValueOnce(readError).mockResolvedValueOnce(undefined);
  await expect(readWordSelection(f.word)).rejects.toBe(readError);
  expect(f.context.trackedObjects.remove).toHaveBeenCalledExactlyOnceWith(f.range);
  expect(f.context.sync).toHaveBeenCalledTimes(3);
  expect(tracked.size).toBe(0);
  expect(f.range.insertText).not.toHaveBeenCalled();
});

test.each(["remove", "sync"])("a failed read preserves its original error when cleanup %s also fails", async step => {
  const f = fixture(); const readError = new Error("Tracking acknowledgement lost");
  const cleanupError = new Error("Host unavailable during cleanup");
  vi.mocked(f.context.sync).mockResolvedValueOnce(undefined).mockRejectedValueOnce(readError).mockRejectedValueOnce(cleanupError);
  if (step === "remove") vi.mocked(f.context.trackedObjects.remove).mockImplementation(() => {throw cleanupError;});
  await expect(readWordSelection(f.word)).rejects.toBe(readError);
  expect(f.context.trackedObjects.remove).toHaveBeenCalledExactlyOnceWith(f.range);
  expect(f.context.sync).toHaveBeenCalledTimes(step === "remove" ? 2 : 3);
});

test("failure before tracking does not try to release an untracked range", async () => {
  const f = fixture(); const readError = new Error("Cannot read document");
  vi.mocked(f.context.sync).mockRejectedValueOnce(readError);
  await expect(readWordSelection(f.word)).rejects.toBe(readError);
  expect(f.context.trackedObjects.add).not.toHaveBeenCalled();
  expect(f.context.trackedObjects.remove).not.toHaveBeenCalled();
});
test("replacement uses tracked original range even when the new selection has identical text", async () => {
  const f = fixture(); const captured = await readWordSelection(f.word);
  const other = {text: captured.text, load: vi.fn(), insertText: vi.fn()};
  vi.mocked(f.context.document.getSelection).mockReturnValue(other);
  await applyWordSuggestion(f.word, captured, "Reviewed evidence", "Replace");
  expect(f.run).toHaveBeenLastCalledWith(f.range, expect.any(Function));
  expect(f.range.insertText).toHaveBeenCalledWith("Reviewed evidence", "Replace");
  expect(other.insertText).not.toHaveBeenCalled();
});
test("changed original text blocks replacement and insertion", async () => {
  const f = fixture(); const captured = await readWordSelection(f.word); f.range.text = "Collaborator revision";
  for (const location of ["Replace", "After"] as const) await expect(applyWordSuggestion(f.word, captured, "Stale suggestion", location)).rejects.toThrow("original passage changed");
  expect(f.range.insertText).not.toHaveBeenCalled();
});
test("inserts plain text after the captured selection and releases the tracked object", async () => {
  const f = fixture(); const captured = await readWordSelection(f.word);
  await applyWordSuggestion(f.word, captured, "<script>not HTML</script>", "After");
  expect(f.range.insertText).toHaveBeenCalledWith("\n<script>not HTML</script>", "After");
  await releaseWordSelection(f.word, captured);
  expect(f.context.trackedObjects.remove).toHaveBeenCalledWith(f.range);
});
test("a host sync error never schedules a replacement", async () => {
  const f = fixture(); const captured = await readWordSelection(f.word);
  const readError = new Error("Document closed");
  vi.mocked(f.context.sync).mockRejectedValueOnce(readError);
  await expect(applyWordSuggestion(f.word, captured, "Replacement", "Replace")).rejects.toBe(readError);
  expect(f.range.insertText).not.toHaveBeenCalled();
});

test.each(["Replace", "After"] as const)("a failed %s write acknowledgement requires inspection instead of blind retry", async location => {
  const f = fixture(); const captured = await readWordSelection(f.word);
  let queued: string | null = null;
  const applied: string[] = [];
  vi.mocked(f.range.insertText).mockImplementation(text => {queued = text;});
  vi.mocked(f.context.sync)
    .mockResolvedValueOnce(undefined)
    .mockImplementationOnce(async () => {
      // Model Word applying the write before the acknowledgement is lost.
      applied.push(queued!);
      throw new Error("Host connection closed after commit");
    });
  await expect(applyWordSuggestion(f.word, captured, "Reviewed text", location)).rejects.toBeInstanceOf(UncertainWordWriteError);
  expect(applied).toEqual([location === "After" ? "\nReviewed text" : "Reviewed text"]);
  expect(f.range.insertText).toHaveBeenCalledTimes(1);
});

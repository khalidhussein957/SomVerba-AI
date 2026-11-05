/** The small Office.js surface we use; injectable so tests never need Word. */
export interface WordRange {
  text: string;
  load(property: "text"): void;
  insertText(text: string, location: "Replace" | "After"): unknown;
}
export interface WordContext {
  document: {getSelection(): WordRange};
  trackedObjects: {add(range: WordRange): void; remove(range: WordRange): void};
  sync(): Promise<void>;
}
export interface WordRuntime {
  run<T>(callback: (context: WordContext) => Promise<T>): Promise<T>;
  run<T>(range: WordRange, callback: (context: WordContext) => Promise<T>): Promise<T>;
}
export type CapturedSelection = {text: string; range: WordRange};
export const MAX_SELECTION_LENGTH = 12_000;

/** A failed write acknowledgement does not prove Word rejected the change. */
export class UncertainWordWriteError extends Error {
  constructor() {
    super("Word could not confirm whether the change was applied. Inspect your document before reading the selection again; retrying could duplicate an insertion.");
    this.name = "UncertainWordWriteError";
  }
}

export async function readWordSelection(word: WordRuntime): Promise<CapturedSelection> {
  return word.run(async context => {
    const range = context.document.getSelection();
    range.load("text");
    await context.sync();
    if (!range.text.trim()) throw new Error("Select a passage in Word, then read the selection again.");
    if (range.text.length > MAX_SELECTION_LENGTH) throw new Error("Select a shorter passage (up to 12,000 characters).");
    context.trackedObjects.add(range);
    try {
      await context.sync();
    } catch (error) {
      // Explicitly tracked ranges are excluded from Word.run's automatic
      // cleanup, even when its callback rejects before returning the capture.
      try {
        context.trackedObjects.remove(range);
        await context.sync();
      } catch { /* Preserve the failed read if the host also rejects cleanup. */ }
      throw error;
    }
    return {text: range.text, range};
  });
}

export async function releaseWordSelection(word: WordRuntime, selection: CapturedSelection) {
  await word.run(selection.range, async context => {
    context.trackedObjects.remove(selection.range);
    await context.sync();
  });
}

/** Operate on the captured range, never whichever identical text is now selected. */
export async function applyWordSuggestion(word: WordRuntime, selection: CapturedSelection, text: string, location: "Replace" | "After") {
  if (!text.trim()) throw new Error("There is no suggestion to insert.");
  await word.run(selection.range, async context => {
    selection.range.load("text");
    await context.sync();
    if (selection.range.text !== selection.text) throw new Error("The original passage changed. Read the selection again before generating a new suggestion.");
    selection.range.insertText(location === "After" ? `\n${text}` : text, location);
    try {
      await context.sync();
    } catch {
      // The host may have committed the queued command before its reply failed.
      // The caller must discard this capture rather than offer a blind retry.
      throw new UncertainWordWriteError();
    }
  });
}

// @vitest-environment jsdom
import {Editor} from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import {afterEach, expect, test, vi} from "vitest";
import {promptEditor} from "./editor-dialog";
import {promptAction} from "@/lib/app-dialogs";

vi.mock("@/lib/app-dialogs", () => ({promptAction: vi.fn()}));
let editor: Editor;
afterEach(() => { editor?.destroy(); vi.resetAllMocks(); });
function pendingPrompt() {
  editor = new Editor({extensions: [StarterKit], content: "<p>original text</p>"});
  editor.commands.setTextSelection({from: 1, to: 9});
  let finish!: (value: string | null) => void;
  vi.mocked(promptAction).mockImplementation(() => new Promise(resolve => {finish = resolve;}));
  const result = promptEditor(editor, "Comment:");
  return {finish, result};
}

test("restores the selected text after dialog focus and maps intervening document edits", async () => {
  const {finish, result} = pendingPrompt();
  editor.view.dispatch(editor.state.tr.insertText("new ", 1));
  editor.commands.setTextSelection(1);
  finish("A comment");
  expect(await result).toBe("A comment");
  const {from, to} = editor.state.selection;
  expect(editor.state.doc.textBetween(from, to)).toBe("original");
});

test("cancel leaves the editor untouched", async () => {
  const {finish, result} = pendingPrompt();
  const before = editor.getJSON();
  finish(null);
  expect(await result).toBeNull();
  expect(editor.getJSON()).toEqual(before);
});

test.each(["destroyed", "read-only"])("discards dialog results when the editor becomes %s", async reason => {
  const {finish, result} = pendingPrompt();
  if (reason === "destroyed") editor.destroy(); else editor.setEditable(false);
  finish("A comment");
  expect(await result).toBeNull();
});

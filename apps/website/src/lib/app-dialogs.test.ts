import {afterEach, expect, test} from "vitest";
import {cancelAppDialog, confirmAction, promptAction, registerAppDialogs, type AppDialogRequest} from "./app-dialogs";

let unregister: (() => void) | undefined;
afterEach(() => {unregister?.(); unregister = undefined;});
function mount() {
  let current: AppDialogRequest | null = null;
  unregister = registerAppDialogs(request => {current = request;});
  return () => current;
}
test("confirmation fails closed without a mounted dialog", async () => {
  expect(await confirmAction("Delete?")).toBe(false);
});
test("confirmation runs only after explicit approval and resolves once", async () => {
  const current = mount();
  const result = confirmAction("Delete?");
  const request = current()!;
  expect(request.message).toBe("Delete?");
  request.finish(true);request.finish(false);
  expect(await result).toBe(true);
  expect(current()).toBeNull();
});
test("cancel and navigation preserve content without approving actions", async () => {
  mount();
  const result = confirmAction("Discard?");
  cancelAppDialog();
  expect(await result).toBe(false);
});
test("prompt preserves defaults, edited values and an intentionally empty string", async () => {
  const current = mount();
  const first = promptAction("Caption", "Existing caption");
  expect(current()?.defaultValue).toBe("Existing caption");
  current()!.finish("Edited caption");
  expect(await first).toBe("Edited caption");
  const second = promptAction("Caption");current()!.finish("");
  expect(await second).toBe("");
});
test("unmount cancels pending prompts and duplicate clicks cannot approve another action", async () => {
  mount();
  const pending = promptAction("Comment");
  expect(await confirmAction("Delete?")).toBe(false);
  unregister!();
  expect(await pending).toBeNull();
});

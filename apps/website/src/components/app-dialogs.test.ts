// @vitest-environment jsdom
import {act, createElement} from "react";
import {createRoot, type Root} from "react-dom/client";
import {afterEach, beforeEach, expect, test, vi} from "vitest";
import {AppDialogs} from "./app-dialogs";
import {confirmAction, promptAction} from "@/lib/app-dialogs";

const route = vi.hoisted(() => ({search: ""}));
vi.mock("next/navigation", () => ({usePathname: () => "/dashboard/documents/one", useSearchParams: () => new URLSearchParams(route.search)}));
let root: Root, container: HTMLDivElement;
beforeEach(async () => {
  route.search = "";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");document.body.append(container);root = createRoot(container);
  await act(async () => root.render(createElement(AppDialogs)));
});
test("query-only navigation cancels the previous document's confirmation", async () => {
  let result!: Promise<boolean>;
  await act(async () => {result = confirmAction("Delete this document?");});
  route.search = "document=another-document";
  await act(async () => root.render(createElement(AppDialogs)));
  expect(await result).toBe(false);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
afterEach(async () => {await act(async () => root.unmount());container.remove();vi.unstubAllGlobals();});
test("custom confirmation names its action and Cancel never approves it", async () => {
  let result!: Promise<boolean>;
  await act(async () => {result = confirmAction("Delete this document?");});
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Delete this document?");
  const cancel = [...document.querySelectorAll('button')].find(button => button.textContent === "Cancel")!;
  await act(async () => cancel.click());
  expect(await result).toBe(false);
});
test("custom prompt supplies a labelled field and submits its value", async () => {
  let result!: Promise<string | null>;
  await act(async () => {result = promptAction("Comment:", "Selected passage needs a citation.");});
  const field = document.querySelector('input[aria-label="Comment:"]') as HTMLInputElement;
  expect(field.value).toBe("Selected passage needs a citation.");
  await act(async () => document.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles:true,cancelable:true})));
  expect(await result).toBe("Selected passage needs a citation.");
});
test("comments support multiple lines and cancellation leaves no pending dialog", async () => {
  let result!: Promise<string | null>;
  await act(async () => {result = promptAction("Comment:", "First line\nSecond line", {multiline:true});});
  const field = document.querySelector('textarea[aria-label="Comment:"]') as HTMLTextAreaElement;
  expect(field.value).toBe("First line\nSecond line");
  await act(async () => [...document.querySelectorAll('button')].find(button => button.textContent === "Cancel")!.click());
  expect(await result).toBeNull();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

// @vitest-environment jsdom
import {afterEach, expect, test, vi} from "vitest";
import {canLeaveChapter} from "./workspace";
import {canLeavePostgresEditor} from "./editor";
import {confirmAction} from "@/lib/app-dialogs";

vi.mock("@/lib/app-dialogs", () => ({confirmAction: vi.fn()}));

afterEach(() => {document.body.replaceChildren(); vi.clearAllMocks();});

test.each([
  ["chapter", canLeaveChapter],
  ["editor", canLeavePostgresEditor],
] as const)("%s navigation waits for the custom confirmation and honors cancellation", async (kind, guard) => {
  await expect(guard()).resolves.toBe(true);
  expect(confirmAction).not.toHaveBeenCalled();
  const marker = document.createElement("section");
  marker.setAttribute(`data-${kind}-recovery-failed`, "true");
  document.body.append(marker);
  let answer!: (value: boolean) => void;
  vi.mocked(confirmAction).mockImplementation(() => new Promise(resolve => {answer = resolve;}));
  let completed = false;
  const navigation = guard().then(value => {completed = true; return value;});
  await Promise.resolve();
  expect(completed).toBe(false);
  expect(confirmAction).toHaveBeenCalledOnce();
  answer(false);
  await expect(navigation).resolves.toBe(false);
  vi.mocked(confirmAction).mockResolvedValue(true);
  await expect(guard()).resolves.toBe(true);
});

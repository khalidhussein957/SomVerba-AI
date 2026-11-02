// @vitest-environment jsdom
import {afterEach, beforeEach, expect, test, vi} from "vitest";
import {readChatDrafts, saveChatDrafts} from "./chat-drafts";

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.restoreAllMocks());

test("drafts survive refresh separately for each account and conversation", () => {
  expect(saveChatDrafts("writer-a", {new: "New idea", thread: "A follow-up", empty: ""})).toBe(true);
  expect(readChatDrafts("writer-a")).toEqual({new: "New idea", thread: "A follow-up"});
  expect(readChatDrafts("writer-b")).toEqual({});
  saveChatDrafts("writer-b", {thread: "Other account"});
  saveChatDrafts("writer-a", {});
  expect(readChatDrafts("writer-a")).toEqual({});
  expect(readChatDrafts("writer-b")).toEqual({thread: "Other account"});
});

test("malformed storage cannot crash the composer or inject non-string drafts", () => {
  sessionStorage.setItem("somverba:chat-drafts:v1:a", '{"new":"Idea","other":42}');
  expect(readChatDrafts("a")).toEqual({new: "Idea"});
  sessionStorage.setItem("somverba:chat-drafts:v1:a", "null");
  expect(readChatDrafts("a")).toEqual({});
  sessionStorage.setItem("somverba:chat-drafts:v1:a", "[");
  expect(readChatDrafts("a")).toEqual({});
});

test("blocked storage is reported without throwing or claiming the draft was saved", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {throw Error("Quota exceeded");});
  expect(saveChatDrafts("a", {new: "Keep this"})).toBe(false);
});

// @vitest-environment jsdom
import {act, createElement, useLayoutEffect} from "react";
import {createRoot, type Root} from "react-dom/client";
import {afterEach, beforeEach, expect, test, vi} from "vitest";
import {useStreamingChat, type ChatStreamStatus} from "./use-streaming-chat";
vi.mock("./postgres/session", () => ({usePostgresSession: () => ({data: {user: {id: "writer"}}})}));
let value: ReturnType<typeof useStreamingChat>, root: Root, container: HTMLDivElement;
function Harness({id}: {id: string}) {const current = useStreamingChat(id); useLayoutEffect(() => {value = current;}); return null;}
async function render(id: string) {await act(async () => {root.render(createElement(Harness, {id}));});}
beforeEach(() => {vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); container = document.createElement("div"); root = createRoot(container);});
afterEach(async () => {await act(async () => root.unmount()); vi.unstubAllGlobals();});

test("rejected sends are retryable without claiming the message was saved", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({error: "Unavailable"}), {status: 503})));
  await render("a");
  let result: ChatStreamStatus | undefined;
  await act(async () => {result = await value.run({conversationId: "a", userMessage: "Question"});});
  expect(result).toEqual({kind: "error", message: "Unavailable"});
  expect(value.isStreaming("a")).toBe(false);
});

test("a background reply keeps its activity and partial answer when an accepted stream fails", async () => {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({start: c => {controller = c;}});
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(stream)));
  await render("a");
  let request!: Promise<ChatStreamStatus>;
  await act(async () => {request = value.run({conversationId: "a", userMessage: "Question"});});
  await act(async () => {
    controller.enqueue(new TextEncoder().encode('data: {"requestId":"request-a"}\n\ndata: {"chunk":"Partial answer"}\n\n'));
    await new Promise(done => setTimeout(done, 0));
  });
  expect(value.partial).toBe("Partial answer");
  await render("b");
  expect(value.status.kind).toBe("idle");
  expect(value.isStreaming("a")).toBe(true);
  await act(async () => {
    controller.enqueue(new TextEncoder().encode('data: {"error":"Reply interrupted"}\n\n')); controller.close();
    expect(await request).toEqual({kind: "error", message: "Reply interrupted", sent: true});
  });
  await render("a");
  expect(value.partial).toBe("Partial answer");
  expect(value.requestId).toBe("request-a");
  expect(value.status).toEqual({kind: "error", message: "Reply interrupted", sent: true});
  expect(value.isStreaming("a")).toBe(false);
});

test("an uncertain network retry reuses its request ID, while a later intentional message gets a new one", async () => {
  const done = () => new Response('data: {"requestId":"saved-request"}\n\ndata: {"chunk":"Saved answer"}\n\ndata: {"done":true}\n\n');
  const fetcher = vi.fn().mockRejectedValueOnce(new TypeError("Connection lost")).mockImplementation(async () => done());
  vi.stubGlobal("fetch", fetcher);
  await render("a");
  await act(async () => {await value.run({conversationId: "a", userMessage: "Question"});});
  await act(async () => {await value.run({conversationId: "a", userMessage: "Question"});});
  await act(async () => {await value.run({conversationId: "a", userMessage: "Question"});});
  const identities = fetcher.mock.calls.map(call => JSON.parse(call[1].body).requestId);
  expect(identities[1]).toBe(identities[0]);
  expect(identities[2]).not.toBe(identities[0]);
});

test("a second send cannot abort an accepted reply in the same conversation", async () => {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({start: value => {controller = value;}});
  const fetcher = vi.fn().mockResolvedValue(new Response(stream));
  vi.stubGlobal("fetch", fetcher);
  await render("a");
  let first!: Promise<ChatStreamStatus>;
  await act(async () => {first = value.run({conversationId: "a", userMessage: "First"});});
  await act(async () => {expect(await value.run({conversationId: "a", userMessage: "Second"})).toEqual({kind: "error", message: "Wait for the current reply to finish"});});
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(value.isStreaming("a")).toBe(true);
  await act(async () => {controller.enqueue(new TextEncoder().encode('data: {"done":true}\n\n')); controller.close(); expect((await first).kind).toBe("done");});
});

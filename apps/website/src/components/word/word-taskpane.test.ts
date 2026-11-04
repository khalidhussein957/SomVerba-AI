// @vitest-environment jsdom
import {act, createElement, useEffect} from "react";
import {createRoot, type Root} from "react-dom/client";
import {QueryClient, QueryClientProvider} from "@tanstack/react-query";
import {afterEach, beforeEach, expect, test, vi} from "vitest";
import {WordTaskpane} from "./word-taskpane";
import {wordApi, WordApiError} from "./word-api";
vi.mock("next/script", () => ({default: function Script({onReady}: {onReady: () => void}) {useEffect(() => {onReady();}, []); return null;}}));
vi.mock("./word-api", async importOriginal => ({...await importOriginal<typeof import("./word-api")>(), wordApi: vi.fn()}));
let root: Root, container: HTMLDivElement;
const api = vi.mocked(wordApi);
async function tick() {await act(async () => {await vi.advanceTimersByTimeAsync(10);});}
async function click(label: string) {
  const button = [...container.querySelectorAll("button")].find(button => button.textContent === label);
  expect(button).toBeDefined(); expect(button!.disabled).toBe(false);
  await act(async () => button!.click()); await tick();
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {resolve = done;});
  return {promise, resolve};
}
function installWord() {
  const range = {text: "Original passage", load: vi.fn(), insertText: vi.fn()};
  const context = {document: {getSelection: () => range}, trackedObjects: {add: vi.fn(), remove: vi.fn()}, sync: vi.fn().mockResolvedValue(undefined)};
  vi.stubGlobal("Word", {run: async (...args: unknown[]) => (args.at(-1) as (value: typeof context) => Promise<unknown>)(context)});
  return {range, context};
}
function sessionResponse(path: string) {
  return path === "exchange" ? {token: "secret", expiresAt: Date.now() + 86400_000} : path === "user" ? {name: "Student"} : {revoked: true};
}
const rewriteIds = () => api.mock.calls.filter(([path]) => path === "rewrite").map(([, , body]) => (body as {requestId: string}).requestId);
async function connect() {
  const field = container.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "a".repeat(64));
    field.dispatchEvent(new Event("input", {bubbles: true}));
  });
  await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", {bubbles: true, cancelable: true})));
  await tick();
}
beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); api.mockReset();
  vi.stubGlobal("Office", {onReady: async () => ({host: "Word"}), context: {requirements: {isSetSupported: () => true}}});
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  await act(async () => root.render(createElement(QueryClientProvider, {client: new QueryClient({defaultOptions: {mutations: {retry: false}}})}, createElement(WordTaskpane))));
});
afterEach(async () => {await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals();});
test("a 30-day token remains connected and is never written to browser storage", async () => {
  api.mockImplementation(async path => path === "exchange" ? {token: "secret", expiresAt: Date.now() + 30 * 86400_000} : {name: "Student"});
  await connect();
  expect(container.textContent).toContain("Connected as Student");
  expect(localStorage.length).toBe(0); expect(sessionStorage.length).toBe(0);
});
test("failed identity validation revokes the newly exchanged token", async () => {
  api.mockImplementation(async path => {if (path === "exchange") return {token: "secret", expiresAt: Date.now() + 86400_000}; if (path === "user") throw new Error("Expired connection"); return {revoked: true};});
  await connect();
  expect(api).toHaveBeenCalledWith("revoke", "secret", {});
  expect(container.textContent).toContain("Expired connection");
  expect(container.textContent).not.toContain("Connected as");
});
test("disconnect revokes before clearing the in-memory connection", async () => {
  api.mockImplementation(async path => path === "exchange" ? {token: "secret", expiresAt: Date.now() + 86400_000} : path === "user" ? {name: "Student"} : {revoked: true});
  await connect();
  await act(async () => [...container.querySelectorAll("button")].find(button => button.textContent === "Disconnect")!.click()); await tick();
  expect(api).toHaveBeenCalledWith("revoke", "secret", {});
  expect(container.textContent).toContain("Connect your account");
});
test("a selection read finishing after the pane closes releases its tracked range", async () => {
  api.mockImplementation(async path => path === "exchange" ? {token: "secret", expiresAt: Date.now() + 86400_000} : {name: "Student"});
  let finish!: () => void;
  const pending = new Promise<void>(resolve => {finish = resolve;});
  const range = {text: "Original", load: vi.fn(), insertText: vi.fn()};
  const context = {document: {getSelection: () => range}, trackedObjects: {add: vi.fn(), remove: vi.fn()}, sync: vi.fn().mockImplementationOnce(() => pending).mockResolvedValue(undefined)};
  vi.stubGlobal("Word", {run: async (...args: unknown[]) => (args.at(-1) as (value: typeof context) => Promise<unknown>)(context)});
  await connect();
  await act(async () => [...container.querySelectorAll("button")].find(button => button.textContent === "Read selection")!.click());
  await act(async () => root.unmount());
  await act(async () => {finish(); await pending;}); await tick();
  expect(context.trackedObjects.remove).toHaveBeenCalledWith(range);
});

test("a confirmed terminal rewrite failure gets a new request ID on explicit retry", async () => {
  installWord(); let attempts = 0;
  api.mockImplementation(async path => {
    if (path !== "rewrite") return sessionResponse(path);
    if (++attempts === 1) throw new WordApiError(502, "Provider failed", "AI_REQUEST_FAILED");
    return {text: "Recovered suggestion"};
  });
  await connect(); await click("Read selection"); await click("Generate suggestion");
  expect(container.textContent).toContain("Provider failed");
  await click("Generate suggestion");
  const ids = rewriteIds(); expect(ids).toHaveLength(2); expect(ids[1]).not.toBe(ids[0]);
  expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Suggestion"]')?.value).toBe("Recovered suggestion");
});

test.each([
  ["lost network response", () => new TypeError("Failed to fetch")],
  ["unclassified gateway failure", () => new WordApiError(502, "Gateway unavailable")],
  ["still-running request", () => new WordApiError(409, "This request is still running")],
])("a %s retains the request ID to avoid duplicate charging", async (_label, failure) => {
  installWord(); let attempts = 0;
  api.mockImplementation(async path => {
    if (path !== "rewrite") return sessionResponse(path);
    if (++attempts === 1) throw failure();
    return {text: "Previously completed suggestion"};
  });
  await connect(); await click("Read selection"); await click("Generate suggestion"); await click("Generate suggestion");
  const ids = rewriteIds(); expect(ids).toHaveLength(2); expect(ids[1]).toBe(ids[0]);
  expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Suggestion"]')?.value).toBe("Previously completed suggestion");
});

test("a new explicit generation after success requests a fresh suggestion", async () => {
  installWord();
  api.mockImplementation(async path => path === "rewrite" ? {text: "Suggestion"} : sessionResponse(path));
  await connect(); await click("Read selection"); await click("Generate suggestion"); await click("Generate suggestion");
  const ids = rewriteIds(); expect(ids).toHaveLength(2); expect(ids[1]).not.toBe(ids[0]);
});

test.each([null, {}, {text:42}, {text:""}, {text:"  "}])("an invalid successful suggestion %j retains its request ID", async invalid => {
  installWord(); let attempts=0;
  api.mockImplementation(async path => path === "rewrite" ? (++attempts===1 ? invalid : {text:"Recovered cached suggestion"}) : sessionResponse(path));
  await connect(); await click("Read selection"); await click("Generate suggestion");
  expect(container.querySelector('[aria-label="Suggestion"]')).toBeNull();
  expect(container.textContent).toContain("incomplete suggestion");
  await click("Generate suggestion");
  const ids=rewriteIds(); expect(ids).toHaveLength(2); expect(ids[1]).toBe(ids[0]);
  expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Suggestion"]')?.value).toBe("Recovered cached suggestion");
});

test("session expiry clears captured text and rejects a late generation result", async () => {
  const {range, context} = installWord(); const response = deferred<{text: string}>();
  api.mockImplementation(async path => path === "rewrite" ? response.promise : path === "exchange" ? {token: "secret", expiresAt: Date.now() + 1_000} : sessionResponse(path));
  await connect(); await click("Read selection"); await click("Generate suggestion");
  await act(async () => {await vi.advanceTimersByTimeAsync(30_000);});
  expect(container.textContent).toContain("Your connection expired");
  expect(container.textContent).not.toContain("Connected as");
  expect(container.querySelector("#word-selection")).toBeNull();
  expect(context.trackedObjects.remove).toHaveBeenCalledWith(range);
  await act(async () => {response.resolve({text: "Late private suggestion"});}); await tick();
  expect(container.querySelector('[aria-label="Suggestion"]')).toBeNull();
  expect(container.textContent).not.toContain("Late private suggestion");
});

test("an exchange completing after unmount revokes the newly issued token", async () => {
  const response = deferred<{token: string; expiresAt: number}>();
  api.mockImplementation(async path => path === "exchange" ? response.promise : sessionResponse(path));
  await connect(); await act(async () => root.unmount());
  await act(async () => {response.resolve({token: "late-token", expiresAt: Date.now() + 86400_000});}); await tick();
  expect(api).toHaveBeenCalledWith("revoke", "late-token", {});
});

test("failed revocation keeps the session and offers a working explicit disconnect retry", async () => {
  let attempts = 0;
  api.mockImplementation(async path => {
    if (path === "revoke" && ++attempts === 1) throw new TypeError("Network unavailable");
    return sessionResponse(path);
  });
  await connect(); await click("Disconnect");
  expect(container.textContent).toContain("Could not revoke the connection");
  expect(container.textContent).toContain("Connected as Student");
  await click("Disconnect");
  expect(container.textContent).not.toContain("Connected as Student");
  expect(container.textContent).toContain("Disconnected."); expect(attempts).toBe(2);
});

test("a revoked bearer response clears the session and captured text for reconnection", async () => {
  const {range, context} = installWord();
  api.mockImplementation(async path => {
    if (path === "rewrite") throw new WordApiError(401, "Extension session expired; reconnect");
    return sessionResponse(path);
  });
  await connect(); await click("Read selection"); await click("Generate suggestion");
  expect(container.textContent).not.toContain("Connected as Student");
  expect(container.textContent).toContain("Connect your account");
  expect(container.querySelector("#word-selection")).toBeNull();
  expect(context.trackedObjects.remove).toHaveBeenCalledWith(range);
});


test.each([['Improve clarity','improve'],['Fix grammar','fix'],['Rewrite','rewrite'],['Shorten','shorten']])('one-click %s captures and generates without applying', async (label, intent) => {
  const {context,range}=installWord();
  api.mockImplementation(async path => path==='rewrite'?{text:'Suggested passage'}:sessionResponse(path));
  await connect(); await click(label);
  expect(api).toHaveBeenCalledWith('rewrite','secret',expect.objectContaining({text:'Original passage',intent}));
  expect(context.document.getSelection().insertText).not.toHaveBeenCalled();
  expect(range.insertText).not.toHaveBeenCalled();
  expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Suggestion"]')?.value).toBe('Suggested passage');
});

test('one-click retry retains identity after an ambiguous response', async () => {
  installWord(); let attempts=0;
  api.mockImplementation(async path => { if(path==='rewrite'){if(++attempts===1)throw new Error('Network interrupted');return {text:'Suggestion'};}return sessionResponse(path);});
  await connect();await click('Fix grammar');await click('Fix grammar');
  expect(rewriteIds()).toHaveLength(2);expect(rewriteIds()[0]).toBe(rewriteIds()[1]);
});

test('one-click action does not generate from a stale passage when selection read fails', async () => {
  const {context}=installWord();api.mockImplementation(async path=>sessionResponse(path));
  await connect();await click('Read selection');context.sync.mockRejectedValueOnce(new Error('Select a passage first'));
  await click('Fix grammar');expect(rewriteIds()).toHaveLength(0);expect(container.textContent).toContain('Select a passage first');
});


test('failed one-click read preserves the prior task and ambiguous retry identity', async () => {
  const {context}=installWord();let attempts=0;
  api.mockImplementation(async path=>{if(path==='rewrite'){if(++attempts===1)throw new Error('Network interrupted');return {text:'Recovered result'};}return sessionResponse(path);});
  await connect();await click('Fix grammar');
  context.sync.mockRejectedValueOnce(new Error('No selection'));
  await click('Shorten');await click('Generate suggestion');
  const calls=api.mock.calls.filter(([path])=>path==='rewrite');
  expect(calls).toHaveLength(2);
  expect(calls[1][2]).toEqual(calls[0][2]);
});

test('one-click generation is cancelled when the session expires during capture', async () => {
  const {context,range}=installWord();const pending=deferred<void>();context.sync.mockImplementationOnce(()=>pending.promise);
  api.mockImplementation(async path=>path==='exchange'?{token:'secret',expiresAt:Date.now()+1000}:sessionResponse(path));
  await connect();await click('Fix grammar');
  await act(async()=>{await vi.advanceTimersByTimeAsync(30000);pending.resolve();});await tick();
  expect(rewriteIds()).toHaveLength(0);expect(context.trackedObjects.remove).toHaveBeenCalledWith(range);
  expect(container.querySelector('[aria-label="Suggestion"]')).toBeNull();
});


test.each(['Fix grammar','Generate suggestion'])('timeout unlocks the pane and %s retries the original request', async retry => {
  installWord();let attempts=0;
  api.mockImplementation(async path=>{if(path==='rewrite'){if(++attempts===1)throw new WordApiError(408,'The request took too long. Please retry.');return {text:'Recovered answer'};}return sessionResponse(path);});
  await connect();await click('Fix grammar');
  expect(container.textContent).toContain('request took too long');
  await click(retry);
  expect(rewriteIds()).toHaveLength(2);expect(rewriteIds()[1]).toBe(rewriteIds()[0]);
  expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Suggestion"]')?.value).toBe('Recovered answer');
});


test.each(['Generate suggestion','Fix grammar'])('manual preview after timeout retains request identity for %s', async retry=>{
 installWord();let attempts=0;api.mockImplementation(async path=>{if(path==='rewrite'){if(++attempts===1)throw new WordApiError(408,'Request timed out');return {text:'Recovered'};}return sessionResponse(path);});
 await connect();await click('Fix grammar');await click('Read selection');await click(retry);
 const ids=rewriteIds();expect(ids).toHaveLength(2);expect(ids[1]).toBe(ids[0]);
});

test.each(['text','task'])('a changed %s after timeout still starts a distinct request', async change=>{
 const {range}=installWord();let attempts=0;api.mockImplementation(async path=>{if(path==='rewrite'){if(++attempts===1)throw new WordApiError(408,'Request timed out');return {text:'New suggestion'};}return sessionResponse(path);});
 await connect();await click('Fix grammar');
 if(change==='text')range.text='A different passage';
 await click('Read selection');await click(change==='task'?'Shorten':'Generate suggestion');
 const ids=rewriteIds();expect(ids).toHaveLength(2);expect(ids[1]).not.toBe(ids[0]);
});

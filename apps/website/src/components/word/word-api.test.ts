import {afterEach, expect, test, vi} from "vitest";
import {wordApi, WordApiError, WORD_REQUEST_TIMEOUT_MS} from "./word-api";
afterEach(() => {vi.unstubAllGlobals(); vi.useRealTimers();});

test.each(['{"text":', 'null', '[]', '"not an object"'])('rejects incomplete successful body %s without allowing a new charge', async body => {
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(body,{status:200})));
  await expect(wordApi('rewrite','secret',{})).rejects.toMatchObject({status:200,code:undefined});
});

test('preserves terminal error codes and distinguishes unclassified gateway failures', async () => {
  const fetch=vi.fn().mockResolvedValueOnce(Response.json({error:'Provider failed',code:'AI_REQUEST_FAILED'},{status:502}))
    .mockResolvedValueOnce(new Response('Bad gateway',{status:502}));
  vi.stubGlobal('fetch',fetch);
  await expect(wordApi('rewrite','secret',{})).rejects.toMatchObject({status:502,code:'AI_REQUEST_FAILED'});
  await expect(wordApi('rewrite','secret',{})).rejects.toEqual(new WordApiError(502,'The request failed. Please try again.'));
});
test("Word API uses a bearer token without browser cookies and forwards idempotency keys", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({text: "Revised"})); vi.stubGlobal("fetch", fetch);
  const body = {requestId: "same-request", text: "Original", intent: "fix"};
  await expect(wordApi("rewrite", "secret", body)).resolves.toEqual({text: "Revised"});
  expect(fetch).toHaveBeenCalledWith("/api/postgres/extension/rewrite", expect.objectContaining({credentials: "omit", cache: "no-store", body: JSON.stringify(body), headers: {Authorization: "Bearer secret", "Content-Type": "application/json"}}));
});
test("exchange has no authorization header and backend errors surface safely", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({error: "Connection code expired"}, {status: 401})); vi.stubGlobal("fetch", fetch);
  await expect(wordApi("exchange", null, {code: "one-use", extensionId: null})).rejects.toThrow("Connection code expired");
  expect(fetch.mock.calls[0][1].headers.Authorization).toBeUndefined();
});


test.each(['headers','body'])('times out stalled %s without discarding retry identity and ignores late completion', async stage => {
  vi.useFakeTimers();let signal:AbortSignal|undefined;let finish!:(value:unknown)=>void;
  const pending=new Promise(resolve=>{finish=resolve;});
  vi.stubGlobal('fetch',vi.fn().mockImplementation((_url, options)=>{signal=options.signal;return stage==='headers'?pending:Promise.resolve({ok:true,status:200,json:()=>pending});}));
  const result=wordApi('rewrite','secret',{requestId:'keep-me'});
  const assertion=expect(result).rejects.toMatchObject({status:408,code:undefined});
  await vi.advanceTimersByTimeAsync(WORD_REQUEST_TIMEOUT_MS-1);expect(signal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);await assertion;
  expect(signal?.aborted).toBe(true);expect(vi.getTimerCount()).toBe(0);
  finish(stage==='headers'?Response.json({text:'Late answer'}):{text:'Late answer'});
  await expect(result).rejects.toMatchObject({status:408,code:undefined});
});

test.each(['success','failure'])('cleans up the deadline after a timely %s', async kind => {
  vi.useFakeTimers();let signal:AbortSignal|undefined;
  vi.stubGlobal('fetch',vi.fn().mockImplementation((_url,options)=>{signal=options.signal;return kind==='success'?Promise.resolve(Response.json({text:'Answer'})):Promise.reject(new TypeError('Network failed'));}));
  if(kind==='success')await expect(wordApi('rewrite','secret',{})).resolves.toEqual({text:'Answer'});
  else await expect(wordApi('rewrite','secret',{})).rejects.toThrow('Network failed');
  expect(vi.getTimerCount()).toBe(0);await vi.advanceTimersByTimeAsync(WORD_REQUEST_TIMEOUT_MS);expect(signal?.aborted).toBe(false);
});

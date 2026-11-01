import {afterEach,expect,test,vi} from 'vitest';
import {boundedText,jsonBody} from './http';
import {signPayloadForTest,snap} from './payments/providers/snap';
const webhook=vi.hoisted(()=>vi.fn<(raw:string,headers:Headers)=>Promise<{processed:boolean}>>(async()=>({processed:true})));
vi.mock('./billing',()=>({billingService:()=>({webhook})}));
vi.mock('./auth',()=>({postgresAuth:()=>{throw new Error('Webhook must not require a session');}}));
vi.mock('./db',async importOriginal=>({...await importOriginal<typeof import('./db')>(),database:()=>({})}));
import {POST} from '../../app/api/postgres/billing/[...path]/route';
afterEach(()=>{vi.clearAllMocks();vi.unstubAllEnvs();});

test('streamed Unicode webhook text retains its valid original signature',async()=>{
 const raw=' {"id":"unicode","type":"test","data":"é 📝"}\n',secret='test-webhook-secret';
 vi.stubEnv('SNAP_WEBHOOK_SECRET',secret);
 const signature=await signPayloadForTest({rawBody:raw,secret,timestamp:Math.floor(Date.now()/1000)});
 const bytes=new TextEncoder().encode(raw),stream=new ReadableStream<Uint8Array>({start(controller){for(const byte of bytes)controller.enqueue(Uint8Array.of(byte));controller.close();}});
 await POST(new Request('https://app.test/api/postgres/billing/webhook',{method:'POST',headers:{'x-snap-signature':signature},body:stream,duplex:'half'} as RequestInit & {duplex:string}),{params:Promise.resolve({path:['webhook']})});
 const [received,headers]=webhook.mock.calls[0];expect(received).toBe(raw);
 await expect(snap.verifyWebhook(received,headers)).resolves.toMatchObject({id:'unicode'});
});

test.each([true,false])('oversized webhook cancels without waiting on failed cleanup (declared=%s)',async declared=>{
 const cancel=vi.fn(async()=>{throw new Error('Connection already closed');});
 const stream=new ReadableStream<Uint8Array>({pull(controller){controller.enqueue(new Uint8Array(1000001));},cancel});
 const headers=declared?{'content-length':'1000001'}:{};
 const request=new Request('https://app.test/api/postgres/billing/webhook',{method:'POST',headers,body:stream,duplex:'half'} as RequestInit & {duplex:string});
 const result=await POST(request,{params:Promise.resolve({path:['webhook']})});
 expect(result.status).toBe(413);expect(webhook).not.toHaveBeenCalled();expect(cancel).toHaveBeenCalledOnce();expect(request.body?.locked).toBe(false);
});

test.each([undefined,'1'])('webhook rejects oversized streamed bytes with Content-Length %s before verification',async declared=>{
 const cancel=vi.fn();let chunks=0;
 const stream=new ReadableStream<Uint8Array>({pull(controller){chunks++;controller.enqueue(new Uint8Array(600000));},cancel});
 const headers=new Headers();if(declared)headers.set('content-length',declared);
 const request=new Request('https://app.test/api/postgres/billing/webhook',{method:'POST',headers,body:stream,duplex:'half'} as RequestInit & {duplex:string});
 const result=await POST(request,{params:Promise.resolve({path:['webhook']})});
 expect(result.status).toBe(413);expect(webhook).not.toHaveBeenCalled();expect(cancel).toHaveBeenCalledOnce();expect(chunks).toBeLessThanOrEqual(3);
});

test('webhook accepts the exact byte limit and preserves raw text and signature headers',async()=>{
 const raw=' '.repeat(999998)+'{}',headers={'x-snap-signature':'original-signature'};
 const result=await POST(new Request('https://app.test/api/postgres/billing/webhook',{method:'POST',headers,body:raw}),{params:Promise.resolve({path:['webhook']})});
 expect(result.status).toBe(200);expect(webhook.mock.calls[0]?.[0]).toBe(raw);
 expect((webhook.mock.calls[0]?.[1] as Headers).get('x-snap-signature')).toBe('original-signature');
});

test('bounded text counts UTF-8 bytes and preserves characters split between chunks',async()=>{
 const bytes=new TextEncoder().encode('é');
 const request=()=>new Request('https://app.test',{method:'POST',body:new ReadableStream({start(controller){controller.enqueue(bytes.slice(0,1));controller.enqueue(bytes.slice(1));controller.close();}}),duplex:'half'} as RequestInit & {duplex:string});
 expect(await boundedText(request(),2)).toBe('é');await expect(boundedText(request(),1)).rejects.toMatchObject({status:413});
});

test('JSON requests retain their origin, type, and parse guards after sharing the bounded reader',async()=>{
 const request=(body:string,headers:Record<string,string>)=>new Request('https://app.test',{method:'POST',headers,body});
 const headers={origin:'https://app.test','content-type':'application/json'};
 expect(await jsonBody(request('{"ok":true}',headers),'https://app.test')).toEqual({ok:true});
 await expect(jsonBody(request('{}',{...headers,origin:'https://other.test'}),'https://app.test')).rejects.toMatchObject({status:403});
 await expect(jsonBody(request('{}',{origin:headers.origin}),'https://app.test')).rejects.toMatchObject({status:415});
 await expect(jsonBody(request('bad',headers),'https://app.test')).rejects.toMatchObject({status:400});
});

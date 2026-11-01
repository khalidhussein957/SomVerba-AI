import {afterEach,describe,expect,test,vi} from 'vitest';
import {parseSignatureHeader,signPayloadForTest,snap,verifyWebhookSignature} from '../apps/website/src/server/postgres/payments/providers/snap';
import {getProvider} from '../apps/website/src/server/postgres/payments/provider';
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();vi.unstubAllEnvs();});

test.each(['headers','body'])('SNAP aborts stalled response %s and clears its deadline',async stage=>{
 vi.useFakeTimers();vi.stubEnv('SNAP_API_BASE_URL','https://snap.test');vi.stubEnv('SNAP_SECRET_KEY','test');
 let signal:AbortSignal|undefined;
 vi.stubGlobal('fetch',async(_url:string,init:RequestInit)=>{
  signal=init.signal!;
  if(stage==='headers')return new Promise<Response>((_resolve,reject)=>signal!.addEventListener('abort',()=>reject(signal!.reason),{once:true}));
  return new Response(new ReadableStream({start(controller){signal!.addEventListener('abort',()=>controller.error(signal!.reason),{once:true});}}));
 });
 const pending=snap.createCustomer({metadata:{},idempotencyKey:'stable-customer'});
 const rejected=expect(pending).rejects.toThrow('SNAP request timed out');
 await vi.advanceTimersByTimeAsync(15000);await rejected;
 expect(signal?.aborted).toBe(true);expect(vi.getTimerCount()).toBe(0);
});

test('SNAP clears the deadline after a successful response',async()=>{
 vi.useFakeTimers();vi.stubEnv('SNAP_API_BASE_URL','https://snap.test');vi.stubEnv('SNAP_SECRET_KEY','test');
 vi.stubGlobal('fetch',async()=>new Response('{"id":"customer"}'));
 expect(await snap.createCustomer({metadata:{},idempotencyKey:'stable-customer'})).toEqual({id:'customer'});
 expect(vi.getTimerCount()).toBe(0);
});
describe('current PostgreSQL payment provider request contracts',()=>{
 function requests(routes:Record<string,unknown>){
  vi.stubEnv('SNAP_API_BASE_URL','https://snap.test/');vi.stubEnv('SNAP_SECRET_KEY','sk_test_shape');
  const calls:{url:string;method:string;body:Record<string,unknown>;headers:Record<string,string>}[]=[];
  vi.stubGlobal('fetch',async(url:string,init:RequestInit)=>{const key=`${init.method} ${new URL(url).pathname}`,route=routes[key];calls.push({url,method:String(init.method),body:JSON.parse(String(init.body??'{}')),headers:init.headers as Record<string,string>});return new Response(JSON.stringify(Array.isArray(route)?route.shift():route??{}),{status:route===undefined?404:200});});return calls;
 }
 test('configured provider authenticates the exact signed body and rejects invalid signatures',async()=>{
  expect(getProvider()).toBe(snap);vi.stubEnv('SNAP_WEBHOOK_SECRET','whsec_test');const raw=JSON.stringify({id:'event',type:'test',livemode:false,data:{}}),signature=await signPayloadForTest({rawBody:raw,secret:'whsec_test',timestamp:Math.floor(Date.now()/1000)});
  expect(await snap.verifyWebhook(raw,new Headers({'X-SNAP-Signature':signature}))).toMatchObject({id:'event'});
  await expect(snap.verifyWebhook(raw+' ',new Headers({'X-SNAP-Signature':signature}))).rejects.toThrow();
 });
 test('customer and subscription preserve amounts, identity keys and invoice send sequence',async()=>{
  const calls=requests({'POST /v1/customers':{id:'customer'},'POST /v1/subscriptions':{id:'sub',latest_invoice_id:'invoice'},'GET /v1/invoices/invoice':[{id:'invoice',status:'draft'},{id:'invoice',status:'open',hosted_invoice_url:'https://pay.test/invoice'}],'POST /v1/invoices/invoice/send':{id:'invoice'}});
  await snap.createCustomer({email:'shape@test.example',metadata:{accountId:'user:one'},idempotencyKey:'customer:one'});
  const result=await snap.createSubscription({customerId:'customer',priceId:'price',metadata:{planKey:'pro'},idempotencyKey:'subscription:one'});
  expect(result.payUrl).toBe('https://pay.test/invoice');expect(calls.map(c=>`${c.method} ${new URL(c.url).pathname}`)).toEqual(['POST /v1/customers','POST /v1/subscriptions','GET /v1/invoices/invoice','POST /v1/invoices/invoice/send','GET /v1/invoices/invoice']);
  expect(calls[0].body).toMatchObject({email:'shape@test.example',currency:'USD',metadata:{accountId:'user:one'}});expect(calls[1].body).toMatchObject({customerId:'customer',priceId:'price',currency:'USD'});
  expect(calls[0].headers['Idempotency-Key']).toBe('customer:one');expect(calls[1].headers['Idempotency-Key']).toBe('subscription:one');expect(calls[0].headers.Authorization).toBe('Bearer sk_test_shape');
 });
 test('cancel and resume preserve encoded subscription identities and cancellation intent',async()=>{
  const calls=requests({'POST /v1/subscriptions/sub%2Fx%201/cancel':{},'POST /v1/subscriptions/sub%2Fx%201/resume':{}});await snap.cancelSubscription('sub/x 1',{atPeriodEnd:true});await snap.cancelSubscription('sub/x 1',{atPeriodEnd:false});await snap.resumeSubscription('sub/x 1');expect(calls.map(c=>c.body)).toEqual([{at_period_end:true},{at_period_end:false},{}]);expect(calls[0].headers['Idempotency-Key']).not.toBe(calls[1].headers['Idempotency-Key']);
 });
 test('portal and prepaid checkout preserve exact wire shapes',async()=>{
  const calls=requests({'POST /v1/portal_sessions':{id:'portal',url:'https://portal.test'},'POST /v1/checkout/sessions':{id:'checkout',url:'https://pay.test'}});await snap.createPortalSession({customerId:'customer',returnUrl:'https://app.test/billing',expiresInSeconds:3600});await snap.createOneTimeCheckout({amountCents:2500,successUrl:'https://app.test/ok',cancelUrl:'https://app.test/no',metadata:{kind:'credits'},idempotencyKey:'order:one'});
  expect(calls[0].body).toEqual({customerId:'customer',returnUrl:'https://app.test/billing',expiresIn:3600});expect(calls[1].body).toEqual({amount:2500,currency:'USD',successUrl:'https://app.test/ok',cancelUrl:'https://app.test/no',metadata:{kind:'credits'}});expect(calls[1].headers['Idempotency-Key']).toBe('order:one');
 });
});
describe("SNAP webhook signature verification", () => {
  test("parseSignatureHeader extracts timestamp + v1 signatures", () => {
    const parsed = parseSignatureHeader("t=1738972800,v1=deadbeef");
    expect(parsed).not.toBeNull();
    expect(parsed?.timestamp).toBe(1738972800);
    expect(parsed?.signatures).toEqual(["deadbeef"]);
  });

  test("parseSignatureHeader rejects missing timestamp or signature", () => {
    expect(parseSignatureHeader("v1=abc")).toBeNull();
    expect(parseSignatureHeader("t=123")).toBeNull();
    expect(parseSignatureHeader("garbage")).toBeNull();
  });

  test("verifyWebhookSignature accepts a valid signature", async () => {
    const body = JSON.stringify({ id: "evt_1", type: "test" });
    const secret = "whsec_test_only";
    const timestamp = Math.floor(Date.now() / 1000);
    const header = await signPayloadForTest({
      rawBody: body,
      secret,
      timestamp,
    });
    expect(
      await verifyWebhookSignature({
        rawBody: body,
        signatureHeader: header,
        secret,
      }),
    ).toBe(true);
  });

  test("verifyWebhookSignature rejects wrong secret", async () => {
    const body = JSON.stringify({ id: "evt_2" });
    const header = await signPayloadForTest({
      rawBody: body,
      secret: "correct",
      timestamp: Math.floor(Date.now() / 1000),
    });
    expect(
      await verifyWebhookSignature({
        rawBody: body,
        signatureHeader: header,
        secret: "wrong",
      }),
    ).toBe(false);
  });

  test("verifyWebhookSignature rejects tampered body", async () => {
    const secret = "whsec_test";
    const timestamp = Math.floor(Date.now() / 1000);
    const header = await signPayloadForTest({
      rawBody: "{\"id\":\"a\"}",
      secret,
      timestamp,
    });
    expect(
      await verifyWebhookSignature({
        rawBody: "{\"id\":\"b\"}",
        signatureHeader: header,
        secret,
      }),
    ).toBe(false);
  });

  test("verifyWebhookSignature rejects stale timestamp beyond tolerance", async () => {
    const secret = "whsec_test";
    const staleTs = Math.floor(Date.now() / 1000) - 3600;
    const header = await signPayloadForTest({
      rawBody: "{}",
      secret,
      timestamp: staleTs,
    });
    expect(
      await verifyWebhookSignature({
        rawBody: "{}",
        signatureHeader: header,
        secret,
        toleranceSeconds: 300,
      }),
    ).toBe(false);
  });
});

// ─── Provider interface ───────────────────────────────────────────

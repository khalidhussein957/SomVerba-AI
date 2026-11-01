import {dropTestDatabase} from "./test-database";
import {afterAll,afterEach,beforeAll,expect,test,vi} from 'vitest';
import {Pool} from 'pg';
import {getMigrations} from 'better-auth/db/migration';
import {createPostgresAuth} from './auth';
import {migrateSchema} from './schema';
import {billingService} from './billing';
import {signPayloadForTest} from './payments/providers/snap';

const url=new URL(process.env.POSTGRES_TEST_URL??'postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test');
if(!['localhost','127.0.0.1'].includes(url.hostname)||url.port!=='55432'||url.pathname!=='/somverba_test')throw new Error('Only disposable local PostgreSQL tests are allowed');
const admin=new Pool({connectionString:url.toString()}),name=`sv_billing_timeout_${crypto.randomUUID().replaceAll('-','')}`;
url.pathname=`/${name}`;const db=new Pool({connectionString:url.toString()});
beforeAll(async()=>{
 await admin.query(`CREATE DATABASE "${name}"`);
 const auth=createPostgresAuth(db,{url:'http://localhost:3200',secret:'test-secret-at-least-thirty-two-characters',sendOtp:async()=>{}});
 await (await getMigrations(auth.options)).runMigrations();await migrateSchema(db);
 for(const user of ['subscription','credits'])await db.query('INSERT INTO sv_auth_user(id,name,email,"emailVerified","createdAt","updatedAt") VALUES($1,$1,$2,true,now(),now())',[user,`${user}@test.example`]);
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
afterAll(async()=>{await db.end();await dropTestDatabase(admin,name);await admin.end();});

test.each(['subscription','credits'] as const)('%s checkout recovers provider acceptance after a response timeout without duplicate purchases',async kind=>{
 vi.stubEnv('SNAP_API_BASE_URL','https://snap.test');vi.stubEnv('SNAP_SECRET_KEY','test');
 vi.stubEnv('SNAP_WEBHOOK_SECRET','webhook-test');vi.stubEnv('NEON_AUTH_URL','https://app.test');
 const service=billingService(db);await service.accountSummary(kind);
 await db.query("UPDATE sv_plans SET config=config||'{\"snapPriceIdMonthly\":\"price-pro\"}'::jsonb WHERE key='pro'");
 const requestId=crypto.randomUUID(),target=kind==='subscription'?'/v1/subscriptions':'/v1/checkout/sessions';
 const accepted=new Map<string,{body:string;value:Record<string,string>}>(),calls:string[]=[];
 let timedOut=false;
 vi.stubGlobal('fetch',async(raw:string,init:RequestInit)=>{
  const path=new URL(raw).pathname;
  if(init.method==='GET'&&path==='/v1/invoices/invoice-one')return Response.json({id:'invoice-one',hosted_invoice_url:'https://pay.test/invoice-one'});
  if(init.method!=='POST'||!['/v1/customers',target].includes(path))throw new Error(`Unexpected provider request: ${path}`);
  const key=new Headers(init.headers).get('idempotency-key');expect(key).toBeTruthy();calls.push(key!);
  const body=String(init.body),prior=accepted.get(key!);
  if(prior)expect(body).toBe(prior.body);
  const value:Record<string,string>=prior?.value??(path==='/v1/customers'?{id:'customer-one'}:kind==='subscription'?{id:'subscription-one',latest_invoice_id:'invoice-one'}:{id:'checkout-one',url:'https://pay.test/checkout-one'});
  accepted.set(key!,{body,value});
  if(path===target&&!timedOut){
   timedOut=true;
   // The provider has already accepted the operation. Its response body hangs
   // until the real SNAP adapter's 15-second deadline aborts consumption.
   return new Response(new ReadableStream({start(controller){init.signal!.addEventListener('abort',()=>controller.error(init.signal!.reason),{once:true});}}));
  }
  return Response.json(value);
 });
 const input=kind==='subscription'?{requestId,planKey:'pro',interval:'month'}:{requestId,packKey:'credits_100'};
 const checkout=()=>kind==='subscription'?service.checkout(kind,input):service.buyCredits(kind,input);
 await expect(checkout()).rejects.toThrow('SNAP request timed out');
 const table=kind==='subscription'?'sv_checkout_requests':'sv_credit_orders';
 expect((await db.query(`SELECT id FROM ${table} WHERE id=$1`,[requestId])).rowCount).toBe(0);
 expect(await service.accountSummary(kind)).toMatchObject({planKey:'free',credits:0});
 expect((await db.query('SELECT customer_id,subscription_id FROM sv_billing_accounts WHERE user_id=$1',[kind])).rows[0]).toEqual({customer_id:null,subscription_id:null});
 const recovered=await checkout();expect(recovered.url).toBe(kind==='subscription'?'https://pay.test/invoice-one':'https://pay.test/checkout-one');
 const externalKey=`${kind==='subscription'?'subscription':'credits'}:${requestId}`;
 expect(calls.filter(key=>key===externalKey)).toHaveLength(2);
 expect(accepted.size).toBe(kind==='subscription'?2:1);
 const beforeRepeat=calls.length;expect(await checkout()).toEqual(recovered);expect(calls).toHaveLength(beforeRepeat);
 expect((await db.query(`SELECT id FROM ${table} WHERE id=$1`,[requestId])).rowCount).toBe(1);
 expect(await service.accountSummary(kind)).toMatchObject({planKey:'free',credits:0});
 // Only a signed payment confirmation grants access/credits, once.
 const event=JSON.stringify({id:`paid-${kind}`,type:kind==='subscription'?'invoice.paid':'checkout.session.completed',created:Math.floor(Date.now()/1000),data:kind==='subscription'?{id:'invoice-one',subscription_id:'subscription-one',total:1200,currency:'USD'}:{id:'checkout-one',transaction_id:'payment-one',amount:200,currency:'USD',metadata:{orderId:requestId}}});
 const signature=await signPayloadForTest({rawBody:event,secret:'webhook-test',timestamp:Math.floor(Date.now()/1000)}),headers=new Headers({'x-snap-signature':signature});
 await service.webhook(event,headers);await service.webhook(event,headers);
 expect(await service.accountSummary(kind)).toMatchObject(kind==='subscription'?{planKey:'pro',credits:0}:{planKey:'free',credits:100});
 expect((await db.query('SELECT id FROM sv_billing_events WHERE id=$1',[`paid-${kind}`])).rowCount).toBe(1);
 if(kind==='credits')expect((await db.query("SELECT id FROM sv_credit_ledger WHERE account_id=$1 AND reason='purchase'",[`user:${kind}`])).rowCount).toBe(1);
});

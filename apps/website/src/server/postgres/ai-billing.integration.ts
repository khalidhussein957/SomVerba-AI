import {dropTestDatabase} from "./test-database";
import {afterAll,beforeAll,expect,test,vi} from 'vitest';
import {Pool} from 'pg';
import {getMigrations} from 'better-auth/db/migration';
import {createPostgresAuth} from './auth';
import {migrateSchema} from './schema';
import {aiService,expirePending} from './ai';
import {billingService,assertWorkspaceCanDelete} from './billing';
import {workspaceService} from './workspaces';
import {workspaceOperation} from './workspace-operations';
import {documentService} from './documents';
import {assertDocumentQuota,assertFileStorageQuota,reserveResearchQuery} from './entitlements';
import {transaction} from './db';
import {adminService} from './admin';
import type {PaymentProvider} from './payments/provider';
const url=new URL(process.env.POSTGRES_TEST_URL??'postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test');
if(!['localhost','127.0.0.1'].includes(url.hostname)||url.port!=='55432'||url.pathname!=='/somverba_test')throw new Error('Only disposable local PostgreSQL tests are allowed');
const admin=new Pool({connectionString:url.toString()}),name=`sv_ai_test_${crypto.randomUUID().replaceAll('-','')}`;url.pathname=`/${name}`;
const db=new Pool({connectionString:url.toString()});
const auth=createPostgresAuth(db,{url:'http://localhost:3200',secret:'test-secret-at-least-thirty-two-characters',sendOtp:async()=>{}});
const result={text:'A useful answer',model:'gpt-4o-mini',provider:'openai' as const,inputTokens:20,outputTokens:10,attempts:[]};
beforeAll(async()=>{await admin.query(`CREATE DATABASE "${name}"`);await (await getMigrations(auth.options)).runMigrations();await migrateSchema(db);for(const id of ['owner','outsider','failed','credit'])await db.query('INSERT INTO sv_auth_user(id,name,email,"emailVerified","createdAt","updatedAt") VALUES($1,$1,$2,true,now(),now())',[id,`${id}@test.example`]);});
afterAll(async()=>{vi.unstubAllEnvs();await db.end();await dropTestDatabase(admin,name);await admin.end();});
test('chat retries save one pair, charge once and reject reused identities or foreign conversations',async()=>{
 const generate=vi.fn(async()=>result),ai=aiService(db,generate),conversation=await ai.createConversation('owner',{requestId:crypto.randomUUID()});
 const input={requestId:crypto.randomUUID(),conversationId:conversation.id,feature:'chat',text:'Hello'};
 await ai.generate('owner',input);await ai.generate('owner',input);expect(generate).toHaveBeenCalledTimes(1);
 expect((await ai.messages('owner',conversation.id)).items.map(m=>m.role)).toEqual(['assistant','user']);
 expect((await billingService(db).usage('owner')).smallCount).toBe(1);
 await expect(ai.generate('owner',{...input,text:'Different'})).rejects.toMatchObject({status:409});
 await expect(ai.messages('outsider',conversation.id)).rejects.toMatchObject({status:404});
 await expect(ai.removeConversation('outsider',conversation.id)).rejects.toMatchObject({status:404});
});
test('provider failures and empty responses refund reserved allowance',async()=>{
 const input={requestId:crypto.randomUUID(),feature:'fix',text:'Fix this'};
 await expect(aiService(db,async()=>{throw new Error('provider offline');}).generate('failed',input)).rejects.toMatchObject({status:502,code:'AI_REQUEST_FAILED'});
 await expect(aiService(db,async()=>result).generate('failed',input)).rejects.toMatchObject({status:409,code:'AI_REQUEST_FAILED'});
 await expect(aiService(db,async()=>({...result,text:''})).generate('failed',{...input,requestId:crypto.randomUUID()})).rejects.toMatchObject({status:502});
 await expect(aiService(db,async()=>result).generate('failed',{...input,requestId:crypto.randomUUID()},text=>{JSON.parse(text);})).rejects.toMatchObject({status:502});
 expect((await billingService(db).usage('failed')).smallCount).toBe(0);
 expect((await db.query("SELECT status FROM sv_ai_requests WHERE user_id='failed'")).rows.every(r=>r.status==='failed')).toBe(true);
});
test('a new request retries a terminal failure and repeated delivery charges once',async()=>{
 const user='word-retry';
 await db.query('INSERT INTO sv_auth_user(id,name,email,"emailVerified","createdAt","updatedAt") VALUES($1,$1,$2,true,now(),now())',[user,`${user}@test.example`]);
 const input={requestId:crypto.randomUUID(),feature:'fix',text:'Fix this'};
 await expect(aiService(db,async()=>{throw new Error('offline');}).generate(user,input)).rejects.toMatchObject({code:'AI_REQUEST_FAILED'});
 const retry={...input,requestId:crypto.randomUUID()};
 const recovered=aiService(db,async()=>result);
 await recovered.generate(user,retry);
 await recovered.generate(user,retry);
 expect((await billingService(db).usage(user)).smallCount).toBe(1);
});
test('a committed completion with a lost acknowledgement is recovered without refund or another charge',async()=>{
 const user='word-commit-ack';
 await db.query('INSERT INTO sv_auth_user(id,name,email,"emailVerified","createdAt","updatedAt") VALUES($1,$1,$2,true,now(),now())',[user,`${user}@test.example`]);
 let loseReply=true;
 // Execute real PostgreSQL COMMIT, then simulate the connection losing its
 // acknowledgement. The service must not mark that completed request failed.
 const uncertainDb={query:db.query.bind(db),connect:async()=>{
   const client=await db.connect();let completing=false;
   return {release:()=>client.release(),query:async(sql:string,values?:unknown[])=>{
     const result=await client.query(sql,values);
     if(sql.startsWith("UPDATE sv_ai_requests SET status='completed'"))completing=true;
     if(sql==='COMMIT'&&completing&&loseReply){loseReply=false;throw new Error('Lost completion acknowledgement');}
     return result;
   }};
 }} as unknown as Pool;
 const generate=vi.fn(async()=>result),service=aiService(uncertainDb,generate);
 const input={requestId:crypto.randomUUID(),text:'Original passage',intent:'fix' as const};
 await expect(service.rewrite(user,input)).rejects.toMatchObject({status:502,code:undefined});
 expect((await db.query('SELECT status FROM sv_ai_requests WHERE id=$1',[input.requestId])).rows[0].status).toBe('completed');
 expect((await billingService(db).usage(user)).smallCount).toBe(1);
 await expect(service.rewrite(user,input)).resolves.toMatchObject({text:result.text,requestId:input.requestId});
 expect(generate).toHaveBeenCalledTimes(1);
 expect((await billingService(db).usage(user)).smallCount).toBe(1);
});
test('billing status remains free before payment and stale events cannot revive canceled subscriptions',async()=>{
 const provider={verifyWebhook:async(raw:string)=>({id:JSON.parse(raw).id,type:'subscription',livemode:false}),normalizeEvent:(raw:string)=>JSON.parse(raw).event} as unknown as PaymentProvider;
 const billing=billingService(db,provider);await billing.accountSummary('outsider');
 await db.query("UPDATE sv_billing_accounts SET plan_key='pro',subscription_id='sub-test',status='incomplete' WHERE user_id='outsider'");
 expect((await billing.accountSummary('outsider')).planKey).toBe('free');
 const updated={kind:'subscription.updated',providerSubscriptionId:'sub-test',status:'active',occurredAt:2000,metadata:{}};
 await billing.webhook(JSON.stringify({id:'active',event:updated}),new Headers());expect((await billing.accountSummary('outsider')).planKey).toBe('pro');
 await billing.webhook(JSON.stringify({id:'cancel',event:{kind:'subscription.deleted',providerSubscriptionId:'sub-test',occurredAt:3000,metadata:{}}}),new Headers());
 await billing.webhook(JSON.stringify({id:'late',event:{...updated,occurredAt:1000}}),new Headers());
 await billing.webhook(JSON.stringify({id:'revive',event:{...updated,occurredAt:4000}}),new Headers());expect((await billing.accountSummary('outsider')).planKey).toBe('free');
});
test('pending conversation serialization and deletion refund prevent late assistant saves',async()=>{
 let release!:(value:typeof result)=>void;const pending=new Promise<typeof result>(resolve=>{release=resolve;});let entered!:()=>void;const ready=new Promise<void>(resolve=>{entered=resolve;});
 const ai=aiService(db,async()=>{entered();return pending;}),conversation=await ai.createConversation('outsider',{requestId:crypto.randomUUID()});
 const input={requestId:crypto.randomUUID(),feature:'chat',text:'Hello',conversationId:conversation.id};const running=ai.generate('outsider',input);const rejected=expect(running).rejects.toMatchObject({status:409});await ready;
 await expect(ai.generate('outsider',{...input,requestId:crypto.randomUUID()})).rejects.toMatchObject({status:409});
 await ai.removeConversation('outsider',conversation.id);release(result);await rejected;expect((await billingService(db).usage('outsider')).smallCount).toBe(0);
});
test('expired reservations refund once and reject late completion',async()=>{
 let release!:(value:typeof result)=>void;const pending=new Promise<typeof result>(resolve=>{release=resolve;});let entered!:()=>void;const ready=new Promise<void>(resolve=>{entered=resolve;});
 const input={requestId:crypto.randomUUID(),feature:'fix',text:'Text'},running=aiService(db,async()=>{entered();return pending;}).generate('failed',input);const rejected=expect(running).rejects.toMatchObject({status:409});await ready;
 await db.query("UPDATE sv_ai_requests SET expires_at=now()-interval '1 second' WHERE id=$1",[input.requestId]);await expirePending(db,'failed');await expirePending(db,'failed');release(result);await rejected;
 expect((await billingService(db).usage('failed')).smallCount).toBe(0);
});
test('prepaid credit refunds are exact after quota exhaustion',async()=>{
 await billingService(db).usage('credit');await db.query("UPDATE sv_billing_accounts SET credits=10 WHERE user_id='credit'");
 await db.query("UPDATE sv_plans SET config=jsonb_set(config,'{monthlyQuotaSmall}','0') WHERE key='free'");
 await expect(aiService(db,async()=>{throw new Error('offline');}).generate('credit',{requestId:crypto.randomUUID(),feature:'fix',text:'Text'})).rejects.toMatchObject({status:502});
 expect((await billingService(db).credits('credit')).balance).toBe(10);expect((await billingService(db).credits('credit')).ledger.map(x=>x.delta)).toEqual([1,-1]);
 await db.query("UPDATE sv_plans SET config=jsonb_set(config,'{monthlyQuotaSmall}','20') WHERE key='free'");
});
test('admin access fails closed and unverified accounts cannot reserve AI',async()=>{
 await expect(adminService(db).stats('owner')).rejects.toMatchObject({status:403});await db.query('UPDATE sv_auth_user SET "emailVerified"=false WHERE id=$1',['failed']);
 await expect(aiService(db,async()=>result).generate('failed',{requestId:crypto.randomUUID(),feature:'fix',text:'Text'})).rejects.toMatchObject({status:401});
});
test('verified credit webhooks require exact order payment and grant once across event retries',async()=>{
 const provider={verifyWebhook:async(raw:string)=>({id:JSON.parse(raw).id,type:'payment',livemode:false}),normalizeEvent:(raw:string)=>JSON.parse(raw).event} as unknown as PaymentProvider;
 const billing=billingService(db,provider),order=crypto.randomUUID();await billing.accountSummary('owner');
 await db.query("INSERT INTO sv_credit_orders(id,account_id,user_id,pack_key,credits,amount_cents,checkout_id,status) VALUES($1,'user:owner','owner','small',100,500,'checkout-test','pending')",[order]);
 const event={kind:'payment.succeeded',paymentId:'payment-test',checkoutId:'checkout-test',amountCents:500,currency:'usd',metadata:{orderId:order}};
 await expect(billing.webhook(JSON.stringify({id:'wrong',event:{...event,amountCents:1}}),new Headers())).rejects.toMatchObject({status:400});
 const raw=JSON.stringify({id:'paid',event});await billing.webhook(raw,new Headers());await billing.webhook(raw,new Headers());await billing.webhook(JSON.stringify({id:'paid-again',event}),new Headers());
 expect((await billing.credits('owner')).balance).toBe(100);expect((await billing.credits('owner')).ledger.filter(x=>x.reason==='purchase')).toHaveLength(1);
 await expect(billing.webhook(JSON.stringify({id:'paid',event:{...event,paymentId:'different'}}),new Headers())).rejects.toMatchObject({status:409});
});
test('team seat changes require workspace administrator and preserve current membership',async()=>{
 const workspace=await workspaceService(db).create('owner',{requestId:crypto.randomUUID(),name:'Paid team'});
 await db.query("INSERT INTO sv_memberships(workspace_id,user_id,role) VALUES($1,'outsider','viewer')",[workspace.id]);
 const setSeatQuantity=vi.fn(async()=>({itemId:'seat-item'})),provider={setSeatQuantity} as unknown as PaymentProvider,billing=billingService(db,provider);
 await billing.accountSummary('owner',workspace.id);
 await db.query("UPDATE sv_billing_accounts SET plan_key='team',status='active',subscription_id='sub-team',interval='month' WHERE workspace_id=$1",[workspace.id]);
 await db.query("UPDATE sv_plans SET config=jsonb_set(config,'{snapSeatPriceIdMonthly}','\"seat-price\"') WHERE key='team'");
 await expect(billing.seats('outsider',{workspaceId:workspace.id,seatCount:5})).rejects.toMatchObject({status:403});
 await expect(billing.seats('owner',{workspaceId:workspace.id,seatCount:1})).rejects.toMatchObject({status:400});
 await billing.seats('owner',{workspaceId:workspace.id,seatCount:5});await billing.seats('owner',{workspaceId:workspace.id,seatCount:5});
 expect(setSeatQuantity).toHaveBeenCalledTimes(1);expect((await billing.accountSummary('owner',workspace.id)).seatCount).toBe(5);
});
test('streaming startup failure uses fallback and completed stream replays without another provider call',async()=>{
 const generate=vi.fn(async()=>result),stream=vi.fn(()=>{throw new Error('provider unavailable');}),ai=aiService(db,generate,stream),events:Record<string,unknown>[]=[];
 const input={requestId:crypto.randomUUID(),feature:'fix',text:'Fix this sentence'};await ai.stream('owner',input,e=>events.push(e));
 expect(events.some(e=>e.done===true)).toBe(true);expect(events.filter(e=>e.chunk).map(e=>e.chunk).join('')).toBe(result.text);
 await ai.stream('owner',input,()=>{});expect(generate).toHaveBeenCalledTimes(1);expect(stream).toHaveBeenCalledTimes(1);
});
test('assistant tools only expose accessible source records and save the final answer',async()=>{
 const privateWorkspace=await workspaceService(db).create('outsider',{requestId:crypto.randomUUID(),name:'Private'});
 await db.query("INSERT INTO sv_sources(id,workspace_id,metadata,created_by,provider) VALUES($1,$2,$3,'outsider','manual')",[crypto.randomUUID(),privateWorkspace.id,{title:'Hidden paper',content:'secret matching content'}]);
 let calls=0;const generate=vi.fn(async(args)=>{calls++;if(calls===1)return {...result,text:JSON.stringify({tool:'search_sources',args:{query:'secret'}})};expect(JSON.stringify(args.messages)).not.toContain('Hidden paper');return result;});
 const ai=aiService(db,generate),conversation=await ai.createConversation('owner',{requestId:crypto.randomUUID()});await ai.chat('owner',{requestId:crypto.randomUUID(),conversationId:conversation.id,message:'Find secret sources'});
 expect(generate).toHaveBeenCalledTimes(2);expect((await ai.messages('owner',conversation.id)).items[0].content).toBe(result.text);
});
test('conversation pagination keeps same-millisecond identities without dropping pairs',async()=>{
 const ai=aiService(db);const ids:string[]=[];for(let i=0;i<35;i++){const id=crypto.randomUUID();ids.push(id);await ai.createConversation('credit',{requestId:id});}
 await db.query("UPDATE sv_conversations SET updated_at='2026-01-01T00:00:00.123456Z' WHERE user_id='credit'");
 const first=await ai.conversations('credit'),second=await ai.conversations('credit',first.nextCursor);expect(first.items).toHaveLength(30);expect(second.items).toHaveLength(5);
 expect(new Set([...first.items,...second.items].map(row=>row.id))).toEqual(new Set(ids));
});
test('document, storage and monthly research limits fail closed at exact caps',async()=>{
 await db.query("UPDATE sv_plans SET config=config || '{\"maxDocuments\":0,\"maxFileStorageMb\":0,\"monthlyResearchQueries\":1}'::jsonb WHERE key='free'");
 await expect(transaction(db,tx=>assertDocumentQuota(tx,'credit'))).rejects.toMatchObject({status:409});
 await transaction(db,tx=>assertFileStorageQuota(tx,'credit',0));await expect(transaction(db,tx=>assertFileStorageQuota(tx,'credit',1))).rejects.toMatchObject({status:409});
 const results=await Promise.allSettled([transaction(db,tx=>reserveResearchQuery(tx,'credit')),transaction(db,tx=>reserveResearchQuery(tx,'credit'))]);expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(results.filter(r=>r.status==='rejected')).toHaveLength(1);
});
test('checkout retry reuses the payment and rejects altered seat intent',async()=>{
 const workspace=await workspaceService(db).create('owner',{requestId:crypto.randomUUID(),name:'Checkout'}),createSubscription=vi.fn(async()=>({subscriptionId:'sub-checkout',invoiceId:'invoice-checkout',payUrl:'https://payments.example/invoice'}));
 const provider={createCustomer:async()=>({id:'customer-checkout'}),createSubscription} as unknown as PaymentProvider,billing=billingService(db,provider);
 await billing.publicPlans();await db.query("UPDATE sv_plans SET config=jsonb_set(config,'{snapPriceIdMonthly}','\"team-price\"') WHERE key='team'");
 const input={workspaceId:workspace.id,requestId:crypto.randomUUID(),planKey:'team',interval:'month',seatCount:3};
 const first=await billing.checkout('owner',input);expect(await billing.checkout('owner',input)).toEqual(first);expect(createSubscription).toHaveBeenCalledTimes(1);
 await expect(billing.checkout('owner',{...input,seatCount:5})).rejects.toMatchObject({status:409});expect((await billing.accountSummary('owner',workspace.id)).planKey).toBe('free');
});

test.each(['month','year'] as const)('public plans expose only the configured %s checkout without exposing price identifiers',async interval=>{
 const billing=billingService(db);await billing.publicPlans();const original=(await db.query("SELECT config FROM sv_plans WHERE key='pro'")).rows[0].config;
 try{
  await db.query("UPDATE sv_plans SET config=$1 WHERE key='pro'",[{...original,snapPriceIdMonthly:interval==='month'?'private-month':undefined,snapPriceIdYearly:interval==='year'?'private-year':undefined}]);
  const plan=(await billing.publicPlans()).find(plan=>plan.key==='pro');
  expect(plan).toMatchObject({hasPaidCheckout:true,hasMonthlyCheckout:interval==='month',hasYearlyCheckout:interval==='year'});
  expect(JSON.stringify(plan)).not.toContain('private-');
 }finally{await db.query("UPDATE sv_plans SET config=$1 WHERE key='pro'",[original]);}
});

test.each([undefined,5])('team checkout enforces the included seat floor (%s) before contacting payments',async includedSeats=>{
 const workspace=await workspaceService(db).create('owner',{requestId:crypto.randomUUID(),name:'Seat floor'});
 const createCustomer=vi.fn(async()=>({id:'floor-customer'})),createSubscription=vi.fn(async()=>({subscriptionId:`floor-${workspace.id}`,invoiceId:'floor-invoice',payUrl:'https://payments.example/invoice'}));
 const billing=billingService(db,{createCustomer,createSubscription} as unknown as PaymentProvider);
 await billing.publicPlans();const original=(await db.query("SELECT config FROM sv_plans WHERE key='team'")).rows[0].config;
 try{
  const config={...original,snapPriceIdMonthly:'floor-price',includedSeats};await db.query("UPDATE sv_plans SET config=$1 WHERE key='team'",[config]);
  const floor=includedSeats??3,input={workspaceId:workspace.id,requestId:crypto.randomUUID(),planKey:'team',interval:'month'};
  await expect(billing.checkout('owner',{...input,seatCount:floor-1})).rejects.toMatchObject({status:400});
  expect(createCustomer).not.toHaveBeenCalled();expect(createSubscription).not.toHaveBeenCalled();
  expect((await db.query('SELECT 1 FROM sv_checkout_requests WHERE id=$1',[input.requestId])).rowCount).toBe(0);
  await billing.checkout('owner',{...input,seatCount:floor});
  expect(createSubscription).toHaveBeenCalledWith(expect.objectContaining({seatItem:undefined}));
  expect((await billing.accountSummary('owner',workspace.id)).seatCount).toBe(floor);
 }finally{await db.query("UPDATE sv_plans SET config=$1 WHERE key='team'",[original]);}
});
test('workspace removal retains completed billing audit but blocks pending requests charged personally',async()=>{
 const workspace=await workspaceService(db).create('owner',{requestId:crypto.randomUUID(),name:'Historical usage'});await billingService(db).accountSummary('owner',workspace.id);
 await db.query("UPDATE sv_billing_accounts SET plan_key='team' WHERE workspace_id=$1",[workspace.id]);
 await aiService(db,async()=>result).generate('owner',{requestId:crypto.randomUUID(),workspaceId:workspace.id,feature:'fix',text:'One request'});
 await transaction(db,async tx=>{await assertWorkspaceCanDelete(tx,workspace.id);await tx.query('DELETE FROM sv_workspaces WHERE id=$1',[workspace.id]);});
 expect((await db.query('SELECT workspace_id FROM sv_billing_accounts WHERE id=$1',[`workspace:${workspace.id}`])).rows[0].workspace_id).toBeNull();
 const other=await workspaceService(db).create('owner',{requestId:crypto.randomUUID(),name:'Pending personal charge'});await db.query("UPDATE sv_plans SET config=jsonb_set(config,'{monthlyQuotaSmall}','100') WHERE key='free'");
 let release!:(value:typeof result)=>void;const deferred=new Promise<typeof result>(resolve=>{release=resolve;});let entered!:()=>void;const ready=new Promise<void>(resolve=>{entered=resolve;});
 const running=aiService(db,async()=>{entered();return deferred;}).generate('owner',{requestId:crypto.randomUUID(),workspaceId:other.id,feature:'fix',text:'Pending'});await ready;
 await expect(assertWorkspaceCanDelete(db,other.id)).rejects.toMatchObject({status:409});release(result);await running;
});
test('workspace deletion expires abandoned requests and refunds before removing access',async()=>{
 const workspace=await workspaceService(db).create('owner',{requestId:crypto.randomUUID(),name:'Expired request'});
 let release!:(value:typeof result)=>void;const deferred=new Promise<typeof result>(resolve=>{release=resolve;});let entered!:()=>void;const ready=new Promise<void>(resolve=>{entered=resolve;});const requestId=crypto.randomUUID();
 const running=aiService(db,async()=>{entered();return deferred;}).generate('owner',{requestId,workspaceId:workspace.id,feature:'fix',text:'Pending'});const failure=expect(running).rejects.toMatchObject({status:409});await ready;
 await db.query("UPDATE sv_ai_requests SET expires_at=now()-interval '1 second' WHERE id=$1",[requestId]);
 await workspaceOperation(db,'owner','workspaces.deleteWorkspace',{workspaceId:workspace.id});
 expect((await db.query('SELECT status FROM sv_ai_requests WHERE id=$1',[requestId])).rows[0].status).toBe('failed');expect((await db.query('SELECT 1 FROM sv_workspaces WHERE id=$1',[workspace.id])).rowCount).toBe(0);
 release(result);await failure;
});
test('standalone document AI accepts resource scopes and refunds after collaborator revocation',async()=>{
 await db.query("UPDATE sv_billing_accounts SET plan_key='pro' WHERE user_id='owner'");
 const documents=documentService(db),doc=await documents.create('owner',{title:'Standalone AI'});
 const workspaceId=(await db.query('SELECT workspace_id FROM sv_documents WHERE id=$1',[doc.id])).rows[0].workspace_id;
 const answer=await aiService(db,async()=>result).generate('owner',{requestId:crypto.randomUUID(),documentId:doc.id,workspaceId,feature:'fix',text:'My draft'});expect(answer.text).toBe(result.text);
 await documents.share('owner',doc.id,{email:'credit@test.example',role:'editor'});
 let release!:(value:typeof result)=>void;const deferred=new Promise<typeof result>(resolve=>{release=resolve;});let entered!:()=>void;const ready=new Promise<void>(resolve=>{entered=resolve;});const requestId=crypto.randomUUID();
 const before=await billingService(db).usage('credit');
 const running=aiService(db,async()=>{entered();return deferred;}).generate('credit',{requestId,documentId:doc.id,workspaceId,feature:'fix',text:'Shared draft'});const failure=expect(running).rejects.toMatchObject({status:404});await ready;
 await documents.updateMember('owner',doc.id,{userId:'credit',expectedRole:'editor',role:null});release(result);await failure;
 expect((await billingService(db).usage('credit')).smallCount).toBe(before.smallCount);
});
test('trusted source context is bounded and binds retries without inflating selection quotas',async()=>{
 const input={requestId:crypto.randomUUID(),feature:'fix',text:'Short selection'},context={prompt:'Source material '.repeat(1000)},generate=vi.fn(async args=>{expect(args.messages?.[0].content).toContain('Source material');return result;}),ai=aiService(db,generate);
 await ai.generate('credit',input,undefined,context);await ai.generate('credit',input,undefined,context);expect(generate).toHaveBeenCalledTimes(1);
 await expect(ai.generate('credit',input,undefined,{prompt:'Changed source'})).rejects.toMatchObject({status:409});
 await expect(ai.generate('credit',{...input,requestId:crypto.randomUUID()},undefined,{prompt:'x'.repeat(60001)})).rejects.toThrow();
 await expect(ai.generate('credit',{...input,requestId:crypto.randomUUID(),context})).rejects.toThrow();
});
test('billing mutations wait for workspace revocation and recheck administrator permission',async()=>{
 const workspace=await workspaceService(db).create('owner',{requestId:crypto.randomUUID(),name:'Billing revocation'});await db.query("INSERT INTO sv_memberships(workspace_id,user_id,role) VALUES($1,'credit','admin')",[workspace.id]);
 await billingService(db).accountSummary('credit',workspace.id);await db.query("UPDATE sv_billing_accounts SET subscription_id='revocation-sub',status='active',plan_key='team' WHERE workspace_id=$1",[workspace.id]);
 const cancelSubscription=vi.fn(async()=>{}),billing=billingService(db,{cancelSubscription} as unknown as PaymentProvider),revocation=await db.connect();
 try{
  await revocation.query('BEGIN');await revocation.query('SELECT id FROM sv_workspaces WHERE id=$1 FOR UPDATE',[workspace.id]);await revocation.query("UPDATE sv_memberships SET role='viewer' WHERE workspace_id=$1 AND user_id='credit'",[workspace.id]);
  const changing=billing.change('credit','cancel',{workspaceId:workspace.id});const denied=expect(changing).rejects.toMatchObject({status:403});
  await vi.waitFor(async()=>{expect((await db.query("SELECT count(*)::int n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT organization_id FROM sv_workspaces%FOR UPDATE'")).rows[0].n).toBeGreaterThan(0);},{timeout:5000});
  expect(cancelSubscription).not.toHaveBeenCalled();await revocation.query('COMMIT');await denied;expect(cancelSubscription).not.toHaveBeenCalled();
 }finally{await revocation.query('ROLLBACK');revocation.release();}
});
test('late invoices are recorded without rolling back newer subscription state',async()=>{
 const provider={verifyWebhook:async(raw:string)=>({id:JSON.parse(raw).id,type:'invoice',livemode:false}),normalizeEvent:(raw:string)=>JSON.parse(raw).event} as unknown as PaymentProvider,billing=billingService(db,provider);
 await db.query("UPDATE sv_billing_accounts SET subscription_id='late-invoice-sub',status='canceled',last_event_at=to_timestamp(3000) WHERE user_id='owner'");
 const event={kind:'invoice.paid',invoiceId:'late-invoice',providerSubscriptionId:'late-invoice-sub',occurredAt:2000000,amountCents:1200,currency:'usd',paidAt:2000000,metadata:{}};
 const raw=JSON.stringify({id:'late-paid',event});await billing.webhook(raw,new Headers());await billing.webhook(raw,new Headers());
 expect((await billing.invoices('owner')).filter(row=>row.id==='late-invoice')).toHaveLength(1);expect((await billing.accountSummary('owner')).status).toBe('canceled');
 await billing.webhook(JSON.stringify({id:'late-failed',event:{...event,kind:'invoice.payment_failed'}}),new Headers());expect((await billing.invoices('owner')).find(row=>row.id==='late-invoice')?.status).toBe('paid');
});

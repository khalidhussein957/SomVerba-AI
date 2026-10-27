import {createHash} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {ApiError,transaction} from './db';
import {billingAccount,effectivePlanKey,loadPlan,monthKey,seedPlans,type BillingAccount,type Plan} from './entitlements';
import {getProvider,requireSiteUrl,type PaymentProvider} from './payments/provider';
import {canTransition,type SubscriptionStatus} from './payments/events';
const scopeSchema=z.object({workspaceId:z.string().min(1).max(200).optional()});
const live=(account:BillingAccount)=>!!account.subscription_id&&['active','trialing','past_due','incomplete'].includes(account.status??'');
export async function assertAccountDeletable(db:Pool|PoolClient,userId:string){if((await db.query(`SELECT 1 FROM sv_billing_accounts WHERE user_id=$1 AND subscription_id IS NOT NULL AND status IN ('active','trialing','past_due','incomplete')`,[userId])).rowCount)throw new ApiError(409,'Cancel paid subscriptions before deleting your account');}
export async function assertWorkspaceCanDelete(db:Pool|PoolClient,workspaceId:string){if((await db.query(`SELECT 1 FROM sv_billing_accounts WHERE workspace_id=$1 AND subscription_id IS NOT NULL AND status IN ('active','trialing','past_due','incomplete')`,[workspaceId])).rowCount)throw new ApiError(409,'Cancel paid workspace subscriptions before deletion');if((await db.query(`SELECT 1 FROM sv_ai_requests r JOIN sv_billing_accounts a ON a.id=r.account_id WHERE (a.workspace_id=$1 OR r.workspace_id=$1) AND r.status='pending'`,[workspaceId])).rowCount)throw new ApiError(409,'Wait for pending workspace AI requests before deletion');}
export async function assertSeatAvailable(db:Pool|PoolClient,workspaceId:string){await seedPlans(db);const account=(await db.query<BillingAccount&{seat_count:number}>('SELECT * FROM sv_billing_accounts WHERE workspace_id=$1',[workspaceId])).rows[0];const key=account?effectivePlanKey(account):'free';const plan=(await db.query<{config:Plan}>('SELECT config FROM sv_plans WHERE key=$1',[key])).rows[0]?.config;const limit=account&&key!=='free'?account.seat_count:plan?.includedSeats??3;const count=(await db.query('SELECT count(*)::int AS n FROM sv_memberships WHERE workspace_id=$1',[workspaceId])).rows[0].n;if(count>=limit)throw new ApiError(409,'Workspace seat limit reached; increase seats before accepting another member');}
export function billingService(db:Pool,provider:PaymentProvider=getProvider()) {
  return {
    async seats(userId:string,raw:unknown){const input=z.object({workspaceId:z.string().min(1).max(200),seatCount:z.number().int().min(1).max(10000)}).strict().parse(raw);return transaction(db,async tx=>{
      // billingAccount(..., true, true) locks the verified user, then calls
      // workspaceAccess(..., true) to acquire lockWorkspaceAuthorization before
      // checking admin membership. Keep that same lock order for every payment
      // mutation; seat reduction still serializes with invitation acceptance.
      const account=await billingAccount(tx,userId,input.workspaceId,true,true),plan=await loadPlan(tx,account);
      if(plan.key!=='team'||!account.subscription_id||!['active','trialing'].includes(account.status??''))throw new ApiError(400,'An active paid team subscription is required');
      const members=(await tx.query('SELECT count(*)::int AS n FROM sv_memberships WHERE workspace_id=$1',[input.workspaceId])).rows[0].n;
      if(input.seatCount<Math.max(members,plan.includedSeats??3))throw new ApiError(400,'Seats cannot be below current membership or included seats');
      const priceId=account.interval==='year'?plan.snapSeatPriceIdYearly:plan.snapSeatPriceIdMonthly;
      const quantity=input.seatCount-(plan.includedSeats??3);const current=account as BillingAccount&{seat_item_id:string|null;seat_count:number};
      if(current.seat_count===input.seatCount)return {updated:true};
      if(!priceId)throw new ApiError(503,'Extra seat pricing is not configured');
      const item=await provider.setSeatQuantity(account.subscription_id,{itemId:current.seat_item_id??undefined,priceId,quantity});
      await tx.query('UPDATE sv_billing_accounts SET seat_count=$2,seat_item_id=$3 WHERE id=$1',[account.id,input.seatCount,item.itemId]);return {updated:true};
    });},
    async publicPlans(){await seedPlans(db);return (await db.query<{config:Plan}>('SELECT config FROM sv_plans ORDER BY key')).rows.map(({config})=>({...config,hasPaidCheckout:!!(config.snapPriceIdMonthly||config.snapPriceIdYearly),hasMonthlyCheckout:!!config.snapPriceIdMonthly,hasYearlyCheckout:!!config.snapPriceIdYearly,snapPriceIdMonthly:undefined,snapPriceIdYearly:undefined,snapSeatPriceIdMonthly:undefined,snapSeatPriceIdYearly:undefined}));},
    async accountSummary(userId:string,workspaceId?:string){const account=await billingAccount(db,userId,workspaceId);const plan=await loadPlan(db,account);return {planKey:plan.key,planName:plan.displayName,subscriptionStatus:account.status,status:account.status,interval:account.interval,cancelAtPeriodEnd:account.cancel_at_period_end,currentPeriodEnd:account.current_period_end?.getTime(),hasSnapCustomer:!!account.customer_id,latestInvoiceUrl:account.latest_invoice_url,credits:account.credits,workspaceId,seatCount:(account as BillingAccount&{seat_count:number}).seat_count};},
    async usage(userId:string,workspaceId?:string){let account=await billingAccount(db,userId,workspaceId);if(workspaceId&&effectivePlanKey(account)!=='team')account=await billingAccount(db,userId);const plan=await loadPlan(db,account);const row=(await db.query('SELECT * FROM sv_ai_usage WHERE account_id=$1 AND month=$2',[account.id,monthKey()])).rows[0];return {planKey:plan.key,planName:plan.displayName,smallCount:row?.small_count??0,largeCount:row?.large_count??0,smallQuota:plan.monthlyQuotaSmall,largeQuota:plan.monthlyQuotaLarge,maxInputChars:plan.maxInputChars,allowedIntents:plan.allowedIntents,credits:account.credits};},
    async invoices(userId:string,workspaceId?:string){const account=await billingAccount(db,userId,workspaceId,true);return (await db.query(`SELECT id,amount_cents AS "amountCents",currency,status,url AS "hostedUrl",paid_at AS "paidAt",updated_at AS "updatedAt" FROM sv_invoices WHERE account_id=$1 ORDER BY updated_at DESC LIMIT 100`,[account.id])).rows;},
    async credits(userId:string,workspaceId?:string){const account=await billingAccount(db,userId,workspaceId);await seedPlans(db);const packs=(await db.query('SELECT key,credits,price_cents AS "priceCents",active FROM sv_credit_packs WHERE active=true ORDER BY credits')).rows;const ledger=(await db.query('SELECT delta,reason,created_at AS "createdAt" FROM sv_credit_ledger WHERE account_id=$1 ORDER BY id DESC LIMIT 100',[account.id])).rows;const costs=(await db.query('SELECT feature,cost FROM sv_credit_costs ORDER BY feature')).rows;return {balance:account.credits,packs,ledger,costs,largeTierMultiplier:3};},
    async checkout(userId:string,raw:unknown){const input=scopeSchema.extend({requestId:z.uuid(),planKey:z.string().min(1).max(80),interval:z.enum(['month','year']),seatCount:z.number().int().min(1).max(10000).optional()}).strict().parse(raw);return transaction(db,async tx=>{
      const account=await billingAccount(tx,userId,input.workspaceId,true,true);await seedPlans(tx);
      const prior=(await tx.query('SELECT * FROM sv_checkout_requests WHERE id=$1',[input.requestId])).rows[0];
      if(prior){if(prior.account_id!==account.id||prior.plan_key!==input.planKey||prior.interval!==input.interval||prior.input_hash!==createHash('sha256').update(JSON.stringify(input)).digest('hex'))throw new ApiError(409,'Checkout identity reused');if(prior.url)return {url:prior.url};}
      if(live(account))throw new ApiError(409,'Manage or cancel the existing subscription first');
      const plan=(await tx.query<{config:Plan}>('SELECT config FROM sv_plans WHERE key=$1',[input.planKey])).rows[0]?.config;
      if(!plan||plan.key==='free'||(input.workspaceId?plan.key!=='team':plan.key==='team'))throw new ApiError(400,'Choose a valid paid plan');
      const priceId=input.interval==='month'?plan.snapPriceIdMonthly:plan.snapPriceIdYearly;
      if(!priceId)throw new ApiError(503,'This plan is not configured for checkout');
      let seatItem: {priceId:string;quantity:number}|undefined;
      let seats=input.seatCount??plan.includedSeats??3;
      if(input.workspaceId){const count=(await tx.query('SELECT count(*)::int AS n FROM sv_memberships WHERE workspace_id=$1',[input.workspaceId])).rows[0].n;if(seats<Math.max(count,plan.includedSeats??3))throw new ApiError(400,'Seats cannot be below current membership or included seats');const extra=Math.max(0,seats-(plan.includedSeats??3));if(extra){const seatPrice=input.interval==='month'?plan.snapSeatPriceIdMonthly:plan.snapSeatPriceIdYearly;if(!seatPrice)throw new ApiError(503,'Extra seat pricing is not configured');seatItem={priceId:seatPrice,quantity:extra};}}
      else seats=1;
      const user=(await tx.query('SELECT name,email FROM sv_auth_user WHERE id=$1',[userId])).rows[0];
      const customer=account.customer_id??(await provider.createCustomer({email:user.email,name:user.name,metadata:{accountId:account.id},idempotencyKey:`customer:${account.id}`})).id;
      const checkout=await provider.createSubscription({customerId:customer,priceId,metadata:{accountId:account.id,planKey:plan.key,requestId:input.requestId},idempotencyKey:`subscription:${input.requestId}`,seatItem});
      await tx.query(`UPDATE sv_billing_accounts SET customer_id=$2,subscription_id=$3,status='incomplete',plan_key=$4,interval=$5,latest_invoice_url=$6,cancel_at_period_end=false,last_event_at=NULL,seat_count=$7,seat_item_id=$8 WHERE id=$1`,[account.id,customer,checkout.subscriptionId,plan.key,input.interval,checkout.payUrl,seats,checkout.seatItemId??null]);
      await tx.query('INSERT INTO sv_checkout_requests(id,account_id,plan_key,interval,subscription_id,url,input_hash) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO UPDATE SET subscription_id=EXCLUDED.subscription_id,url=EXCLUDED.url',[input.requestId,account.id,plan.key,input.interval,checkout.subscriptionId,checkout.payUrl,createHash('sha256').update(JSON.stringify(input)).digest('hex')]);
      return {url:checkout.payUrl};
    });},
    async change(userId:string,operation:'cancel'|'resume'|'portal'|'free',raw:unknown){const input=scopeSchema.strict().parse(raw);return transaction(db,async tx=>{const account=await billingAccount(tx,userId,input.workspaceId,true,true);if(operation==='portal'){if(!account.customer_id)throw new ApiError(400,'No billing customer exists');return provider.createPortalSession({customerId:account.customer_id,returnUrl:requireSiteUrl(input.workspaceId?'/dashboard/workspace/billing':'/dashboard/subscription')});}if(operation==='free'){if(live(account))throw new ApiError(409,'Cancel your paid subscription and wait until it ends before switching to Free');await tx.query(`UPDATE sv_billing_accounts SET plan_key='free',status=NULL,subscription_id=NULL,cancel_at_period_end=false WHERE id=$1`,[account.id]);return {updated:true};}if(!account.subscription_id)throw new ApiError(400,'No paid subscription exists');if(operation==='cancel')await provider.cancelSubscription(account.subscription_id,{atPeriodEnd:true});else await provider.resumeSubscription(account.subscription_id);await tx.query('UPDATE sv_billing_accounts SET cancel_at_period_end=$2 WHERE id=$1',[account.id,operation==='cancel']);return {updated:true};});},
    async buyCredits(userId:string,raw:unknown){const input=scopeSchema.extend({requestId:z.uuid(),packKey:z.string().max(80)}).strict().parse(raw);return transaction(db,async tx=>{const account=await billingAccount(tx,userId,input.workspaceId,true,true);await seedPlans(tx);if(input.workspaceId&&effectivePlanKey(account)!=='team')throw new ApiError(403,'Workspace credits require an active Team plan');const prior=(await tx.query('SELECT * FROM sv_credit_orders WHERE id=$1',[input.requestId])).rows[0];if(prior){if(prior.account_id!==account.id||prior.pack_key!==input.packKey)throw new ApiError(409,'Credit checkout identity reused');if(prior.url)return {url:prior.url};}const pack=(await tx.query('SELECT * FROM sv_credit_packs WHERE key=$1 AND active=true',[input.packKey])).rows[0];if(!pack)throw new ApiError(400,'Credit pack unavailable');const checkout=await provider.createOneTimeCheckout({amountCents:pack.price_cents,successUrl:requireSiteUrl('/dashboard/subscription?credits=success'),cancelUrl:requireSiteUrl('/dashboard/subscription?credits=cancel'),metadata:{orderId:input.requestId,accountId:account.id},idempotencyKey:`credits:${input.requestId}`});await tx.query(`INSERT INTO sv_credit_orders(id,account_id,user_id,pack_key,credits,amount_cents,checkout_id,url) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING`,[input.requestId,account.id,userId,pack.key,pack.credits,pack.price_cents,checkout.id,checkout.url]);return {url:checkout.url};});},
    async webhook(raw:string,headers:Headers){if(Buffer.byteLength(raw)>1000000)throw new ApiError(413,'Webhook too large');const verified=await provider.verifyWebhook(raw,headers);const event=provider.normalizeEvent(raw);return transaction(db,async tx=>{
      const inserted=await tx.query('INSERT INTO sv_billing_events(id,type,payload,livemode) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id',[verified.id,verified.type,raw,verified.livemode]);if(!inserted.rowCount){const old=(await tx.query('SELECT payload FROM sv_billing_events WHERE id=$1',[verified.id])).rows[0];if(createHash('sha256').update(old.payload).digest('hex')!==createHash('sha256').update(raw).digest('hex'))throw new ApiError(409,'Event identity conflicts');return {duplicate:true};}
      if(event.kind==='unknown')return {ignored:true};
      if(event.kind==='payment.succeeded'||event.kind==='payment.failed'){
        const orderId=typeof event.metadata.orderId==='string'?event.metadata.orderId:null;
        const order=(await tx.query('SELECT * FROM sv_credit_orders WHERE id=$1 FOR UPDATE',[orderId])).rows[0];
        if(!order)throw new ApiError(409,'Credit checkout has not been recorded');
        if(event.checkoutId!==order.checkout_id||event.amountCents!==order.amount_cents||event.currency?.toLowerCase()!=='usd'||!event.paymentId)throw new ApiError(400,'Credit payment does not match the order');
        if(order.status==='paid')return {duplicate:true};
        if(event.kind==='payment.succeeded'){await tx.query(`UPDATE sv_credit_orders SET status='paid',payment_id=$2 WHERE id=$1`,[order.id,event.paymentId]);await tx.query('UPDATE sv_billing_accounts SET credits=credits+$2 WHERE id=$1',[order.account_id,order.credits]);await tx.query(`INSERT INTO sv_credit_ledger(account_id,delta,reason,reference) VALUES($1,$2,'purchase',$3)`,[order.account_id,order.credits,order.id]);}else await tx.query(`UPDATE sv_credit_orders SET status='failed',payment_id=$2 WHERE id=$1`,[order.id,event.paymentId]);return {processed:true};
      }
      const account=(await tx.query<BillingAccount>('SELECT * FROM sv_billing_accounts WHERE subscription_id=$1 FOR UPDATE',[event.providerSubscriptionId??null])).rows[0];
      if(!account)throw new ApiError(409,'Subscription has not been recorded');
      const occurred=event.occurredAt?new Date(event.occurredAt):new Date();
      const stale=!!account.last_event_at&&occurred<account.last_event_at;
      if(stale&&(event.kind==='subscription.deleted'||event.kind==='subscription.updated'))return {ignored:true};
      if(event.kind==='subscription.deleted'){await tx.query(`UPDATE sv_billing_accounts SET status='canceled',last_event_at=$2,cancel_at_period_end=false WHERE id=$1`,[account.id,occurred]);return {processed:true};}
      if(event.kind==='subscription.updated'){
        if(!event.status||!canTransition((account.status??'incomplete') as SubscriptionStatus,event.status))return {ignored:true};
        const plan=(await tx.query<{config:Plan}>('SELECT config FROM sv_plans WHERE key=$1',[account.plan_key])).rows[0]?.config;
        const expected=account.interval==='year'?plan?.snapPriceIdYearly:plan?.snapPriceIdMonthly;
        if(event.priceId&&event.priceId!==expected)throw new ApiError(400,'Subscription price does not match checkout');
        await tx.query(`UPDATE sv_billing_accounts SET status=$2,current_period_end=coalesce($3,current_period_end),cancel_at_period_end=coalesce($4,cancel_at_period_end),last_event_at=$5 WHERE id=$1`,[account.id,event.status,event.currentPeriodEnd?new Date(event.currentPeriodEnd):null,event.cancelAtPeriodEnd??null,occurred]);return {processed:true};
      }
      if(!event.invoiceId)throw new ApiError(400,'Invoice id missing');
      const priorInvoice=(await tx.query('SELECT account_id,status FROM sv_invoices WHERE id=$1',[event.invoiceId])).rows[0];if(priorInvoice&&priorInvoice.account_id!==account.id)throw new ApiError(400,'Invoice ownership conflicts');
      if(priorInvoice?.status==='paid'&&event.kind==='invoice.payment_failed')return {ignored:true};
      await tx.query(`INSERT INTO sv_invoices(id,account_id,amount_cents,currency,status,url,paid_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO UPDATE SET amount_cents=EXCLUDED.amount_cents,currency=EXCLUDED.currency,status=EXCLUDED.status,url=coalesce(EXCLUDED.url,sv_invoices.url),paid_at=coalesce(EXCLUDED.paid_at,sv_invoices.paid_at),updated_at=now()`,[event.invoiceId,account.id,event.amountCents,event.currency??'usd',event.kind==='invoice.paid'?'paid':'payment_failed',event.hostedInvoiceUrl??null,event.paidAt?new Date(event.paidAt):null]);
      if(!stale&&event.kind==='invoice.paid'&&['incomplete','past_due','active','trialing'].includes(account.status??''))await tx.query(`UPDATE sv_billing_accounts SET status='active',latest_invoice_url=coalesce($2,latest_invoice_url),last_event_at=$3 WHERE id=$1`,[account.id,event.hostedInvoiceUrl??null,occurred]);
      if(!stale&&event.kind==='invoice.payment_failed'&&['active','trialing'].includes(account.status??''))await tx.query(`UPDATE sv_billing_accounts SET status='past_due',last_event_at=$2 WHERE id=$1`,[account.id,occurred]);
      return {processed:true};
    });},
  };
}

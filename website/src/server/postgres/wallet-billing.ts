import {createHash} from 'node:crypto';
import type {Pool} from 'pg';
import {z} from 'zod';
import {ApiError,transaction} from './db';
import {billingAccount,effectivePlanKey,seedPlans,requireAdmin,type Plan,type BillingAccount} from './entitlements';
import {lockWorkspaceAuthorization} from './workspaces';
import {walletProviders,availableWallets,type Wallet,type WalletResult} from './wallet-providers';
const inputSchema=z.object({requestId:z.uuid(),workspaceId:z.string().min(1).max(200).optional(),provider:z.enum(['waafipay','premier']),phone:z.string().regex(/^\+?[1-9][0-9]{6,14}$/),kind:z.enum(['plan','credits','seats']),planKey:z.string().max(80).optional(),interval:z.enum(['month','year']).optional(),seatCount:z.number().int().min(1).max(10000).optional(),packKey:z.string().max(80).optional()}).strict();
type Order={id:string;account_id:string;user_id:string;provider:Wallet;input_hash:string;phone:string;kind:'plan'|'credits'|'seats';plan_key:string|null;interval:'month'|'year'|null;seat_count:number;credits:number;amount_cents:number;status:WalletResult['status'];transaction_id:string|null;created_at:Date};
const view=(row:Order)=>({id:row.id,provider:row.provider,kind:row.kind,status:row.status,amountCents:row.amount_cents,createdAt:row.created_at,transactionId:row.transaction_id});
export function walletBilling(db:Pool,providers=walletProviders()){
 async function apply(userId:string,workspaceId:string|undefined,id:string,result:WalletResult,reconciliation?:{adminId:string;note:string}){
   return transaction(db,async tx=>{
     let account:BillingAccount;
     if(reconciliation){
       await requireAdmin(tx,reconciliation.adminId);
       await tx.query('SELECT id FROM sv_auth_user WHERE id=$1 FOR SHARE',[userId]);
       if(workspaceId)await lockWorkspaceAuthorization(tx,workspaceId);
       account=(await tx.query<BillingAccount>('SELECT a.* FROM sv_billing_accounts a JOIN sv_wallet_orders o ON o.account_id=a.id WHERE o.id=$1 FOR UPDATE OF a',[id])).rows[0];
     }else account=await billingAccount(tx,userId,workspaceId,true,true);
     const row=(await tx.query<Order>('SELECT * FROM sv_wallet_orders WHERE id=$1 AND account_id=$2 FOR UPDATE',[id,account.id])).rows[0];
     if(!row)throw new ApiError(404,'Wallet order not found');
     if(['paid','declined'].includes(row.status))return view(row);
     if(result.status==='paid'&&row.kind==='seats'&&(account.status!=='prepaid'||effectivePlanKey(account)!=='team'||!account.current_period_end||account.current_period_end.getTime()<=Date.now())){
       if(reconciliation)throw new ApiError(409,'The prepaid term expired before settlement. Verify a merchant refund before closing this order as not charged.');
       const unresolved=(await tx.query<Order>("UPDATE sv_wallet_orders SET status='unknown',transaction_id=coalesce($2,transaction_id) WHERE id=$1 RETURNING *",[id,result.transactionId??null])).rows[0];
       return view(unresolved);
     }
     if(reconciliation)await tx.query('UPDATE sv_wallet_orders SET reconciliation=$2 WHERE id=$1',[id,{...reconciliation,at:new Date().toISOString(),status:result.status}]);
     if(result.status==='paid'){
       if(!result.transactionId)throw new ApiError(409,'Payment transaction is unconfirmed');
       // The external charge and database commit are separate: replay only settlement, never charge again.
       if(row.kind==='credits'){
         await tx.query('UPDATE sv_billing_accounts SET credits=credits+$2 WHERE id=$1',[account.id,row.credits]);
         await tx.query("INSERT INTO sv_credit_ledger(account_id,delta,reason,reference) VALUES($1,$2,'wallet_purchase',$3)",[account.id,row.credits,row.id]);
       }else if(row.kind==='seats'){
         await tx.query('UPDATE sv_billing_accounts SET seat_count=greatest(seat_count,$2) WHERE id=$1',[account.id,row.seat_count]);
       }else{
         await tx.query(`UPDATE sv_billing_accounts SET plan_key=$2,status='prepaid',interval=$3,current_period_end=(CASE WHEN status='prepaid' AND plan_key=$2 THEN greatest(coalesce(current_period_end,now()),now()) ELSE now() END)+CASE WHEN $3='year' THEN interval '1 year' ELSE interval '1 month' END,cancel_at_period_end=true,seat_count=$4 WHERE id=$1`,[account.id,row.plan_key,row.interval,row.seat_count]);
       }
       await tx.query(`INSERT INTO sv_invoices(id,account_id,amount_cents,currency,status,paid_at) VALUES($1,$2,$3,'usd','paid',now())`,[`wallet:${row.id}`,account.id,row.amount_cents]);
     }
     const updated=(await tx.query<Order>('UPDATE sv_wallet_orders SET status=$2,transaction_id=coalesce($3,transaction_id),paid_at=CASE WHEN $2=\'paid\' THEN now() ELSE paid_at END WHERE id=$1 RETURNING *',[id,result.status,result.transactionId??null])).rows[0];
     return view(updated);
   });
 }
 return {
   async reconcile(adminId:string,raw:unknown){
     await requireAdmin(db,adminId);
     const input=z.object({requestId:z.uuid(),status:z.enum(['paid','declined']),transactionId:z.string().min(1).max(200).optional(),note:z.string().trim().min(20).max(2000),confirmedInMerchantPortal:z.literal(true)}).strict().parse(raw);
     if(input.status==='paid'&&!input.transactionId)throw new ApiError(400,'A verified merchant transaction ID is required');
     const row=(await db.query<Order&{workspace_id:string|null}>(`SELECT o.*,a.workspace_id FROM sv_wallet_orders o JOIN sv_billing_accounts a ON a.id=o.account_id WHERE o.id=$1`,[input.requestId])).rows[0];
     if(!row)throw new ApiError(404,'Wallet order not found');
     if(row.created_at.getTime()>Date.now()-10*60*1000)throw new ApiError(409,'Wait for the wallet approval window to close before manual reconciliation');
     return apply(row.user_id,row.workspace_id??undefined,row.id,{status:input.status,transactionId:input.transactionId},{adminId,note:input.note});
   },
   async list(userId:string,workspaceId?:string){const account=await billingAccount(db,userId,workspaceId,true);return {providers:availableWallets(),orders:(await db.query<Order>('SELECT * FROM sv_wallet_orders WHERE account_id=$1 ORDER BY created_at DESC LIMIT 50',[account.id])).rows.map(view)};},
   async purchase(userId:string,raw:unknown){
     const input=inputSchema.parse(raw),hash=createHash('sha256').update(JSON.stringify(input)).digest('hex');
     const prepared=await transaction(db,async tx=>{
       const account=await billingAccount(tx,userId,input.workspaceId,true,true);await seedPlans(tx);
       const previous=(await tx.query<Order>('SELECT * FROM sv_wallet_orders WHERE id=$1',[input.requestId])).rows[0];
       if(previous){if(previous.account_id!==account.id||previous.user_id!==userId||previous.input_hash!==hash)throw new ApiError(409,'Payment request identity was reused');return {row:previous,created:false};}
       if(!availableWallets().includes(input.provider))throw new ApiError(503,'This wallet is not configured');
       if((await tx.query("SELECT 1 FROM sv_wallet_orders WHERE account_id=$1 AND status IN ('pending','unknown')",[account.id])).rowCount)throw new ApiError(409,'Resolve the previous wallet payment before starting another. Do not pay twice.');
       let amount=0,credits=0,plan:Plan|undefined;
       const seats=input.workspaceId?input.seatCount??3:1;
       if(input.kind==='credits'){
         if(input.workspaceId&&effectivePlanKey(account)!=='team')throw new ApiError(403,'Workspace credits require an active Team plan');
         const pack=(await tx.query('SELECT * FROM sv_credit_packs WHERE key=$1 AND active=true',[input.packKey])).rows[0];
         if(!pack)throw new ApiError(400,'Credit pack unavailable');amount=pack.price_cents;credits=pack.credits;
       }else{
         if(account.subscription_id)throw new ApiError(409,'Manage the existing subscription before purchasing wallet access');
         plan=(await tx.query<{config:Plan}>('SELECT config FROM sv_plans WHERE key=$1',[input.planKey])).rows[0]?.config;
         if(!plan||plan.key==='free'||!input.interval||(input.workspaceId?plan.key!=='team':plan.key==='team'))throw new ApiError(400,'Choose a valid paid plan and term');
         const active=effectivePlanKey(account)!=='free'&&account.status==='prepaid';
         const current=account as typeof account&{seat_count:number};
         if(active&&(plan.key!==account.plan_key||input.interval!==account.interval))throw new ApiError(409,'Change plan or term after prepaid access expires');
         if(input.workspaceId){const members=(await tx.query('SELECT count(*)::int AS n FROM sv_memberships WHERE workspace_id=$1',[input.workspaceId])).rows[0].n;if(seats<Math.max(members,plan.includedSeats??3))throw new ApiError(400,'Seats cannot be below current membership or included seats');}
         const base=input.interval==='month'?plan.priceMonthlyCents:plan.priceYearlyCents,seatPrice=input.interval==='month'?plan.perSeatMonthlyCents:plan.perSeatYearlyCents;
         if(input.kind==='seats'){
           if(!input.workspaceId||!active||!account.current_period_end||seats<=current.seat_count||!seatPrice)throw new ApiError(400,'Choose a higher seat count on an active prepaid Team plan');
           const termDays=input.interval==='month'?31:366;
           const remainingDays=Math.max(0,(account.current_period_end.getTime()-Date.now())/86400000);
           amount=Math.ceil((seats-current.seat_count)*seatPrice*remainingDays/termDays);
         }else{
           if(active&&seats!==current.seat_count)throw new ApiError(409,'Renew with the current seat count; buy extra seats separately, or decrease seats after expiry');
           const extra=input.workspaceId?Math.max(0,seats-(plan.includedSeats??3)):0;
           if(extra&&!seatPrice)throw new ApiError(503,'Extra-seat pricing is not configured');
           amount=(base??0)+extra*(seatPrice??0);
         }
       }
       if(!Number.isSafeInteger(amount)||amount<=0||amount>100_000_000)throw new ApiError(503,'Purchase pricing is not configured');
       const row=(await tx.query<Order>(`INSERT INTO sv_wallet_orders(id,account_id,user_id,provider,input_hash,phone,kind,plan_key,interval,seat_count,credits,amount_cents) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,[input.requestId,account.id,userId,input.provider,hash,input.phone,input.kind,plan?.key??null,input.interval??null,seats,credits,amount])).rows[0];
       return {row,created:true};
     });
     if(!prepared.created)return view(prepared.row);
     let result:WalletResult;
     try{result=await providers.charge(input.provider,{requestId:input.requestId,amountCents:prepared.row.amount_cents,phone:input.phone});}catch{result={status:'unknown'};}
     return apply(userId,input.workspaceId,input.requestId,result);
   },
   async check(userId:string,raw:unknown){
     const input=z.object({requestId:z.uuid(),workspaceId:z.string().optional()}).strict().parse(raw),account=await billingAccount(db,userId,input.workspaceId,true);
     const row=(await db.query<Order>('SELECT * FROM sv_wallet_orders WHERE id=$1 AND account_id=$2',[input.requestId,account.id])).rows[0];
     if(!row)throw new ApiError(404,'Wallet order not found');
     if(['paid','declined'].includes(row.status)||!row.transaction_id)return view(row);
     const result=await providers.check(row.provider,row.transaction_id,{requestId:row.id,amountCents:row.amount_cents,phone:row.phone});
     return apply(userId,input.workspaceId,row.id,result);
   },
 };
}

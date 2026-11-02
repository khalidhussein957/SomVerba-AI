import {z} from 'zod';
import {serverEnvironment,type ServerEnvironment} from '../../../../../shared/server-environment';
import {ApiError} from './db';
export type Wallet='waafipay'|'premier';
export type WalletResult={status:'paid'|'pending'|'unknown'|'declined';transactionId?:string};
export type WalletCharge={requestId:string;amountCents:number;phone:string};
const chargeSchema=z.object({requestId:z.uuid(),amountCents:z.number().int().min(1).max(100_000_000),phone:z.string().regex(/^\+?[1-9][0-9]{6,14}$/)});
const fields={waafipay:['WAAFIPAY_API_URL','WAAFIPAY_MERCHANT_UID','WAAFIPAY_API_USER_ID','WAAFIPAY_API_KEY'],premier:['PREMIER_WALLET_API_URL','PREMIER_WALLET_USERNAME','PREMIER_WALLET_PASSWORD','PREMIER_WALLET_MERCHANT_ID']} as const;
export function availableWallets(env:ServerEnvironment=serverEnvironment()):Wallet[]{return (['waafipay','premier'] as const).filter(key=>fields[key].every(field=>!!env[field])&&validUrl(env[fields[key][0]]!));}
function validUrl(value:string){try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash;}catch{return false;}}
// Reference contract: domain-master services/waafipay.service.ts and premier-wallet.service.ts.
// Never automatically retry money-moving requests: a lost response is not a decline.
export function walletProviders(env:ServerEnvironment=serverEnvironment(),fetcher:typeof fetch=fetch){
 const ready=(wallet:Wallet)=>{if(!availableWallets(env).includes(wallet))throw new ApiError(503,'This wallet is not configured');};
 async function json(url:string,body:unknown,headers:Record<string,string>,timeout=30000){
   const response=await fetcher(url,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body),signal:AbortSignal.timeout(timeout)});
   if(!response.ok)throw Error('Provider response unavailable');
   return await response.json();
 }
 async function premier(path:string,body:Record<string,unknown>){
   const base=env.PREMIER_WALLET_API_URL!.replace(/\/$/,'');
   const headers={ChannelID:'104',DeviceType:'205',MachineID:env.PREMIER_WALLET_MACHINE_ID??'1'};
   if(!/^\d+$/.test(headers.MachineID))throw new ApiError(503,'Invalid wallet machine configuration');
   const login=await json(base+'/api/MerchantLogin',{}, {...headers,Authorization:'Basic '+btoa(`${env.PREMIER_WALLET_USERNAME}:${env.PREMIER_WALLET_PASSWORD}`)});
   const token=z.object({Response:z.object({Code:z.literal('001')}),Data:z.object({Token:z.string().min(1)})}).parse(login).Data.Token;
   const result=await json(base+path,{...body,LoginUserName:env.PREMIER_WALLET_MERCHANT_ID},{...headers,Authorization:`Bearer ${token}`});
   return z.object({Response:z.object({Code:z.literal('001')}),Data:z.unknown()}).parse(result).Data;
 }
 return {
   async charge(wallet:Wallet,raw:WalletCharge):Promise<WalletResult>{
     ready(wallet);const input=chargeSchema.parse(raw),phone=input.phone.replace(/^\+/,'');
     try{
       if(wallet==='premier'){
         const data=z.object({TransactionID:z.string().min(1).max(200)}).parse(await premier('/api/PushPayment',{CustomerWalletID:phone,Amount:input.amountCents/100,Remarks:`SomVerba ${input.requestId}`,Category:1}));
         return {status:'pending',transactionId:data.TransactionID};
       }
       const data=await json(env.WAAFIPAY_API_URL!,{schemaVersion:'1.0',requestId:input.requestId,timestamp:new Date().toISOString().replace('T',' ').replace('Z',''),channelName:'WEB',serviceName:'API_PURCHASE',serviceParams:{merchantUid:env.WAAFIPAY_MERCHANT_UID,apiUserId:env.WAAFIPAY_API_USER_ID,apiKey:env.WAAFIPAY_API_KEY,paymentMethod:'MWALLET_ACCOUNT',payerInfo:{accountNo:phone},transactionInfo:{referenceId:input.requestId,invoiceId:input.requestId,amount:(input.amountCents/100).toFixed(2),currency:'USD',description:'SomVerba prepaid purchase'}}},{},360000);
       const parsed=z.object({responseCode:z.string(),params:z.object({state:z.string(),referenceId:z.string(),transactionId:z.union([z.string(),z.number()])}).passthrough()}).parse(data);
       if(parsed.responseCode==='2001'&&parsed.params.state.toUpperCase()==='APPROVED'&&parsed.params.referenceId===input.requestId)return {status:'paid',transactionId:String(parsed.params.transactionId)};
       return {status:'unknown'};
     }catch{return {status:'unknown'};}
   },
   async check(wallet:Wallet,transactionId:string,input:WalletCharge):Promise<WalletResult>{
     ready(wallet);chargeSchema.parse(input);z.string().min(1).max(200).parse(transactionId);
     if(wallet!=='premier')return {status:'unknown',transactionId}; // No verified lookup contract available.
     try{
       const data=z.object({TransactionId:z.union([z.string(),z.number()]),Amount:z.number(),CustomerWalletID:z.string(),Status:z.union([z.string(),z.number()])}).parse(await premier('/api/GetPaymentDetails',{TransactionID:transactionId}));
       if(String(data.TransactionId)!==transactionId||Math.round(data.Amount*100)!==input.amountCents||data.CustomerWalletID!==input.phone.replace(/^\+/,''))return {status:'unknown',transactionId};
       const state=String(data.Status).replace(/[\s_-]/g,'').toLowerCase();
       return {status:['1','executed'].includes(state)?'paid':['3','rejected'].includes(state)?'declined':['0','new','8','approvalrequired'].includes(state)?'pending':'unknown',transactionId};
     }catch{return {status:'unknown',transactionId};}
   },
 };
}

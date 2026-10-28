import {expect,test,vi} from 'vitest';
import {walletProviders,availableWallets} from './wallet-providers';
const env={WAAFIPAY_API_URL:'https://wallet.example/asm',WAAFIPAY_MERCHANT_UID:'merchant',WAAFIPAY_API_USER_ID:'api-user',WAAFIPAY_API_KEY:'secret',PREMIER_WALLET_API_URL:'https://premier.example',PREMIER_WALLET_USERNAME:'merchant',PREMIER_WALLET_PASSWORD:'secret',PREMIER_WALLET_MERCHANT_ID:'merchant-id'};
const input={requestId:'12da1234-1111-4111-8111-123456789abc',amountCents:1299,phone:'+252611234567'};
test('wallet providers require HTTPS configuration before any money request',async()=>{
 expect(availableWallets({})).toEqual([]);expect(availableWallets({...env,WAAFIPAY_API_URL:'http://remote/asm'})).toEqual(['premier']);
 const fetcher=vi.fn();await expect(walletProviders({},fetcher).charge('waafipay',input)).rejects.toMatchObject({status:503});expect(fetcher).not.toHaveBeenCalled();
});
test('WaafiPay uses cents and stable reference, and accepts only a matching approved receipt',async()=>{
 const fetcher=vi.fn(async()=>Response.json({responseCode:'2001',params:{state:'approved',referenceId:input.requestId,transactionId:'tx1'}}));
 expect(await walletProviders(env,fetcher).charge('waafipay',input)).toEqual({status:'paid',transactionId:'tx1'});
 const body=JSON.parse((fetcher.mock.calls[0] as unknown as [string,RequestInit])[1].body as string);expect(body.serviceParams.transactionInfo.amount).toBe('12.99');expect(body.serviceParams.transactionInfo.referenceId).toBe(input.requestId);expect(body.serviceParams.payerInfo.accountNo).toBe('252611234567');
 fetcher.mockResolvedValue(Response.json({responseCode:'2001',params:{state:'APPROVED',referenceId:'another-order',transactionId:'tx2'}}));expect((await walletProviders(env,fetcher).charge('waafipay',input)).status).toBe('unknown');
});
test('lost responses, malformed responses and provider errors never auto-retry a charge',async()=>{
 for(const failure of [async()=>{throw Error('secret transport detail')},async()=>new Response('bad json'),async()=>new Response('unavailable',{status:503})]){
  const fetcher=vi.fn(failure);expect(await walletProviders(env,fetcher).charge('waafipay',input)).toEqual({status:'unknown'});expect(fetcher).toHaveBeenCalledTimes(1);
 }
});
test('Premier push is pending, and only matching executed details grant payment',async()=>{
 const fetcher=vi.fn(async(url:string|URL|Request)=>Response.json(String(url).endsWith('MerchantLogin')?{Response:{Code:'001'},Data:{Token:'token'}}:String(url).endsWith('PushPayment')?{Response:{Code:'001'},Data:{TransactionID:'tx1'}}:{Response:{Code:'001'},Data:{TransactionId:'tx1',Amount:12.99,CustomerWalletID:'252611234567',Status:1}}));
 const api=walletProviders(env,fetcher);expect(await api.charge('premier',input)).toEqual({status:'pending',transactionId:'tx1'});expect(await api.check('premier','tx1',input)).toEqual({status:'paid',transactionId:'tx1'});
 expect((await api.check('premier','tx1',{...input,amountCents:1300})).status).toBe('unknown');
 const paths=fetcher.mock.calls.map(([url])=>String(url));expect(paths.filter(path=>path.endsWith('PushPayment'))).toHaveLength(1);
});

// @vitest-environment jsdom
import {act,createElement} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import {BillingPanel} from './postgres-billing';
import {WalletBilling} from './wallet-billing';

const request=vi.hoisted(()=>vi.fn());
vi.mock('@/lib/postgres/client',()=>({request}));
vi.mock('@/lib/postgres/session',()=>({usePostgresSession:()=>({data:{user:{id:'payer'}}})}));
vi.mock('@/lib/pending-plan',()=>({takePendingPlan:vi.fn()}));
const plan={key:'team',displayName:'Team',priceMonthlyCents:3000,priceYearlyCents:30000,includedSeats:3,perSeatMonthlyCents:500,perSeatYearlyCents:5000,monthlyQuotaSmall:100,monthlyQuotaLarge:10,hasPaidCheckout:true,walletCheckout:true};
let root:Root,container:HTMLDivElement,client:QueryClient;
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
 container=document.createElement('div');document.body.append(container);root=createRoot(container);
 request.mockReset().mockImplementation(async(path:string)=>{
  if(path==='billing/plans')return [plan];
  if(path.startsWith('billing/status'))return {planKey:'free',planName:'Free',status:null,hasSnapCustomer:false,seatCount:3};
  if(path.startsWith('billing/invoices'))return [];
  if(path.startsWith('billing/wallets'))return {providers:['waafipay'],orders:[]};
  if(path.startsWith('billing/credits'))return {packs:[{key:'credits_100',credits:100,priceCents:500}]};
  if(path==='billing/wallet-purchase')return {id:'order',status:'pending'};
  throw Error('Unexpected request '+path);
 });
});
afterEach(async()=>{await act(async()=>root.unmount());client.clear();container.remove();vi.unstubAllGlobals();});
async function render(element:ReturnType<typeof createElement>){await act(async()=>{root.render(createElement(QueryClientProvider,{client},element));});await act(async()=>{await new Promise(resolve=>setTimeout(resolve,30));});}
async function change(input:HTMLInputElement,value:string){await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));});}

test('plans excludes usage and credits and retains member read-only access',async()=>{
 await render(createElement(BillingPanel,{workspaceId:'team-space',workspaceName:'Research group',canManage:false}));
 expect(container.textContent).toContain('Plans & billing');expect(container.textContent).toContain('Research group');
 expect(container.textContent).toContain('Only workspace admins can manage payments.');
 expect(container.querySelector('form')).toBeNull();expect(container.textContent).not.toContain('Invoices');
 expect(request.mock.calls.some(([path])=>path.includes('credits')||path.includes('usage')||path.includes('invoices'))).toBe(false);
});
test('team selection transfers seats and annual interval to wallet review and payment',async()=>{
 await render(createElement(BillingPanel,{workspaceId:'team-space',workspaceName:'Research group'}));
 await change(container.querySelector<HTMLInputElement>('input[aria-label=Seats]')!,'7');
 const interval=container.querySelector<HTMLSelectElement>('select')!;
 await act(async()=>{interval.value='year';interval.dispatchEvent(new Event('change',{bubbles:true}));});
 const choose=[...container.querySelectorAll('button')].find(button=>button.textContent==='Choose Team')!;
 await act(async()=>choose.click());
 expect((container.querySelector('#wallet-payments input[type=number]') as HTMLInputElement).value).toBe('7');
 expect(container.textContent).toContain('$500.00');expect(document.activeElement?.textContent).toBe('Mobile wallet payments');
 expect(container.querySelector('option[value=credits]')).toBeNull();
 await change(container.querySelector('input[type=tel]')!,'252612345678');
 await act(async()=>{container.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
 const purchase=request.mock.calls.find(([path])=>path==='billing/wallet-purchase')!;
 expect(purchase[1]).toMatchObject({workspaceId:'team-space',kind:'plan',planKey:'team',interval:'year',seatCount:7,phone:'252612345678'});
});
test('credit purpose contains only credit purchasing and pending orders block payment',async()=>{
 request.mockImplementation(async(path:string)=>path==='billing/plans'?[plan]:path.startsWith('billing/credits')?{packs:[{key:'credits_100',credits:100,priceCents:500}]}:{providers:['waafipay'],orders:[{id:'pending-order',status:'unknown',provider:'waafipay',amountCents:500}]});
 await render(createElement(WalletBilling,{purpose:'credits'}));
 expect(container.querySelector('option[value=plan]')).toBeNull();expect(container.textContent).not.toContain('Prepaid term');expect(container.textContent).toContain('$5.00');
 expect(container.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled).toBe(true);expect(container.textContent).toContain('do not pay again');
});
test('loading payment providers never claims payments are unconfigured',async()=>{
 request.mockImplementation(()=>new Promise(()=>{}));
 await render(createElement(WalletBilling,{}));
 expect(container.textContent).toContain('Loading payment options');expect(container.textContent).not.toContain('not configured');
});

test('retry keeps the payment identity, while changed purchase details receive a new identity',async()=>{
 const defaultRequest=request.getMockImplementation()!;
 request.mockImplementation(async(path:string,body:unknown)=>{if(path==='billing/wallet-purchase')throw Error('Temporary payment failure');return defaultRequest(path,body);});
 await render(createElement(WalletBilling,{purpose:'credits'}));
 await change(container.querySelector('input[type=tel]')!,'252612345678');
 const submit=async()=>{await act(async()=>{container.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));await new Promise(resolve=>setTimeout(resolve,30));});};
 await submit();await submit();
 let attempts=request.mock.calls.filter(([path])=>path==='billing/wallet-purchase');
 expect(attempts).toHaveLength(2);expect(attempts[0][1].requestId).toBe(attempts[1][1].requestId);
 await change(container.querySelector('input[type=tel]')!,'252612345679');await submit();
 attempts=request.mock.calls.filter(([path])=>path==='billing/wallet-purchase');
 expect(attempts[2][1].requestId).not.toBe(attempts[1][1].requestId);
});


test('provider fetch failure offers Retry without claiming wallets are unconfigured',async()=>{
 const defaultRequest=request.getMockImplementation()!;
 let fail=true;
 request.mockImplementation(async(path:string,body:unknown)=>{if(path.startsWith('billing/wallets')&&fail)throw Error('Could not load wallet providers');return defaultRequest(path,body);});
 await render(createElement(WalletBilling,{}));
 expect(container.querySelector('[role=alert]')?.textContent).toContain('Could not load wallet providers');
 expect(container.textContent).not.toContain('not configured');
 const retry=[...container.querySelectorAll('button')].find(button=>button.textContent==='Retry')!;
 expect(retry).toBeDefined();fail=false;
 await act(async()=>{retry.click();await new Promise(resolve=>setTimeout(resolve,30));});
 expect(container.querySelector('[role=alert]')).toBeNull();expect(container.querySelector('input[type=tel]')).not.toBeNull();
 expect(request.mock.calls.filter(([path])=>path.startsWith('billing/wallets'))).toHaveLength(2);
});


test('subscription expiry and failed invoice states use friendly labels',async()=>{
 const defaultRequest=request.getMockImplementation()!;
 request.mockImplementation(async(path:string,body:unknown)=>{
  if(path.startsWith('billing/status'))return {planKey:'pro',planName:'Pro',status:'incomplete_expired',hasSnapCustomer:true,seatCount:1};
  if(path.startsWith('billing/invoices'))return [{id:'failed-invoice',amountCents:1000,currency:'usd',status:'payment_failed',hostedUrl:null,paidAt:null,updatedAt:'2026-11-01T00:00:00Z'}];
  return defaultRequest(path,body);
 });
 await render(createElement(BillingPanel,{}));
 expect(container.textContent).toContain('Payment expired');expect(container.textContent).toContain('Payment failed');
 expect(container.textContent).not.toContain('incomplete_expired');expect(container.textContent).not.toContain('payment_failed');
});


test('existing Team seats load from billing and user edits survive polling',async()=>{
 const defaultRequest=request.getMockImplementation()!;
 const summary={planKey:'team',planName:'Team',status:'active',interval:'year',hasSnapCustomer:true,seatCount:7};
 request.mockImplementation(async(path:string,body:unknown)=>{
  if(path.startsWith('billing/status'))return summary;
  if(path==='billing/seats')return {updated:true};
  return defaultRequest(path,body);
 });
 await render(createElement(BillingPanel,{workspaceId:'team-space'}));
 const seats=container.querySelector<HTMLInputElement>('input[aria-label=Seats]')!;
 expect(seats.value).toBe('7');
 await act(async()=>[...container.querySelectorAll('button')].find(button=>button.textContent==='Update seats')!.click());
 expect(request.mock.calls.find(([path])=>path==='billing/seats')?.[1]).toMatchObject({workspaceId:'team-space',seatCount:7});
 await change(seats,'8');
 await act(async()=>{client.setQueryData(['postgres','payer','billing','team-space','status'],{...summary,seatCount:9});});
 expect(seats.value).toBe('8');
});

test.each(['team','academic'])('prepaid %s renewal uses existing plan, term and seats without losing edits',async planKey=>{
 const defaultRequest=request.getMockImplementation()!;
 const workspaceId=planKey==='team'?'team-space':undefined;
 const summary={planKey,planName:planKey,status:'prepaid',interval:'year',hasSnapCustomer:false,seatCount:planKey==='team'?7:1};
 request.mockImplementation(async(path:string,body:unknown)=>{
  if(path.startsWith('billing/status'))return summary;
  if(path==='billing/plans')return [plan,{...plan,key:'academic',displayName:'Academic'}];
  return defaultRequest(path,body);
 });
 await render(createElement(BillingPanel,{workspaceId}));
 const wallet=container.querySelector('#wallet-payments')!;
 const select=(label:string)=>[...wallet.querySelectorAll('label')].find(node=>node.textContent?.startsWith(label))!.querySelector('select')!;
 expect(select('Prepaid plan ').value).toBe(planKey);expect(select('Prepaid term ').value).toBe('year');
 if(workspaceId)expect(wallet.querySelector<HTMLInputElement>('input[type=number]')!.value).toBe('7');
 await change(wallet.querySelector('input[type=tel]')!,'252612345678');
 await act(async()=>wallet.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
 expect(request.mock.calls.find(([path])=>path==='billing/wallet-purchase')?.[1]).toMatchObject({planKey,interval:'year',...(workspaceId?{workspaceId,seatCount:7}:{})});
 await act(async()=>{select('Prepaid term ').value='month';select('Prepaid term ').dispatchEvent(new Event('change',{bubbles:true}));});
 await act(async()=>{client.setQueryData(['postgres','payer','billing',workspaceId??'personal','status'],{...summary,seatCount:8});});
 expect(select('Prepaid term ').value).toBe('month');
});

test('Premier-only configuration selects a usable provider and submits it',async()=>{
 const defaultRequest=request.getMockImplementation()!;
 request.mockImplementation(async(path:string,body:unknown)=>path.startsWith('billing/wallets')?{providers:['premier'],orders:[]}:defaultRequest(path,body));
 await render(createElement(WalletBilling,{purpose:'credits'}));
 expect(container.querySelector<HTMLSelectElement>('select')!.value).toBe('premier');
 expect(container.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled).toBe(false);
 await change(container.querySelector('input[type=tel]')!,'252612345678');
 await act(async()=>container.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
 expect(request.mock.calls.find(([path])=>path==='billing/wallet-purchase')?.[1]).toMatchObject({provider:'premier',kind:'credits'});
});


test('wallet selects the available credit pack when credits_100 is inactive',async()=>{
 const defaultRequest=request.getMockImplementation()!;
 request.mockImplementation(async(path:string,body:unknown)=>path.startsWith('billing/credits')?{packs:[{key:'credits_500',credits:500,priceCents:800}]}:defaultRequest(path,body));
 await render(createElement(WalletBilling,{purpose:'credits'}));
 const pack=[...container.querySelectorAll('select')].find(select=>select.querySelector('option[value=credits_500]'))!;
 expect(pack.value).toBe('credits_500');expect(container.textContent).toContain('$8.00');
 expect(container.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled).toBe(false);
 await change(container.querySelector('input[type=tel]')!,'252612345678');
 await act(async()=>container.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
 expect(request.mock.calls.find(([path])=>path==='billing/wallet-purchase')?.[1]).toMatchObject({kind:'credits',packKey:'credits_500'});
});

test('failed prepaid renewal retains exact payload and identity after billing polling',async()=>{
 const defaultRequest=request.getMockImplementation()!;
 const summary={planKey:'team',planName:'Team',status:'prepaid',interval:'year',hasSnapCustomer:false,seatCount:7};
 request.mockImplementation(async(path:string,body:unknown)=>{
  if(path.startsWith('billing/status'))return summary;
  if(path==='billing/wallet-purchase')throw Error('Temporary payment failure');
  return defaultRequest(path,body);
 });
 await render(createElement(BillingPanel,{workspaceId:'team-space'}));
 await change(container.querySelector('input[type=tel]')!,'252612345678');
 const submit=async()=>{await act(async()=>{container.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));await new Promise(resolve=>setTimeout(resolve,30));});};
 await submit();
 await act(async()=>{
  client.setQueryData(['postgres','payer','billing','team-space','status'],{...summary,interval:'month',seatCount:9});
  client.setQueryData(['postgres','payer','wallets','team-space'],{providers:['premier','waafipay'],orders:[]});
 });
 await submit();
 const attempts=request.mock.calls.filter(([path])=>path==='billing/wallet-purchase');
 expect(attempts).toHaveLength(2);expect(attempts[1][1]).toEqual(attempts[0][1]);
 expect(attempts[1][1]).toMatchObject({workspaceId:'team-space',planKey:'team',interval:'year',seatCount:7,provider:'waafipay'});
});

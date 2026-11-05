// @vitest-environment jsdom
import {act,createElement} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import {UsagePanel} from './usage-panel';
import {WorkspaceBillingView} from './workspace-billing-view';
import {BillingNavigation} from './billing-navigation';
import UsagePage from '@/app/[locale]/dashboard/usage/page';
import WorkspaceUsagePage from '@/app/[locale]/dashboard/workspace/usage/page';
const request=vi.hoisted(()=>vi.fn());
vi.mock('@/lib/postgres/client',()=>({request}));
vi.mock('@/lib/postgres/session',()=>({usePostgresSession:()=>({data:{user:{id:'student'}}})}));
vi.mock('@/stores/ui',()=>({useUIStore:(selector:(state:{activeWorkspaceId:string})=>unknown)=>selector({activeWorkspaceId:'other-space'})}));
vi.mock('./wallet-billing',()=>({WalletBilling:()=>createElement('div',{'data-testid':'wallet'},'Wallet checkout')}));
vi.mock('./postgres-billing',()=>({BillingPanel:()=>createElement('div',null,'Plans content')}));
let root:Root,container:HTMLDivElement,client:QueryClient;
let fallback=false;
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);fallback=false;
 client=new QueryClient({defaultOptions:{queries:{retry:false}}});container=document.createElement('div');document.body.append(container);root=createRoot(container);
 request.mockReset().mockImplementation(async(path:string)=>{
  if(path==='workspaces')return [{id:'team-space',name:'Research group',role:'member'},{id:'other-space',name:'Other group',role:'admin'}];
  if(path.startsWith('billing/usage'))return {planName:'Academic',planKey:'academic',effectiveWorkspaceId:fallback?null:'team-space',smallCount:8,largeCount:0,smallQuota:10,largeQuota:0,maxInputChars:20000};
  if(path.startsWith('billing/credits'))return {balance:17,packs:[],ledger:[],costs:[],largeTierMultiplier:3};
  if(path.startsWith('billing/wallets'))return {providers:['waafipay'],orders:[]};
  if(path.startsWith('billing/status'))return {hasSnapCustomer:false};
  throw Error('Unexpected request '+path);
 });
});
afterEach(async()=>{await act(async()=>root.unmount());client.clear();container.remove();vi.unstubAllGlobals();});
async function render(element:ReturnType<typeof createElement>){await act(async()=>root.render(createElement(QueryClientProvider,{client},element)));await act(async()=>{await new Promise(resolve=>setTimeout(resolve,50));});}

test('workspace personal fallback never queries or presents workspace credits or purchases',async()=>{
 fallback=true;await render(createElement(UsagePanel,{workspaceId:'team-space',workspaceName:'Research group'}));
 expect(container.textContent).toContain('This workspace uses your personal AI allowance. Workspace credits are not used.');
 expect(container.querySelector('a')?.getAttribute('href')).toBe('/dashboard/usage');
 expect(request.mock.calls.some(([path])=>path.startsWith('billing/credits')||path.startsWith('billing/wallets'))).toBe(false);
 expect(container.querySelector('[data-testid=wallet]')).toBeNull();
 expect(container.textContent).toContain('Personal account');
});
test('member usage includes balance but no checkout and accessible numeric allowance',async()=>{
 await render(createElement(UsagePanel,{workspaceId:'team-space',canManage:false}));
 await vi.waitFor(async()=>{await act(async()=>{await new Promise(resolve=>setTimeout(resolve,0));});expect(container.textContent).toContain('17 credits');});
 expect(container.textContent).toContain('17 credits');expect(container.textContent).toContain('Only workspace admins can manage payments.');
 expect(container.querySelector('[data-testid=wallet]')).toBeNull();
 expect(request.mock.calls.some(([path])=>path.startsWith('billing/wallets'))).toBe(false);
 const meter=container.querySelector('progress');expect(meter?.getAttribute('max')).toBe('10');expect(meter?.getAttribute('value')).toBe('8');
 expect(container.textContent).toContain('Not on your plan');
});
test('workspace loading does not claim that no workspace exists',async()=>{
 request.mockImplementation(()=>new Promise(()=>{}));await render(createElement(WorkspaceBillingView,{view:'usage'}));
 expect(container.textContent).toContain('Loading workspace');expect(container.textContent).not.toContain('Select or create');
});
test('explicit unavailable workspace never falls back to another billing account',async()=>{
 await render(createElement(WorkspaceBillingView,{view:'usage',workspaceId:'removed-space'}));
 expect(container.textContent).toContain('This workspace is unavailable');expect(request.mock.calls.map(([path])=>path)).toEqual(['workspaces']);
});
test('explicit workspace wins over current selection and member permission is retained',async()=>{
 await render(createElement(WorkspaceBillingView,{view:'usage',workspaceId:'team-space'}));
 await act(async()=>{await new Promise(resolve=>setTimeout(resolve,50));});
 expect(container.textContent).toContain('Research group');expect(container.textContent).toContain('Only workspace admins can manage payments.');
 expect(request.mock.calls.some(([path])=>path==='billing/usage?workspaceId=team-space')).toBe(true);
 expect(request.mock.calls.some(([path])=>path.includes('other-space'))).toBe(false);
});
test('billing navigation preserves encoded workspace and current page semantics',async()=>{
 await render(createElement(BillingNavigation,{view:'usage',workspaceId:'team & lab'}));
 const links=[...container.querySelectorAll('a')];expect(links.map(a=>a.getAttribute('href'))).toEqual(['/dashboard/workspace/billing?workspaceId=team%20%26%20lab','/dashboard/workspace/usage?workspaceId=team%20%26%20lab']);expect(links[1].getAttribute('aria-current')).toBe('page');
});
test('usage errors expose retry instead of stale purchase controls',async()=>{
 request.mockRejectedValue(Error('Connection lost'));await render(createElement(UsagePanel,{}));
 expect(container.querySelector('[role=alert]')?.textContent).toContain('Connection lost');expect(container.textContent).toContain('Try again');expect(container.querySelector('[data-testid=wallet]')).toBeNull();
});
test('existing billing customers keep credit checkout alongside configured wallets',async()=>{
 const original=request.getMockImplementation()!;
 request.mockImplementation(async(path:string)=>path.startsWith('billing/status')?{hasSnapCustomer:true}:path.startsWith('billing/credits')?{balance:17,packs:[{key:'credits_100',credits:100,priceCents:200}],ledger:[],costs:[],largeTierMultiplier:3}:original(path));
 await render(createElement(UsagePanel,{}));
 await vi.waitFor(async()=>{await act(async()=>{await new Promise(resolve=>setTimeout(resolve,0));});expect(container.textContent).toContain('Buy 100 credits');});
 expect(container.textContent).toContain('Buy 100 credits');
 expect(container.querySelector('[data-testid=wallet]')).not.toBeNull();
});

test.each([false,true])('cancelled credit checkout shows feedback without changing credits (workspace=%s)',async scoped=>{
 const searchParams=Promise.resolve({credits:'cancel',...(scoped?{workspaceId:'team-space'}:{})});
 await render(await (scoped?WorkspaceUsagePage({searchParams}):UsagePage({searchParams})));
 await vi.waitFor(async()=>{await act(async()=>{await new Promise(resolve=>setTimeout(resolve,0));});expect(container.textContent).toContain('17 credits');});
 expect(container.textContent).toContain('Checkout was cancelled.');
 expect(container.textContent).not.toContain('Payment may still be pending');
 expect(request.mock.calls.every(([,body])=>body===undefined)).toBe(true);
});

test.each([false,true])('success return waits for the server balance when webhook settlement is delayed (workspace=%s)',async scoped=>{
 let balance=17;
 const original=request.getMockImplementation()!;
 request.mockImplementation(async(path:string)=>path.startsWith('billing/credits')?{balance,packs:[],ledger:[],costs:[],largeTierMultiplier:3}:original(path));
 const searchParams=Promise.resolve({credits:'success',...(scoped?{workspaceId:'team-space'}:{})});
 await render(await (scoped?WorkspaceUsagePage({searchParams}):UsagePage({searchParams})));
 await vi.waitFor(async()=>{await act(async()=>{await new Promise(resolve=>setTimeout(resolve,0));});expect(container.textContent).toContain('17 credits');});
 expect(container.textContent).toContain('Payment may still be pending server verification.');
 expect(container.textContent).not.toContain('117 credits');
 // Only a later server response changes the balance; a success URL grants nothing.
 balance=117;
 await act(async()=>{await client.invalidateQueries({queryKey:['postgres','student','credits',scoped?'team-space':undefined]});});
 await vi.waitFor(async()=>{await act(async()=>{await new Promise(resolve=>setTimeout(resolve,0));});expect(container.textContent).toContain('117 credits');});
 expect(request.mock.calls.every(([,body])=>body===undefined)).toBe(true);
});

test.each(['paid',['success','cancel']])('unrecognized checkout query %j does not produce payment feedback',async credits=>{
 await render(await UsagePage({searchParams:Promise.resolve({credits})}));
 expect(container.textContent).not.toContain('Checkout returned.');
 expect(container.textContent).not.toContain('Checkout was cancelled.');
});

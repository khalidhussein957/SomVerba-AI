// @vitest-environment jsdom
import {act,createElement,type ReactNode} from 'react';
import {createRoot,type Root} from 'react-dom/client';

import {afterEach,beforeEach,expect,test,vi} from 'vitest';
vi.mock('next/link',()=>({default:({href,children,...props}:{href:string;children:ReactNode})=>createElement('a',{...props,href},children)}));
vi.mock('motion/react',()=>({motion:{div:({children,className}:{children:ReactNode;className?:string})=>createElement('div',{className},children)},useSpring:()=>({set:()=>{}})}));
vi.mock('@number-flow/react',()=>({default:()=>null}));
vi.mock('canvas-confetti',()=>({default:()=>{}}));
vi.mock('lucide-react',()=>({Check:()=>null,Star:()=>null,ArrowRight:()=>null}));
vi.mock('./postgres/client',()=>({request:vi.fn()}));
vi.mock('./postgres/session',()=>({usePostgresSession:()=>({data:{user:{id:'student'}}})}));
vi.mock('../components/dashboard/usage-card',()=>({UsageCard:()=>null}));
vi.mock('../components/dashboard/credits-card',()=>({CreditsCard:()=>null}));
vi.mock('../components/dashboard/wallet-billing',()=>({WalletBilling:()=>null}));
vi.mock('@tanstack/react-query',()=>({
 useQuery:({queryKey}:{queryKey:string[]})=>({data:queryKey[0]==='public-plans'?(plansPending?undefined:plans):queryKey.at(-1)==='status'?{planKey:'free',planName:'Free',status:null}:[],error:null}),
 useQueryClient:()=>({invalidateQueries:async()=>{}}),
 useMutation:({mutationFn,onSuccess}:{mutationFn:(value:unknown)=>Promise<unknown>;onSuccess:(value:unknown)=>void})=>({isPending:false,error:null,mutate:async(value:unknown)=>onSuccess(await mutationFn(value))}),
}));
import {request} from './postgres/client';
import {LandingPricing} from '../components/landing/pricing';
import SubscriptionPage from "../app/[locale]/dashboard/subscription/page";
import {authAlternateUrl,authDestination} from './pending-plan';
let root:Root,container:HTMLDivElement;
let plansPending=false;
const plans=[{key:'free',displayName:'Free',monthlyQuotaSmall:50,monthlyQuotaLarge:0,hasPaidCheckout:false},{key:'pro',displayName:'Pro',monthlyQuotaSmall:500,monthlyQuotaLarge:200,priceMonthlyCents:1200,priceYearlyCents:12000,hasPaidCheckout:true,hasMonthlyCheckout:true,hasYearlyCheckout:true}];
beforeEach(()=>{plansPending=false;plans[1].hasMonthlyCheckout=true;plans[1].hasYearlyCheckout=true;vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener:()=>{},removeEventListener:()=>{}}));vi.resetAllMocks();container=document.createElement('div');document.body.append(container);root=createRoot(container);vi.mocked(request).mockImplementation(async(path,body)=>{
 if(body)return {} as never;
 if(path==='billing/plans')return plans as never;
 if(path==='billing/status')return {planKey:'free',planName:'Free',status:null} as never;
 return [] as never;
});});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.unstubAllGlobals();});
test('annual marketing choice reaches explicit yearly billing confirmation through sign-in',async()=>{
 await act(async()=>{root.render(createElement(LandingPricing));});
 await act(async()=>{await new Promise(resolve=>setTimeout(resolve,0));});
 const start=()=>Array.from(container.querySelectorAll('a')).find(link=>link.textContent==='Choose Pro')!;
 expect(start().getAttribute('href')).toContain('interval=month');
 const annual=Array.from(container.querySelectorAll('button')).find(button=>button.textContent?.includes('Yearly'))!;
 await act(async()=>annual.click());
 const selected=new URL(start().href);
 expect(selected.searchParams.get('interval')).toBe('year');
 const signin=new URL(authAlternateUrl('/auth/sign-in',selected.searchParams),'https://app.example');
 const review=new URL(authDestination(signin.searchParams),'https://app.example');
 const page=await SubscriptionPage({searchParams:Promise.resolve(Object.fromEntries(review.searchParams))});
 await act(async()=>{root.render(page);});
 await act(async()=>{await new Promise(resolve=>setTimeout(resolve,0));});
 expect(container.querySelector('select')?.value).toBe('year');
 expect(container.textContent).toContain('selected Pro plan');
 expect(container.textContent).toContain('No payment starts automatically');
 expect(vi.mocked(request).mock.calls.filter(([,body])=>body)).toHaveLength(0);
 const choose=Array.from(container.querySelectorAll('button')).find(button=>button.textContent==='Choose Pro')!;
 await act(async()=>choose.click());
 expect(request).toHaveBeenCalledWith('billing/checkout',expect.objectContaining({planKey:'pro',interval:'year',requestId:expect.any(String)}));
});

test('annual selection survives plans resolving and pending plans cannot offer paid checkout',async()=>{
 plansPending=true;
 await act(async()=>root.render(createElement(LandingPricing)));
 expect(container.querySelector('a[href*="plan=pro"]')).toBeNull();
 await act(async()=>Array.from(container.querySelectorAll('button')).find(button=>button.textContent?.includes('Yearly'))!.click());
 plansPending=false;
 await act(async()=>root.render(createElement(LandingPricing)));
 const start=Array.from(container.querySelectorAll('a')).find(link=>link.textContent==='Choose Pro')!;
 expect(start.getAttribute('href')).toContain('interval=year');
});

test.each(['month','year'] as const)('only configured %s checkout is offered on marketing and billing',async configured=>{
 plans[1].hasMonthlyCheckout=configured==='month';plans[1].hasYearlyCheckout=configured==='year';
 await act(async()=>root.render(createElement(LandingPricing)));
 const proLink=()=>Array.from(container.querySelectorAll('a')).find(link=>link.textContent===(configured==='month'?'Choose Pro':'Ask about this plan'))!;
 expect(proLink().getAttribute('href')).toBe(configured==='month'?'/auth/sign-up?plan=pro&interval=month':'/contact');
 await act(async()=>Array.from(container.querySelectorAll('button')).find(button=>button.textContent?.includes('Yearly'))!.click());
 const annualLink=Array.from(container.querySelectorAll('a')).find(link=>link.textContent===(configured==='year'?'Choose Pro':'Ask about this plan'))!;
 expect(annualLink.getAttribute('href')).toBe(configured==='year'?'/auth/sign-up?plan=pro&interval=year':'/contact');
 const unavailable=configured==='year'?'month':'year';
 await act(async()=>root.render(await SubscriptionPage({searchParams:Promise.resolve({checkout:'pro',interval:unavailable})})));
 const blocked=Array.from(container.querySelectorAll('button')).find(button=>button.textContent==='Checkout not configured')!;
 expect(blocked.disabled).toBe(true);
 await act(async()=>blocked.click());
 expect(request).not.toHaveBeenCalled();
 await act(async()=>root.render(await SubscriptionPage({searchParams:Promise.resolve({checkout:'pro',interval:configured})})));
 const choose=Array.from(container.querySelectorAll('button')).find(button=>button.textContent==='Choose Pro')!;
 expect(choose.disabled).toBe(false);
 await act(async()=>choose.click());
 expect(request).toHaveBeenCalledWith('billing/checkout',expect.objectContaining({planKey:'pro',interval:configured}));
});


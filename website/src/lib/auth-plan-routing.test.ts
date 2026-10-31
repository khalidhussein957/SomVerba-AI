// @vitest-environment node
import {expect,test,vi} from 'vitest';
import {NextRequest} from 'next/server';
const state=vi.hoisted(()=>({headers:new Headers(),verified:true}));
vi.mock('next/headers',()=>({headers:async()=>state.headers}));
vi.mock('next/navigation',()=>({redirect:(path:string)=>{throw new Error(`redirect:${path}`)}}));
vi.mock('@/server/postgres/auth',()=>({postgresAuth:()=>({api:{getSession:async()=>state.verified?{user:{emailVerified:true}}:null}})}));
import proxy from '../proxy';
import AuthLayout from "../app/[locale]/auth/layout";
test('proxy overwrites client-provided handoff headers with the actual request search',async()=>{
 const response=proxy(new NextRequest('https://app.example/en/auth/sign-up?plan=pro&interval=year',{headers:{'x-somverba-search':'?redirect=https://evil.example'}}));
 state.headers=new Headers({'x-somverba-search':response.headers.get('x-middleware-request-x-somverba-search')!});
 expect(state.headers.get('x-somverba-search')).toBe('?plan=pro&interval=year');
 await expect(AuthLayout({children:null})).rejects.toThrow('redirect:/en/dashboard/subscription?checkout=pro&interval=year');
});
test('an existing session never redirects to an external location supplied in the query',async()=>{
 for(const redirect of ['https://evil.example','//evil.example','/\\evil.example']){
  state.headers=new Headers({'x-somverba-search':new URLSearchParams({redirect}).toString()});
  await expect(AuthLayout({children:null})).rejects.toThrow('redirect:/en/dashboard');
 }
 state.headers=new Headers({'x-somverba-search':'?redirect=%2Fextension%2Fconnect'});
 await expect(AuthLayout({children:null})).rejects.toThrow('redirect:/en/extension/connect');
});

// @vitest-environment jsdom
import * as React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
vi.mock('next/navigation',()=>({usePathname:()=>'/contact'}));
vi.mock('next/link',()=>({default:(props:React.AnchorHTMLAttributes<HTMLAnchorElement>)=>React.createElement('a',props)}));
vi.mock('next/image',()=>({default:(props:React.ImgHTMLAttributes<HTMLImageElement>)=>React.createElement('img',props)}));
vi.mock('motion/react',()=>({motion:{div:({children,className}:React.HTMLAttributes<HTMLDivElement>)=>React.createElement('div',{className},children)}}));
import {Footer} from './footer-section';
import PrivacyPage from "@/app/[locale]/(policies)/privacy/page";
import TermsPage from "@/app/[locale]/(policies)/terms/page";

beforeEach(()=>vi.stubGlobal('React',React));
afterEach(()=>vi.unstubAllGlobals());
function rendered(component:React.ComponentType){const container=document.createElement('div');container.innerHTML=renderToStaticMarkup(React.createElement(QueryClientProvider,{client:new QueryClient()},React.createElement(component)));return container;}

test('footer policy links lead to the public policy pages instead of placeholder anchors',()=>{
  const footer=rendered(Footer);
  for(const [label,href] of [['Privacy','/privacy'],['Terms','/terms']]){
    const link=Array.from(footer.querySelectorAll('a')).find(a=>a.textContent===label);
    expect(link?.getAttribute('href')).toBe(href);
  }
});

test.each([
  ['Privacy Policy',PrivacyPage,'/terms','Terms of Service'],
  ['Terms of Service',TermsPage,'/privacy','Privacy Policy'],
] as const)('%s renders readable content, contact and reciprocal policy links',(title,page,href,linkLabel)=>{
  const content=rendered(page);
  expect(content.querySelector('h1')?.textContent).toBe(title);
  expect(content.querySelectorAll('h2').length).toBeGreaterThanOrEqual(5);
  expect(content.querySelector(`a[href="${href}"]`)?.textContent).toBe(linkLabel);
  expect(content.querySelector('a[href="/contact"]')).not.toBeNull();
  expect(content.querySelector('a[href="mailto:hello@somverba.ai"]')).not.toBeNull();
  expect(content.querySelector('a[href="#"]')).toBeNull();
});

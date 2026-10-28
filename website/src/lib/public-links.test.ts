// @vitest-environment jsdom
import {act,createElement} from 'react';
import {createRoot,hydrateRoot,type Root} from 'react-dom/client';
import {renderToStaticMarkup,renderToString} from 'react-dom/server';
import {afterEach,expect,test,vi} from 'vitest';
// Keep the real form and submit handler; UI primitives only supply styling.
vi.mock('@/components/ui/button',()=>({Button:(props:import('react').ComponentProps<'button'>)=>createElement('button',props)}));
vi.mock('@/components/ui/input',()=>({Input:(props:import('react').ComponentProps<'input'>)=>createElement('input',props)}));
vi.mock('@/components/ui/label',()=>({Label:(props:import('react').ComponentProps<'label'>)=>createElement('label',props)}));
vi.mock('lucide-react',()=>({Send:()=>null}));
import {chromeStoreUrl,contactMailto} from './public-links';
import {ExtensionInstallLink} from '../components/extension-install-link';
import {ContactForm} from '../components/contact-form';
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();vi.restoreAllMocks();});
const listing='https://chromewebstore.google.com/detail/somverba/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
test('extension installation requires a configured HTTPS product listing',()=>{
  expect(chromeStoreUrl(listing)).toBe(listing);
  for(const value of [undefined,'','#','javascript:alert(1)','https://chrome.google.com/webstore/category/extensions',listing.replace('https:','http:'),listing.replace('.com/','.com.evil/'),listing+'?redirect=https://evil.example'])expect(chromeStoreUrl(value)).toBeNull();
  vi.stubEnv('NEXT_PUBLIC_CHROME_STORE_URL','');expect(renderToStaticMarkup(createElement(ExtensionInstallLink))).not.toContain('<a');
  vi.stubEnv('NEXT_PUBLIC_CHROME_STORE_URL',listing);const html=renderToStaticMarkup(createElement(ExtensionInstallLink));expect(html).toContain(`href="${listing}"`);expect(html).toContain('Add to Chrome');
});
test('contact composition encodes all fields and rejects missing or oversized input and header injection',()=>{
  const value={name:'A & B',email:'student@example.test',subject:'Question? & help',message:'First line\nSecond & third'};
  const url=new URL(contactMailto(value));expect(url.protocol).toBe('mailto:');expect(url.searchParams.get('subject')).toBe(value.subject);expect(url.searchParams.get('body')).toBe(`Name: A & B\nReply email: student@example.test\n\n${value.message}`);
  for(const bad of [{name:''},{email:'invalid'},{message:'x'.repeat(2001)},{subject:'Hi\r\nBcc: other@example.test'}])expect(()=>contactMailto({...value,...bad})).toThrow();
});

test('server-rendered contact fields cannot submit private data before hydration and enable safely afterward',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  const open=vi.spyOn(window,'open').mockReturnValue(null),container=document.createElement('div');
  const html=renderToString(createElement(ContactForm));container.innerHTML=html;document.body.append(container);let root:Root|undefined;
  try {
    const form=container.querySelector('form')!;
    const fields=Array.from(form.querySelectorAll<HTMLInputElement|HTMLTextAreaElement|HTMLButtonElement>('input,textarea,button'));
    expect(fields).toHaveLength(5);expect(fields.every(field=>field.matches(':disabled'))).toBe(true);
    for(const field of fields)if(field.name)field.value='Private unsent text';
    expect(Array.from(new FormData(form).entries())).toEqual([]);
    expect(html).toContain('<noscript>');expect(html).toContain('href="mailto:hello@somverba.ai"');
    await act(async()=>{root=hydrateRoot(container,createElement(ContactForm))});
    expect(fields.every(field=>!field.matches(':disabled'))).toBe(true);
    for(const [name,value] of Object.entries({name:'Student',email:'student@example.test',subject:'Private question',message:'Private message'}))form.querySelector<HTMLInputElement>(`[name="${name}"]`)!.value=value;
    await act(async()=>{form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))});
    expect(open).toHaveBeenCalledOnce();expect(new URL(open.mock.calls[0][0] as string).searchParams.get('body')).toContain('Private message');
  } finally {if(root)await act(async()=>root!.unmount());container.remove();}
});
test('contact form opens the populated mail draft without claiming delivery or losing entered text',async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);const open=vi.spyOn(window,'open').mockReturnValue(null),container=document.createElement('div'),root=createRoot(container);document.body.append(container);
  try {
    await act(async()=>root.render(createElement(ContactForm)));
    await act(async()=>{container.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))});expect(open).not.toHaveBeenCalled();expect(container.querySelector('[role="alert"]')).not.toBeNull();
    for(const [name,value] of Object.entries({name:'Student',email:'student@example.test',subject:'Support',message:'Please help with my project'})){const input=container.querySelector<HTMLInputElement|HTMLTextAreaElement>(`[name="${name}"]`)!;input.value=value;expect(input.required).toBe(true);}
    await act(async()=>{container.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))});
    expect(open).toHaveBeenCalledOnce();const url=new URL(open.mock.calls[0][0] as string);expect(url.searchParams.get('body')).toContain('Please help with my project');expect(open.mock.calls[0][1]).toBe('_self');expect(container.textContent).toContain('Review and send');expect(container.textContent).not.toContain('Message sent');expect(container.querySelector<HTMLTextAreaElement>('[name="message"]')!.value).toBe('Please help with my project');
  } finally {await act(async()=>root.unmount());container.remove();}
});

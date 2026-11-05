// @vitest-environment jsdom
import {act,createElement} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import {AppShell} from './app-shell';

const mocks=vi.hoisted(()=>({signOut:vi.fn(),request:vi.fn(async()=>({})),replace:vi.fn()}));
vi.mock('@/lib/postgres/client',()=>({request:mocks.request}));
vi.mock('next/navigation',()=>({usePathname:()=>'/dashboard/settings',useRouter:()=>({replace:mocks.replace})}));
vi.mock('@/lib/postgres/session',()=>({usePostgresSession:()=>({data:{user:{name:'Student with a long display name',email:'student-with-a-long-address@example.test'}}}),useAdminAccess:()=>({data:{isAdmin:false}}),useAppAuth:()=>({signOut:mocks.signOut})}));
vi.mock('@/lib/postgres/operations',()=>{const mutate=async()=>{};return {useOperationMutation:()=>mutate};});
vi.mock('@/lib/postgres/workspace-api',()=>({api:{workspaces:{ensureMinePersonal:{}}}}));
vi.mock('./workspace-switcher',()=>({WorkspaceSwitcher:()=>null}));
vi.mock('./sidebar-tools',()=>({SidebarNewMenu:()=>null,SidebarDocuments:()=>null,SidebarSetup:()=>null,SidebarSupport:()=>null,SidebarAllowance:()=>null}));
vi.mock('@/components/dashboard/notifications-menu',()=>({NotificationsMenu:()=>null}));
vi.mock('@/components/dashboard/invitations-badge',()=>({InvitationsBadge:()=>null}));

let root:Root,container:HTMLDivElement;
beforeEach(()=>{
  mocks.signOut.mockReset().mockResolvedValue(undefined);mocks.request.mockClear();mocks.replace.mockClear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()}));
  container=document.createElement('div');document.body.append(container);root=createRoot(container);
});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.unstubAllGlobals();});

async function openAccount(){
 const account=document.querySelector<HTMLButtonElement>('[aria-label="Account menu"]')!;
 await act(async()=>account.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})));
 const signout=[...document.querySelectorAll<HTMLElement>('[role=menuitem]')].find(item=>item.textContent==='Sign out')!;
 await act(async()=>{signout.click();await new Promise(resolve=>setTimeout(resolve,30));});
 return {account,dialog:[...document.querySelectorAll<HTMLElement>('[role=dialog]')].find(dialog=>dialog.querySelector('h2')?.textContent==='Sign out?')!};
}
async function renderShell(width=1280){
 vi.stubGlobal('innerWidth',width);
 const shellProps={section:'user' as const,children:'Workspace content'};
 await act(async()=>root.render(createElement(QueryClientProvider,{client:new QueryClient()},createElement(AppShell,shellProps))));
 if(width<768)await act(async()=>document.querySelector<HTMLButtonElement>('[data-slot=sidebar-trigger]')!.click());
}
test.each([320,1280])('sign-out modal focuses Cancel and restores account focus at %i',async width=>{
 await renderShell(width);
 let {account,dialog}=await openAccount();
 expect(dialog).toBeDefined();expect(document.querySelector('[role=menu]')).toBeNull();
 const cancel=[...dialog.querySelectorAll('button')].find(button=>button.textContent==='Stay signed in')!;
 expect(document.activeElement).toBe(cancel);
 await act(async()=>{cancel.click();await new Promise(resolve=>setTimeout(resolve,30));});
 expect(document.activeElement).toBe(account);expect(mocks.signOut).not.toHaveBeenCalled();
 ({account,dialog}=await openAccount());
 await act(async()=>{dialog.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await new Promise(resolve=>setTimeout(resolve,30));});
 expect(document.activeElement).toBe(account);expect(mocks.signOut).not.toHaveBeenCalled();
});
test('pending sign-out cannot be cancelled and successful completion redirects',async()=>{
 let finish!:()=>void;mocks.signOut.mockImplementation(()=>new Promise<void>(resolve=>{finish=resolve;}));
 await renderShell();const {dialog}=await openAccount();
 await act(async()=>[...dialog.querySelectorAll('button')].find(button=>button.textContent==='Sign out')!.click());
 expect([...dialog.querySelectorAll('button')].every(button=>button.disabled)).toBe(true);
 await act(async()=>dialog.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));
 expect(dialog.isConnected).toBe(true);expect(mocks.request).toHaveBeenCalledWith('extension/revoke-all',{});
 await act(async()=>{finish();await new Promise(resolve=>setTimeout(resolve,30));});
 expect(mocks.replace).toHaveBeenCalledWith('/');expect(dialog.isConnected).toBe(false);
});

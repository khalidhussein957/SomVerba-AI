// @vitest-environment jsdom
import {act,createElement} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import {AppShell} from './app-shell';

vi.mock('next/navigation',()=>({usePathname:()=>'/dashboard/settings',useRouter:()=>({replace:vi.fn()})}));
vi.mock('@/lib/postgres/session',()=>({usePostgresSession:()=>({data:{user:{name:'Student with a long display name',email:'student-with-a-long-address@example.test'}}}),useAdminAccess:()=>({data:{isAdmin:false}}),useAppAuth:()=>({signOut:vi.fn()})}));
vi.mock('@/lib/postgres/operations',()=>{const mutate=async()=>{};return {useOperationMutation:()=>mutate};});
vi.mock('@/lib/postgres/workspace-api',()=>({api:{workspaces:{ensureMinePersonal:{}}}}));
vi.mock('./workspace-switcher',()=>({WorkspaceSwitcher:()=>null}));
vi.mock('./sidebar-tools',()=>({SidebarNewMenu:()=>null,SidebarDocuments:()=>null,SidebarSetup:()=>null,SidebarSupport:()=>null,SidebarAllowance:()=>null}));
vi.mock('@/components/dashboard/notifications-menu',()=>({NotificationsMenu:()=>null}));
vi.mock('@/components/dashboard/invitations-badge',()=>({InvitationsBadge:()=>null}));

let root:Root,container:HTMLDivElement;
beforeEach(()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()}));
  container=document.createElement('div');document.body.append(container);root=createRoot(container);
});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.unstubAllGlobals();});

test.each([320,768,1440])('language options live in the account menu at width %i',async width=>{
  vi.stubGlobal('innerWidth',width);
  const shellProps={section:'user' as const,children:'Workspace content'};
  await act(async()=>root.render(createElement(QueryClientProvider,{client:new QueryClient()},createElement(AppShell,shellProps))));
  expect(document.querySelector('header select')).toBeNull();
  if(width<768){
    const toggle=[...document.querySelectorAll('button')].find(el=>el.textContent?.includes('Toggle Sidebar'))!;
    await act(async()=>toggle.click());
  }
  const account=document.querySelector<HTMLButtonElement>('[aria-label="Account menu"]');expect(account).not.toBeNull();
  await act(async()=>account!.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})));
  const menu=document.querySelector('[role="menu"]');expect(menu).not.toBeNull();
  const options=[...menu!.querySelectorAll('[role="menuitemradio"]')];
  expect(options.map(el=>el.textContent)).toEqual(['English','Soomaali']);
  expect(options.map(el=>el.getAttribute('aria-checked'))).toEqual(['true','false']);
  expect(menu!.textContent).toContain('Profile');expect(menu!.textContent).toContain('Sign out');
  expect(menu!.className).toContain('max-w-[calc(100vw-1rem)]');
});

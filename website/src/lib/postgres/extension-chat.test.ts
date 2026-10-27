// @vitest-environment jsdom
import {act,createElement,useLayoutEffect} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';
vi.mock('../../../../som-verba-ai/lib/api',()=>({openChat:vi.fn()}));
vi.mock('../../../../som-verba-ai/lib/chat-stream',()=>({streamChat:vi.fn()}));
vi.mock('../../../../som-verba-ai/lib/config',()=>({API_URL:'http://localhost/api/postgres/extension'}));
import {openChat} from '../../../../som-verba-ai/lib/api';
import {streamChat} from '../../../../som-verba-ai/lib/chat-stream';
import {useChat} from '../../../../som-verba-ai/lib/use-chat';
const clearStoredToken=vi.fn();
let current:ReturnType<typeof useChat>,root:Root,container:HTMLDivElement;
function Harness({token}:{token:string}){const state=useChat(token,clearStoredToken);useLayoutEffect(()=>{current=state});return null;}
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done});return {promise,resolve};}
beforeEach(()=>{vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.resetAllMocks();container=document.createElement('div');document.body.append(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.unstubAllGlobals();});
test('New chat blocks Send until its response chooses the new conversation',async()=>{
  vi.mocked(openChat).mockResolvedValueOnce({conversationId:'old',messages:[]});
  await act(async()=>root.render(createElement(Harness,{token:'token'})));
  await act(async()=>current.setDraft('Retained draft'));
  const next=deferred<Awaited<ReturnType<typeof openChat>>>();vi.mocked(openChat).mockReturnValueOnce(next.promise);
  let opening:Promise<void>;await act(async()=>{opening=current.open(true)});
  expect(current.loading).toBe(true);await act(async()=>current.send());expect(streamChat).not.toHaveBeenCalled();expect(current.draft).toBe('Retained draft');
  await act(async()=>{next.resolve({conversationId:'new',messages:[]});await opening});
  vi.mocked(streamChat).mockResolvedValue('Saved reply');await act(async()=>current.send());
  expect(streamChat).toHaveBeenCalledWith(expect.objectContaining({conversationId:'new',message:'Retained draft'}));expect(current.messages).toEqual([{role:'user',content:'Retained draft'},{role:'assistant',content:'Saved reply'}]);
});
test('an older open response cannot replace the latest chat and failed switches preserve drafts',async()=>{
  vi.mocked(openChat).mockResolvedValueOnce({conversationId:'old',messages:[]});await act(async()=>root.render(createElement(Harness,{token:'token'})));
  const first=deferred<Awaited<ReturnType<typeof openChat>>>(),last=deferred<Awaited<ReturnType<typeof openChat>>>();vi.mocked(openChat).mockReturnValueOnce(first.promise).mockReturnValueOnce(last.promise);
  await act(async()=>{void current.open(true);void current.open(true)});
  await act(async()=>last.resolve({conversationId:'latest',messages:[]}));await act(async()=>first.resolve({conversationId:'stale',messages:[]}));expect(current.conversationId).toBe('latest');
  await act(async()=>current.setDraft('Unsent'));vi.mocked(openChat).mockRejectedValueOnce(new Error('offline'));await act(async()=>current.open(true));expect(current.conversationId).toBe('latest');expect(current.draft).toBe('Unsent');expect(current.loading).toBe(false);
});
test('token replacement ignores an old stream completion and partial chunks',async()=>{
  vi.mocked(openChat).mockResolvedValueOnce({conversationId:'old',messages:[]}).mockResolvedValueOnce({conversationId:'new-user',messages:[]});await act(async()=>root.render(createElement(Harness,{token:'old-token'})));await act(async()=>current.setDraft('Old message'));
  const reply=deferred<string>();vi.mocked(streamChat).mockReturnValueOnce(reply.promise);await act(async()=>{void current.send()});const input=vi.mocked(streamChat).mock.calls[0][0];
  await act(async()=>root.render(createElement(Harness,{token:'new-token'})));await act(async()=>{input.onText('Private old chunk');reply.resolve('Old reply')});expect(current.conversationId).toBe('new-user');expect(current.messages).toEqual([]);expect(current.partial).toBeNull();
});
test('expired extension sessions clear credentials and disable sending',async()=>{
  vi.mocked(openChat).mockResolvedValue(null);await act(async()=>root.render(createElement(Harness,{token:'expired'})));
  expect(clearStoredToken).toHaveBeenCalledOnce();expect(current.conversationId).toBeNull();await act(async()=>current.setDraft('Unsent'));await act(async()=>current.send());expect(streamChat).not.toHaveBeenCalled();
});
test('chat API maps only unauthorized responses to an expired session',async()=>{
  const api=await vi.importActual<typeof import('../../../../som-verba-ai/lib/api')>('../../../../som-verba-ai/lib/api');
  const fetcher=vi.fn().mockResolvedValueOnce({ok:false,status:401,json:async()=>({error:'Expired'})}).mockResolvedValueOnce({ok:false,status:503,json:async()=>({error:'Unavailable'})});vi.stubGlobal('fetch',fetcher);
  expect(await api.openChat('expired')).toBeNull();await expect(api.openChat('valid')).rejects.toThrow('Unavailable');
});

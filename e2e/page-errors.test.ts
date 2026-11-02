import {expect,test} from 'vitest';
import type {Page,Request} from '@playwright/test';
import {EventEmitter} from 'node:events';
import {recordPageErrors,isReloadedCursorCancellation,isSuccessfulDocumentPoll,type RecordedPageError} from './page-errors';
const url='http://localhost:3200/api/postgres/documents/doc-id/cursors';
const event:RecordedPageError={message:'/localhost:3200/api/postgres/documents/doc-id/cursors due to access control checks.',stack:`Fetch API cannot load ${url} due to access control checks.\n at request`,reload:{start:10,end:20,origin:'http://localhost:3200'}};
test('requires a successful fresh exact cursor request after explicit WebKit reload',()=>{expect(isReloadedCursorCancellation(event,'webkit',[{url,started:21}])).toBe(true);for(const success of [[],[{url,started:19}],[{url:url+'/other',started:21}]])expect(isReloadedCursorCancellation(event,'webkit',success)).toBe(false);});
test('never filters runtime errors, real access failures outside reload, other origins, endpoints or browsers',()=>{
 const success=[{url,started:21}];for(const error of [{...event,reload:undefined},{...event,stack:'TypeError: Cannot read property x'},{...event,stack:event.stack!.replace('/cursors','/steps')},{...event,stack:event.stack!.replace('localhost:3200','evil.example')},{...event,reload:{...event.reload!,end:undefined}}])expect(isReloadedCursorCancellation(error,'webkit',success)).toBe(false);
 for(const browser of ['firefox','chromium'])expect(isReloadedCursorCancellation(event,browser,success)).toBe(false);
});

test('reload synchronization matches a successful metadata poll for the exact document',()=>{
 const poll={url:'http://localhost:3200/api/postgres/editor/documents.get',status:200,method:'POST',documentId:'document-one'};
 expect(isSuccessfulDocumentPoll(poll,'document-one')).toBe(true);
 for(const changed of [{...poll,status:403},{...poll,method:'GET'},{...poll,documentId:'document-two'},{...poll,url:'http://localhost:3200/api/postgres/editor/documents.list'}])expect(isSuccessfulDocumentPoll(changed,'document-one')).toBe(false);
});

test('steps cancellation requires a verified successful GET of the exact old version after reload',()=>{
 const stepsUrl=url.replace('/cursors','/steps?version=20');
 const steps={...event,stack:`Fetch API cannot load ${stepsUrl} due to access control checks.`,reload:{...event.reload!,inFlight:[{url:stepsUrl,method:'GET'}]}};
 const success=[{url:stepsUrl,method:'GET',status:200,started:21}];
 expect(isReloadedCursorCancellation(steps,'webkit',success)).toBe(true);
 for(const changed of [[],[{...success[0],method:'POST'}],[{...success[0],started:19}],[{...success[0],url:stepsUrl.replace('20','21')}]])expect(isReloadedCursorCancellation(steps,'webkit',changed)).toBe(false);
 expect(isReloadedCursorCancellation({...steps,reload:{...steps.reload,inFlight:[]}},'webkit',success)).toBe(true);
 expect(isReloadedCursorCancellation(steps,'webkit',[{...success[0],status:403}])).toBe(false);
 for(const changed of [{...steps,reload:undefined},{...steps,stack:steps.stack.replace('version=20','version=20&other=true')},{...steps,stack:steps.stack.replace('localhost:3200','evil.example')}])expect(isReloadedCursorCancellation(changed,'webkit',success)).toBe(false);
});

test.each([{afterCommit:false,method:'GET'},{afterCommit:true,method:'GET'},{afterCommit:false,method:'POST'},{afterCommit:true,method:'POST'}])('reload tracks only old-document $method polls; afterCommit=$afterCommit',async({afterCommit,method})=>{
 const stepsUrl=method==='GET'?url.replace('/cursors','/steps?version=1'):'http://localhost:3200/api/postgres/editor/versions.list';const frame={};
 const request={url:()=>stepsUrl,method:()=>method,postData:()=>method==='POST'?'{"id":"doc-id"}':null} as Request;
 const page=Object.assign(new EventEmitter(),{
  url:()=> 'http://localhost:3200/postgres',mainFrame:()=>frame,
  reload:async()=>{
   if(afterCommit)page.emit('framenavigated',frame);
   page.emit('request',request);
   page.emit('pageerror',{message:`Fetch API cannot load ${stepsUrl} due to access control checks.`});
   page.emit('requestfailed',request);
   if(!afterCommit)page.emit('framenavigated',frame);
  },
 });
 const recorder=recordPageErrors(page as unknown as Page,'webkit');
 await recorder.reload();
 await new Promise(resolve=>setTimeout(resolve,2));
 const fresh={...request} as Request;
 page.emit('request',fresh);
 page.emit('response',{ok:()=>true,status:()=>200,url:()=>stepsUrl,request:()=>fresh});
 expect(recorder.unexpected()).toHaveLength(afterCommit?1:0);
});

test('read RPC cancellation requires fresh exact POST body and rejects writes, AI, failures and other origins',()=>{
 const rpcUrl='http://localhost:3200/api/postgres/editor/versions.list';
 const old={url:rpcUrl,method:'POST',body:'{"id":"one"}'};
 const rpc={...event,stack:`Fetch API cannot load ${rpcUrl} due to access control checks.`,reload:{...event.reload!,inFlight:[old]}};
 const fresh={...old,status:200,started:21};
 expect(isReloadedCursorCancellation(rpc,'webkit',[fresh])).toBe(true);
 for(const changed of [{...fresh,body:'{"id":"two"}'},{...fresh,method:'GET'},{...fresh,status:403},{...fresh,started:19},{...fresh,url:rpcUrl+'?other=true'}])expect(isReloadedCursorCancellation(rpc,'webkit',[changed])).toBe(false);
 for(const endpoint of ['documents.updateContent','ai.grammar.check','users.deleteAccount']){
  const changedUrl=rpcUrl.replace('versions.list',endpoint);
  const changed={...rpc,stack:rpc.stack.replace(rpcUrl,changedUrl),reload:{...rpc.reload,inFlight:[{...old,url:changedUrl}]}};
  expect(isReloadedCursorCancellation(changed,'webkit',[{...fresh,url:changedUrl}])).toBe(false);
 }
 expect(isReloadedCursorCancellation({...rpc,reload:undefined},'webkit',[fresh])).toBe(false);
 expect(isReloadedCursorCancellation({...rpc,stack:rpc.stack.replace('localhost:3200','evil.example')},'webkit',[fresh])).toBe(false);
 expect(isReloadedCursorCancellation({...rpc,reload:{...rpc.reload,inFlight:[{...old,method:'GET'}]}},'webkit',[fresh])).toBe(false);
});

test.each(['workspaces.listMine','workspaces.deleteWorkspace'])('only cancelled verified read polls are classified after navigation: %s',async operation=>{
 const rpcUrl='http://localhost:3200/api/postgres/workspace-ops',body=JSON.stringify({operation,args:{}});
 const page=Object.assign(new EventEmitter(),{url:()=> 'http://localhost:3200/en/dashboard'});
 const request={url:()=>rpcUrl,method:()=> 'POST',postData:()=>body,failure:()=>({errorText:'Load request cancelled'})} as Request;
 const recorder=recordPageErrors(page as unknown as Page,'webkit');
 page.emit('request',request);page.emit('requestfailed',request);page.emit('pageerror',{message:`Fetch API cannot load ${rpcUrl} due to access control checks.`});
 expect(recorder.unexpected()).toHaveLength(1);
 await new Promise(resolve=>setTimeout(resolve,2));
 const fresh={...request} as Request;page.emit('request',fresh);page.emit('response',{ok:()=>true,status:()=>200,url:()=>rpcUrl,request:()=>fresh});
 expect(recorder.unexpected()).toHaveLength(operation==='workspaces.listMine'?0:1);
});

test('WebKit unload rejection without a request event requires an identical successful read before and after reload',()=>{
 const rpcUrl='http://localhost:3200/api/postgres/editor/presence.cursors';
 const rpc={...event,stack:`Fetch API cannot load ${rpcUrl} due to access control checks.`,reload:{...event.reload!,inFlight:[]}};
 const old={url:rpcUrl,method:'POST',body:'{"documentId":"one"}',status:200,started:9};
 const fresh={...old,started:21};
 expect(isReloadedCursorCancellation(rpc,'webkit',[old,fresh])).toBe(true);
 for(const previous of [{...old,status:403},{...old,method:'GET'},{...old,body:'{"documentId":"two"}'},{...old,started:11}])expect(isReloadedCursorCancellation(rpc,'webkit',[previous,fresh])).toBe(false);
 expect(isReloadedCursorCancellation(rpc,'webkit',[fresh])).toBe(false);
 expect(isReloadedCursorCancellation(rpc,'webkit',[old,{...fresh,status:403}])).toBe(false);
 expect(isReloadedCursorCancellation({...rpc,reload:undefined},'webkit',[old,fresh])).toBe(false);
 const writeUrl=rpcUrl.replace('presence.cursors','documents.updateContent');
 expect(isReloadedCursorCancellation({...rpc,stack:rpc.stack.replace(rpcUrl,writeUrl)},'webkit',[{...old,url:writeUrl},{...fresh,url:writeUrl}])).toBe(false);
});

test.each(['workspaces.listMine','workspaces.deleteWorkspace'])('reload only classifies a verified workspace read: %s',operation=>{
 const rpcUrl='http://localhost:3200/api/postgres/workspace-ops',body=JSON.stringify({operation,args:{}});
 const rpc={...event,stack:`Fetch API cannot load ${rpcUrl} due to access control checks.`,reload:{...event.reload!,inFlight:[]}};
 const old={url:rpcUrl,method:'POST',body,status:200,started:9},fresh={...old,started:21};
 expect(isReloadedCursorCancellation(rpc,'webkit',[old,fresh])).toBe(operation==='workspaces.listMine');
 expect(isReloadedCursorCancellation(rpc,'webkit',[old,{...fresh,status:403}])).toBe(false);
});

test.each(['auth/get-session','account/writing'])('reload requires exact successful GETs for %s',endpoint=>{
 const rpcUrl=`http://localhost:3200/api/postgres/${endpoint}`;
 const rpc={...event,stack:`Fetch API cannot load ${rpcUrl} due to access control checks.`};
 const old={url:rpcUrl,method:'GET',status:200,started:9},fresh={...old,started:21};
 expect(isReloadedCursorCancellation(rpc,'webkit',[old,fresh])).toBe(true);
 expect(isReloadedCursorCancellation(rpc,'webkit',[old,{...fresh,status:403}])).toBe(false);
 expect(isReloadedCursorCancellation(rpc,'webkit',[{...old,method:'POST'},fresh])).toBe(false);
 expect(isReloadedCursorCancellation({...rpc,reload:undefined},'webkit',[old,fresh])).toBe(false);
});

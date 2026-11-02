import type {Page,Request} from '@playwright/test';
type PollRequest={url:string;method:string;body?:string|null};
export type RecordedPageError={message:string;stack?:string;newDocument?:boolean;reload?:{start:number;end?:number;origin:string;committed?:boolean;inFlight?:PollRequest[]}};
export type SuccessfulRequest={url:string;started:number;method?:string;body?:string|null;status?:number};
// WebKit can report an aborted old-document poll as a page error during reload.
// Steps additionally require a matching old-document GET before reload commits.
export function isReloadedCursorCancellation(error:RecordedPageError,browser:string,successes:SuccessfulRequest[]){
 if(browser!=='webkit'||!error.reload?.end||error.newDocument)return false;
 const match=/Fetch API cannot load (https?:\/\/\S+) due to access control checks\./.exec(error.stack??error.message);
 if(!match)return false;
 let url:URL;try{url=new URL(match[1]);}catch{return false;}
 if(url.origin!==error.reload.origin)return false;
 const cursor=!url.search&&/^\/api\/postgres\/(documents|projects)\/[^/]+\/cursors$/.test(url.pathname);
 const steps=/^\?version=\d+$/.test(url.search)&&/^\/api\/postgres\/(documents|projects)\/[^/]+\/steps$/.test(url.pathname);
 const sessionRead=!url.search&&/^\/api\/postgres\/(auth\/get-session|account\/writing)$/.test(url.pathname);
 if(sessionRead)return successes.some(old=>old.url===url.href&&old.method==='GET'&&old.status===200&&old.started<error.reload!.start&&successes.some(fresh=>fresh.url===old.url&&fresh.method==='GET'&&fresh.status===200&&fresh.started>error.reload!.end!));
 const readRpc=!url.search&&/^\/api\/postgres\/editor\/(documents\.get|versions\.list|workspaces\.listMembers|claims\.listForDocument|users\.myUsage|presence\.cursors)$/.test(url.pathname);
 const workspaceRpc=!url.search&&url.pathname==='/api/postgres/workspace-ops';
 if(readRpc||workspaceRpc){
  // WebKit can reject a timer's fetch while unloading before emitting a request
  // event. Require the exact read/body to succeed both before and after reload.
  const previous=successes.filter(old=>old.url===url.href&&old.status===200&&old.started<error.reload!.start);
  return [...(error.reload.inFlight??[]),...previous].some(old=>{
   if(old.url!==url.href||old.method!=='POST'||typeof old.body!=='string')return false;
   if(workspaceRpc){try{if(!['workspaces.listMine','organizations.listMine','workspaceInvitations.listMine'].includes(JSON.parse(old.body).operation))return false;}catch{return false;}}
   return successes.some(fresh=>fresh.url===old.url&&fresh.method==='POST'&&fresh.body===old.body&&fresh.status===200&&fresh.started>error.reload!.end!);
  });
 }
 if(!cursor&&!steps)return false;
 return successes.some(request=>request.url===url.href&&request.started>error.reload!.end!&&(!steps||(request.method==='GET'&&request.status===200)));
}
export function isSuccessfulDocumentPoll(input:{url:string;status:number;method:string;documentId:unknown},expectedId:string){
 return input.status>=200&&input.status<300&&input.method==='POST'&&new URL(input.url).pathname==='/api/postgres/editor/documents.get'&&input.documentId===expectedId;
}
export function recordPageErrors(page:Page,browser:string){
 const errors:RecordedPageError[]=[],successes:SuccessfulRequest[]=[];
 const started=new WeakMap<object,number>(),inFlight=new Map<Request,PollRequest>();let reload:RecordedPageError['reload'];
 const cancelled:{request:PollRequest;time:number}[]=[];
 page.on('request',request=>{
  started.set(request,Date.now());const entry={url:request.url(),method:request.method(),body:request.postData()};inFlight.set(request,entry);
  // A poll may start between asking Playwright to reload and navigation commit.
  if(reload&&!reload.committed)reload.inFlight?.push(entry);
 });
 page.on('framenavigated',frame=>{if(reload&&frame===page.mainFrame())reload.committed=true;});
 page.on('requestfinished',request=>inFlight.delete(request));
 page.on('requestfailed',request=>{
  if(browser==='webkit'&&/cancelled|canceled|aborted/i.test(request.failure?.()?.errorText??''))cancelled.push({request:{url:request.url(),method:request.method(),body:request.postData()},time:Date.now()});
  inFlight.delete(request);
 });
 page.on('response',response=>{if(response.ok())successes.push({url:response.url(),started:started.get(response.request())??0,method:response.request().method(),body:response.request().postData(),status:response.status()});});
 page.on('pageerror',error=>errors.push({message:error.message,stack:error.stack,...(reload?{reload,newDocument:!!reload.committed}: {})}));
 return {unexpected:()=>errors.filter(error=>{
  if(isReloadedCursorCancellation(error,browser,successes))return false;
  if(browser!=='webkit')return true;
  const match=/Fetch API cannot load (https?:\/\/\S+) due to access control checks\./.exec(error.stack??error.message);
  if(!match)return true;
  return !cancelled.some(({request:old,time})=>{
   if(old.url!==match[1])return false;
   const url=new URL(old.url);if(url.origin!==new URL(page.url()).origin)return false;
   if(old.method==='GET'&&!url.search&&/^\/api\/postgres\/(auth\/get-session|account\/writing)$/.test(url.pathname))return successes.some(fresh=>fresh.url===old.url&&fresh.method==='GET'&&fresh.status===200&&fresh.started>time);
   if(old.method==='GET'&&/^\/api\/postgres\/(documents|projects)\/[^/]+\/steps$/.test(url.pathname)&&/^\?version=\d+$/.test(url.search))return successes.some(fresh=>fresh.url===old.url&&fresh.method==='GET'&&fresh.status===200&&fresh.started>time);
   if(old.method!=='POST'||!old.body||url.search)return false;
   let read=/^\/api\/postgres\/editor\/(documents\.get|versions\.list|workspaces\.listMembers|claims\.listForDocument|users\.myUsage|presence\.cursors)$/.test(url.pathname);
   if(url.pathname==='/api/postgres/workspace-ops'){try{read=['workspaces.listMine','organizations.listMine','workspaceInvitations.listMine'].includes(JSON.parse(old.body).operation);}catch{return false;}}
   return read&&successes.some(fresh=>fresh.url===old.url&&fresh.method===old.method&&fresh.body===old.body&&fresh.status===200&&fresh.started>time);
  });
 }).map(error=>error.message),
  reload:async()=>{
   const documentId=/^\/(?:en\/|so\/)?dashboard\/documents\/([^/]+)$/.exec(new URL(page.url()).pathname)?.[1];
   if(documentId){
    // Reload just after this document's metadata poll finishes, rather than
    // aborting that RPC mid-flight. Only verified read polls can be classified.
    const poll=await page.waitForResponse(response=>{
     if(new URL(response.url()).pathname!=='/api/postgres/editor/documents.get')return false;
     const request=response.request();
     return isSuccessfulDocumentPoll({url:response.url(),status:response.status(),method:request.method(),documentId:request.method()==='POST'?request.postDataJSON()?.id:undefined},documentId);
    });
    await poll.finished();
   }
   const window={start:Date.now(),origin:new URL(page.url()).origin,end:undefined as number|undefined,inFlight:[...inFlight.values()]};reload=window;try{await page.reload();}finally{window.end=Date.now();reload=undefined;}
   if(browser==='webkit'&&documentId){
    // The new editor may already poll a newer version. Verify the exact old
    // read in the new browser document instead of suppressing access failures.
    const reads=new Set<string>();
    for(const error of errors.filter(error=>error.reload===window)){
     const match=/Fetch API cannot load (https?:\/\/\S+) due to access control checks\./.exec(error.stack??error.message);
     if(!match)continue;
     const url=new URL(match[1]);
     if(url.origin===window.origin&&url.pathname===`/api/postgres/documents/${documentId}/steps`&&/^\?version=\d+$/.test(url.search))reads.add(url.href);
    }
    for(const url of reads)await page.evaluate(async target=>{try{await fetch(target,{credentials:'same-origin',cache:'no-store'});}catch{/* Keep failed probes visible in unexpected(). */}},url);
   }
  }};
}

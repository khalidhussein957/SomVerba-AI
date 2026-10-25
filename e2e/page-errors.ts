import type {Page} from '@playwright/test';
export type RecordedPageError={message:string;stack?:string;reload?:{start:number;end?:number;origin:string}};
export type SuccessfulRequest={url:string;started:number};
// WebKit can report an aborted old-document cursor poll as a page error during
// reload. Require both the explicit reload window and a successful fresh poll.
export function isReloadedCursorCancellation(error:RecordedPageError,browser:string,successes:SuccessfulRequest[]){
 if(browser!=='webkit'||!error.reload?.end)return false;
 const match=/Fetch API cannot load (https?:\/\/\S+) due to access control checks\./.exec(error.stack??error.message);
 if(!match)return false;
 let url:URL;try{url=new URL(match[1]);}catch{return false;}
 if(url.origin!==error.reload.origin||url.search||!/^\/api\/postgres\/(documents|projects)\/[^/]+\/cursors$/.test(url.pathname))return false;
 return successes.some(request=>request.url===url.href&&request.started>error.reload!.end!);
}
export function isSuccessfulDocumentPoll(input:{url:string;status:number;method:string;documentId:unknown},expectedId:string){
 return input.status>=200&&input.status<300&&input.method==='POST'&&new URL(input.url).pathname==='/api/postgres/editor/documents.get'&&input.documentId===expectedId;
}
export function recordPageErrors(page:Page,browser:string){
 const errors:RecordedPageError[]=[],successes:SuccessfulRequest[]=[];
 const started=new WeakMap<object,number>();let reload:RecordedPageError['reload'];
 page.on('request',request=>started.set(request,Date.now()));
 page.on('response',response=>{if(response.ok())successes.push({url:response.url(),started:started.get(response.request())??0});});
 page.on('pageerror',error=>errors.push({message:error.message,stack:error.stack,...(reload?{reload}: {})}));
 return {unexpected:()=>errors.filter(error=>!isReloadedCursorCancellation(error,browser,successes)).map(error=>error.message),
  reload:async()=>{
   const documentId=/^\/dashboard\/documents\/([^/]+)$/.exec(new URL(page.url()).pathname)?.[1];
   if(documentId){
    // Reload just after this document's metadata poll finishes, rather than
    // aborting that RPC mid-flight. Keep the error classifier cursor-only.
    const poll=await page.waitForResponse(response=>{
     if(new URL(response.url()).pathname!=='/api/postgres/editor/documents.get')return false;
     const request=response.request();
     return isSuccessfulDocumentPoll({url:response.url(),status:response.status(),method:request.method(),documentId:request.method()==='POST'?request.postDataJSON()?.id:undefined},documentId);
    });
    await poll.finished();
   }
   const window={start:Date.now(),origin:new URL(page.url()).origin,end:undefined as number|undefined};reload=window;try{await page.reload();}finally{window.end=Date.now();reload=undefined;}}};
}

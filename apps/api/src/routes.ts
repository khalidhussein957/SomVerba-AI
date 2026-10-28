type Handler=(request:Request,context:{params:Promise<Record<string,unknown>>})=>Response|Promise<Response>;
// Lazy initialization keeps health checks and simple endpoints from booting
// document parsers and all AI SDKs. Bundled imports never fetch remote code.
const modules={
 account:()=>import('../../../website/src/app/api/postgres/account/[[...path]]/route'),
 admin:()=>import('../../../website/src/app/api/postgres/admin/[...path]/route'),
 ai:()=>import('../../../website/src/app/api/postgres/ai/[...path]/route'),
 auth:()=>import('../../../website/src/app/api/postgres/auth/[...all]/route'),
 billing:()=>import('../../../website/src/app/api/postgres/billing/[...path]/route'),
 editor:()=>import('../../../website/src/app/api/postgres/editor/[operation]/route'),
 extension:()=>import('../../../website/src/app/api/postgres/extension/[...path]/route'),
 upload:()=>import('../../../website/src/app/api/postgres/files/upload/route'),
 file:()=>import('../../../website/src/app/api/postgres/files/[id]/route'),
 inbox:()=>import('../../../website/src/app/api/postgres/inbox/route'),
 maintenance:()=>import('../../../website/src/app/api/postgres/maintenance/route'),
 projectOps:()=>import('../../../website/src/app/api/postgres/project-ops/route'),
 workspaceOps:()=>import('../../../website/src/app/api/postgres/workspace-ops/route'),
 core:()=>import('../../../website/src/app/api/postgres/[...path]/route'),
};
export function selectRoute(pathname:string):{name:keyof typeof modules;params:Record<string,unknown>}|null{
 if(!pathname.startsWith('/api/postgres/'))return null;
 const path=pathname.slice('/api/postgres/'.length).split('/').filter(Boolean).map(decodeURIComponent);
 const [first,...rest]=path;
 if(first==='account')return {name:'account',params:{path:rest}};
 if(['admin','ai','auth','billing','extension'].includes(first)&&rest.length)return {name:first as 'admin',params:{path:rest,all:rest}};
 if(first==='editor'&&rest.length===1)return {name:'editor',params:{operation:rest[0]}};
 if(first==='files'&&rest.length===1)return {name:rest[0]==='upload'?'upload':'file',params:{id:rest[0]}};
 if(path.length===1){const names:Record<string,'inbox'|'maintenance'|'projectOps'|'workspaceOps'>={inbox:'inbox',maintenance:'maintenance','project-ops':'projectOps','workspace-ops':'workspaceOps'};if(names[first])return {name:names[first],params:{}};}
 return path.length?{name:'core',params:{path}}:null;
}
export async function dispatch(request:Request):Promise<Response>{
 let selected;try{selected=selectRoute(new URL(request.url).pathname);}catch{return Response.json({error:'Invalid path'},{status:400});}
 if(!selected)return Response.json({error:'Not found'},{status:404});
 const handlers=await modules[selected.name]() as unknown as Record<string,Handler>;
 const allowed=Object.keys(handlers).filter(key=>['GET','POST','OPTIONS'].includes(key));
 if(handlers.GET)allowed.push('HEAD');if(!handlers.OPTIONS)allowed.push('OPTIONS');
 if(request.method==='OPTIONS'&&!handlers.OPTIONS)return new Response(null,{status:204,headers:{Allow:allowed.join(', ')}});
 if(request.method==='HEAD'&&handlers.GET){const result=await handlers.GET(new Request(request,{method:'GET'}),{params:Promise.resolve(selected.params)});void result.body?.cancel().catch(()=>{});return new Response(null,{status:result.status,headers:result.headers});}
 const handler=handlers[request.method];
 if(!handler)return new Response(null,{status:405,headers:{Allow:allowed.join(', ')}});
 return handler(request,{params:Promise.resolve(selected.params)});
}

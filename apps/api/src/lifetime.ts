import {createDatabasePool} from '../../../website/src/server/postgres/db';
import {withPostgresRequest,type PostgresRequestContext} from '../../../website/src/server/postgres/request-context';
import {withServerEnvironment} from '../../../shared/server-environment';
import {withFileBucket,type FileBucket} from '../../../shared/file-bucket';

export type Bindings={HYPERDRIVE:{connectionString:string};[key:string]:unknown};
export async function serveRequest(request:Request,bindings:Bindings,execution:{waitUntil(work:Promise<unknown>):void},handle:(request:Request)=>Promise<Response>,createPool=createDatabasePool):Promise<Response>{
 if(!bindings.HYPERDRIVE?.connectionString)return Response.json({error:'Database binding is not configured'},{status:503});
 const environment=Object.fromEntries(Object.entries(bindings).filter((entry):entry is [string,string]=>typeof entry[1]==='string'));
 const pool=createPool(bindings.HYPERDRIVE.connectionString);
 const context:PostgresRequestContext={pool,pending:new Set()};
 return withFileBucket(bindings.FILES as FileBucket|undefined,()=>withServerEnvironment(environment,()=>withPostgresRequest(context,async()=>{
  try{return await handle(request);}
  catch(error){console.error('API request failed',error instanceof Error?error.name:'Unknown error');return Response.json({error:'Request failed'},{status:500});}
  finally{
   execution.waitUntil((async()=>{
    try{while(context.pending.size)await Promise.allSettled([...context.pending]);}
    finally{await pool.end();}
   })());
  }
 })));
}

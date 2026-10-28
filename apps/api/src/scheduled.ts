import {serveRequest,type Bindings} from './lifetime';
import {dispatch} from './routes';
export async function scheduledMaintenance(bindings:Bindings,execution:{waitUntil(work:Promise<unknown>):void},handle=dispatch){
 const secret=bindings.NEON_MAINTENANCE_SECRET;
 if(typeof secret!=='string'||!secret)throw new Error('Maintenance credential is not configured');
 const request=new Request('https://maintenance.internal/api/postgres/maintenance',{method:'POST',headers:{Authorization:`Bearer ${secret}`}});
 const result=await serveRequest(request,bindings,execution,handle);
 if(!result.ok)throw new Error(`Maintenance failed (${result.status})`);
}

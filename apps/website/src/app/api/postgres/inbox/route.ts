import {serverEnvironment} from '../../../../../../../shared/server-environment';
import {postgresAuth} from '@/server/postgres/auth';
import {ApiError,database} from '@/server/postgres/db';
import {response,jsonBody} from '@/server/postgres/http';
import {notificationService} from '@/server/postgres/notifications';
export const runtime='nodejs';
async function handle(request:Request){return response(async()=>{
  const session=await postgresAuth().api.getSession({headers:request.headers});if(!session?.user.emailVerified)throw new ApiError(401,'Verified account required');
  const service=notificationService(database());
  if(request.method==='POST')return service.read(session.user.id,await jsonBody(request,serverEnvironment().NEON_AUTH_URL!));
  const url=new URL(request.url);return service.list(session.user.id,{cursor:url.searchParams.get('cursor'),kind:url.searchParams.get('kind')??'all',readState:url.searchParams.get('readState')??'all'});
});}
export const GET=handle;export const POST=handle;

import {trackRequestWork} from '@/server/postgres/request-context';
import {serverEnvironment} from '../../../../../../../../shared/server-environment';
import {postgresAuth} from '@/server/postgres/auth';
import {ApiError,database} from '@/server/postgres/db';
import {jsonBody,response} from '@/server/postgres/http';
import {aiService} from '@/server/postgres/ai';
import {billingService} from '@/server/postgres/billing';
export const runtime='nodejs';
export const maxDuration=300;
async function handle(request:Request,context:{params:Promise<{path:string[]}>}){
  const path=(await context.params).path;
  if(path.length===1&&path[0]==='stream'&&request.method==='POST'){
    try{const session=await postgresAuth().api.getSession({headers:request.headers});if(!session?.user.emailVerified)throw new ApiError(401,'Sign in with a verified account');const body=await jsonBody(request,serverEnvironment().NEON_AUTH_URL!);const encoder=new TextEncoder();let connected=true;const stream=new ReadableStream({start(controller){const send=(event:Record<string,unknown>)=>{if(connected)controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));};void trackRequestWork(aiService(database()).stream(session.user.id,body,send).catch(error=>send({error:error instanceof ApiError?error.message:'AI request failed'})).finally(()=>{if(connected){controller.close();connected=false;}}));},cancel(){connected=false;}});return new Response(stream,{headers:{'Content-Type':'text/event-stream','Cache-Control':'no-store','X-Accel-Buffering':'no'}});}catch(error){return response(async()=>{throw error;});}
  }
  return response(async()=>{const session=await postgresAuth().api.getSession({headers:request.headers});if(!session?.user.emailVerified)throw new ApiError(401,'Sign in with a verified account');const user=session.user.id,service=aiService(database());
    if(request.method==='GET'){if(path.length===1&&path[0]==='usage')return billingService(database()).usage(user,new URL(request.url).searchParams.get('workspaceId')??undefined);if(path.length===1&&path[0]==='conversations')return service.conversations(user,new URL(request.url).searchParams.get('cursor'));if(path.length===3&&path[0]==='conversations'&&path[2]==='messages')return service.messages(user,path[1],new URL(request.url).searchParams.get('cursor'));}
    if(request.method==='POST'){const body=await jsonBody(request,serverEnvironment().NEON_AUTH_URL!);if(path.length===1){if(path[0]==='conversations')return service.createConversation(user,body);if(path[0]==='generate')return service.generate(user,body);if(path[0]==='feedback')return service.feedback(user,body);}if(path.length===3&&path[0]==='conversations'&&path[2]==='remove')return service.removeConversation(user,path[1]);}
    throw new ApiError(404,'Not found');});
}
export const GET=handle;export const POST=handle;

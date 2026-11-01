import {trackRequestWork} from '@/server/postgres/request-context';
import {serverEnvironment} from '../../../../../../../../shared/server-environment';
import {extensionBody} from "@/server/postgres/extension-http";
import {aiService} from '@/server/postgres/ai';
import {z} from 'zod';
import {postgresAuth} from '@/server/postgres/auth';
import {database,ApiError} from '@/server/postgres/db';
import {extensionService} from '@/server/postgres/extension';
import {jsonBody,response} from '@/server/postgres/http';
export const runtime='nodejs';
const bearer=(request:Request)=>/^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('authorization')??'')?.[1]??'';
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Allow-Methods':'GET, POST, OPTIONS','Cache-Control':'no-store'};
export function OPTIONS(){return new Response(null,{status:204,headers:cors});}
async function handle(request:Request,context:{params:Promise<{path:string[]}>}) {
  const path=(await context.params).path.join('/');
  if(request.method==='POST' && (path==='chat/stream' || path==='rewrite/stream')) {
    const prepared=await response(async()=>{
      const user=await extensionService(database()).authenticate(bearer(request));
      if(!user)throw new ApiError(401,'Extension session expired; reconnect');
      const input=z.object({requestId:z.uuid(),text:z.string(),intent:z.enum(['improve','rewrite','fix','shorten','expand','tone','ask']).optional(),hint:z.string().optional(),conversationId:z.uuid().optional()}).strict().parse(await extensionBody(request));
      return {userId:user.id,input:{requestId:input.requestId,text:input.text,feature:path==='chat/stream'?'chat':input.intent,hint:input.hint,conversationId:input.conversationId}};
    });
    if(!prepared.ok){for(const [key,value] of Object.entries(cors))prepared.headers.set(key,value);return prepared;}
    const {userId,input}=await prepared.json() as {userId:string;input:unknown};const encoder=new TextEncoder();let disconnected=false;
    return new Response(new ReadableStream({async start(controller){const send=(event:Record<string,unknown>)=>{if(!disconnected)controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));};try{await trackRequestWork(aiService(database()).stream(userId,input,send));}catch(error){send({error:error instanceof ApiError?error.message:'AI request failed'});}finally{if(!disconnected)controller.close();}},cancel(){disconnected=true;}}),{headers:{...cors,'Content-Type':'text/event-stream','X-Accel-Buffering':'no'}});
  }
  const result=await response(async()=>{
    const service=extensionService(database());
    if(path==='mint' || path==='revoke-all') {
      if(request.method!=='POST')throw new ApiError(405,'POST required');
      const session=await postgresAuth().api.getSession({headers:request.headers});
      if(!session?.user.emailVerified)throw new ApiError(401,'Verified account required');
      const body=await jsonBody(request,serverEnvironment().NEON_AUTH_URL!);
      return path==='mint'?service.mint(session.user.id,body):service.revokeAll(session.user.id);
    }
    if(path==='exchange' && request.method==='POST')return service.exchange(await extensionBody(request));
    const token=bearer(request);
    if(path==='revoke' && request.method==='POST')return service.revoke(token);
    const user=await service.authenticate(token);
    if(!user)throw new ApiError(401,'Extension session expired; reconnect');
    if(path==='user' && request.method==='GET')return {_id:user.id,name:user.name,email:user.email};
    if(path==='rewrite' && request.method==='POST') {
      const input=z.object({requestId:z.uuid(),text:z.string(),intent:z.enum(['improve','rewrite','fix','shorten','expand','tone','ask']),hint:z.string().optional()}).strict().parse(await extensionBody(request));
      return aiService(database()).rewrite(user.id,input);
    }
    if(path==='chat' && request.method==='POST') {
      const {fresh,requestId}=z.object({fresh:z.boolean().default(false),requestId:z.uuid()}).strict().parse(await extensionBody(request));
      const latest=fresh?null:(await database().query('SELECT id FROM sv_conversations WHERE user_id=$1 ORDER BY updated_at DESC,id LIMIT 1',[user.id])).rows[0];
      const conversation=latest??await aiService(database()).createConversation(user.id,{requestId,title:'Extension chat'});
      const messages=await aiService(database()).messages(user.id,conversation.id);
      return {conversationId:conversation.id,messages:messages.items.reverse().map(message=>({role:message.role,content:message.content}))};
    }
    throw new ApiError(404,'Not found');
  });
  for(const [key,value] of Object.entries(cors))result.headers.set(key,value);
  return result;
}
export const GET=handle;export const POST=handle;

import {serverEnvironment} from '../../../../../../../shared/server-environment';
import {z} from 'zod';
import {database} from '@/server/postgres/db';
import {jsonBody,response} from '@/server/postgres/http';
import {requireSession} from '@/server/postgres/session';
import {workspaceOperation,normalizeWorkspaceResult} from '@/server/postgres/workspace-operations';
export const runtime='nodejs';
export async function POST(request:Request){return response(async()=>{
  const session=await requireSession(request);
  const input=z.object({operation:z.string().max(100),args:z.record(z.string(),z.unknown())}).strict().parse(await jsonBody(request,serverEnvironment().NEON_AUTH_URL!));
  return normalizeWorkspaceResult(await workspaceOperation(database(),session.user.id,input.operation,input.args));
});}

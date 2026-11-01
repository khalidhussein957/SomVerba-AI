import {serverEnvironment} from '../../../../../../../../shared/server-environment';
import {requireSession} from '@/server/postgres/session';
import {database} from '@/server/postgres/db';
import {response,jsonBody} from '@/server/postgres/http';
import {editorOperations} from '@/server/postgres/editor-operations';
export const runtime='nodejs';
export async function POST(request:Request,context:{params:Promise<{operation:string}>}){return response(async()=>{const session=await requireSession(request);const args=await jsonBody(request,serverEnvironment().NEON_AUTH_URL!);return editorOperations(database())(session.user.id,(await context.params).operation,args);});}

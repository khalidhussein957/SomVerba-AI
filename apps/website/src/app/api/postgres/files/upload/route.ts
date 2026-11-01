import {serverEnvironment} from '../../../../../../../../shared/server-environment';
import {requireSession} from '@/server/postgres/session';
import {database,ApiError} from '@/server/postgres/db';
import {response} from '@/server/postgres/http';
import {editorFiles} from '@/server/postgres/editor-files';
export const runtime='nodejs';
export async function POST(request:Request) {return response(async()=>{
 if(request.headers.get('origin')!==new URL(serverEnvironment().NEON_AUTH_URL!).origin)throw new ApiError(403,'Invalid request origin');
 const session=await requireSession(request);return editorFiles(database()).upload(session.user.id,new URL(request.url).searchParams.get('token')??'',request);
});}

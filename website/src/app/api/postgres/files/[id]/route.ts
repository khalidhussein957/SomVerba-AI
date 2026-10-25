import {requireSession} from '@/server/postgres/session';
import {database} from '@/server/postgres/db';
import {response} from '@/server/postgres/http';
import {editorFiles} from '@/server/postgres/editor-files';
export const runtime='nodejs';
export async function GET(request:Request,context:{params:Promise<{id:string}>}) {
 try {const session=await requireSession(request);return await editorFiles(database()).download(session.user.id,(await context.params).id);}catch(error){return response(async()=>{throw error;});}
}

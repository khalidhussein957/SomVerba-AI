// Local workerd smoke entry only. Never referenced by production wrangler main.
import api from '../src/index';
import extractPdf from '../src/pdf';
import {convertDocxBuffer} from '../../../shared/docx-import';
import {serveRequest} from '../src/lifetime';
import {database} from '../../../website/src/server/postgres/db';
export default {
 async fetch(request:Request,env:Parameters<typeof api.fetch>[1],ctx:Parameters<typeof api.fetch>[2]){
  const path=new URL(request.url).pathname;
  if(path==='/__test/db')return serveRequest(request,env!,ctx!,async()=>Response.json((await database().query('SELECT 1 AS value')).rows[0]));
  if(request.method==='POST'&&path==='/__test/pdf')return Response.json(await extractPdf(new Uint8Array(await request.arrayBuffer())));
  if(request.method==='POST'&&path==='/__test/docx')return Response.json(await convertDocxBuffer(Buffer.from(await request.arrayBuffer())));
  return api.fetch(request,env,ctx);
 }
};

import {dropTestDatabase} from "./test-database";
import {afterAll,beforeAll,expect,test,vi} from 'vitest';
import {Pool} from 'pg';
import {getMigrations} from 'better-auth/db/migration';
import {createPostgresAuth} from './auth';
import {migrateSchema} from './schema';
import {editorOperations} from './editor-operations';
import {documentService} from './documents';
import {editorFiles} from './editor-files';
import {claimSources} from './editor-interactions';
import {convertDocxBuffer} from '../../../../../shared/docx-import';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const JSZip=createRequire(require.resolve('docx'))('jszip');
const url=new URL(process.env.POSTGRES_TEST_URL??'postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test');
if(!['localhost','127.0.0.1'].includes(url.hostname)||url.port!=='55432'||url.pathname!=='/somverba_test')throw new Error('Only disposable local PostgreSQL tests are allowed');
const admin=new Pool({connectionString:url.toString()}),name=`sv_editor_test_${crypto.randomUUID().replaceAll('-','')}`;url.pathname=`/${name}`;
const db=new Pool({connectionString:url.toString()});
const auth=createPostgresAuth(db,{url:'http://localhost:3200',secret:'test-secret-at-least-thirty-two-characters',sendOtp:async()=>{}});
const users=['owner','viewer','outsider','word-owner','word-viewer','word-outsider'];
beforeAll(async()=>{
  await admin.query(`CREATE DATABASE "${name}"`);await (await getMigrations(auth.options)).runMigrations();await migrateSchema(db);
  for(const id of users)await db.query('INSERT INTO sv_auth_user(id,name,email,"emailVerified","createdAt","updatedAt") VALUES($1,$1,$2,true,now(),now())',[id,`${id}@test.example`]);
});
afterAll(async()=>{vi.unstubAllEnvs();await db.end();await dropTestDatabase(admin,name);await admin.end();});
const run=(user:string,name:string,args:Record<string,unknown>)=>editorOperations(db)(user,name,args);
test('Word export uses the saved title and collaborative content and rejects stale or unauthorized exports',async()=>{
 const doc=await documentService(db).create('word-owner',{title:'Original Word title'});
 const content={type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Latest saved collaborative writing'}]}]};
 await run('word-owner','documents.updateContent',{id:doc.id,contentJson:JSON.stringify(content)});
 await documentService(db).rename('word-owner',doc.id,{title:'Latest Word title',expectedRevision:0});
 const saved=(await db.query('SELECT version,revision FROM sv_documents WHERE id=$1',[doc.id])).rows[0];
 const args={documentId:doc.id,expectedVersion:saved.version,expectedRevision:saved.revision};
 await expect(run('word-owner','exportDocx.run',{...args,expectedVersion:saved.version+1})).rejects.toMatchObject({status:409});
 await expect(run('word-owner','exportDocx.run',{...args,expectedRevision:saved.revision-1})).rejects.toMatchObject({status:409});
 await expect(run('word-outsider','exportDocx.run',args)).rejects.toMatchObject({status:404});
 await documentService(db).share('word-owner',doc.id,{email:'word-viewer@test.example',role:'viewer'});
 const result=await run('word-viewer','exportDocx.run',args) as {base64:string;fileName:string;warnings:string[]};
 expect(result.fileName).toBe('Latest Word title.docx');expect(result.warnings).toEqual([]);
 expect((await convertDocxBuffer(Buffer.from(result.base64,'base64'))).json).toContain('Latest saved collaborative writing');
});
test('Word export embeds only accessible image bytes and never fetches remote or unauthorized images',async()=>{
 const doc=await documentService(db).create('word-owner',{title:'Word images'}),privateDoc=await documentService(db).create('word-outsider',{title:'Private image'}),files=editorFiles(db);
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=','base64');
 async function image(actor:string,documentId:string){
  const uploadUrl=await files.begin(actor,'image',{documentId}),token=new URL(uploadUrl,'http://localhost').searchParams.get('token')!;
  const upload=await files.upload(actor,token,new Request('http://localhost',{method:'POST',headers:{'Content-Type':'image/png'},body:new Uint8Array(png)}));
  return (await files.image(actor,{documentId,storageId:upload.storageId})).url;
 }
 const own=await image('word-owner',doc.id),foreign=await image('word-outsider',privateDoc.id);
 await run('word-owner','documents.updateContent',{id:doc.id,contentJson:JSON.stringify({type:'doc',content:[{type:'image',attrs:{src:own,alt:'Accessible'}},{type:'image',attrs:{src:foreign,alt:'Unavailable'}},{type:'image',attrs:{src:'https://127.0.0.1/private',alt:'Remote'}}]})});
 const fetch=vi.spyOn(globalThis,'fetch').mockRejectedValue(new Error('Export must not fetch remote images'));
 try{
  const result=await run('word-owner','exportDocx.run',{documentId:doc.id}) as {base64:string;imageCount:number;warnings:string[]};
  const zip=await JSZip.loadAsync(Buffer.from(result.base64,'base64'));
  expect(Object.keys(zip.files).filter(path=>path.startsWith('word/media/')&&!path.endsWith('/'))).toHaveLength(1);
  expect(result.imageCount).toBe(2);expect(result.warnings.join(' ')).toContain('2 image');expect(fetch).not.toHaveBeenCalled();
  const xml=await zip.file('word/document.xml').async('string');expect(xml).not.toContain(foreign);expect(xml).not.toContain('127.0.0.1');
 }finally{fetch.mockRestore();}
});
test('main editor operations preserve rich content, history and reader isolation',async()=>{
 const doc=await documentService(db).create('owner',{title:'Rich editor'});
 const json={type:'doc',content:[{type:'paragraph',attrs:{textAlign:'center',lineHeight:'2'},content:[{type:'text',text:'Rich paragraph',marks:[{type:'textStyle',attrs:{fontSize:'18px',fontFamily:'Georgia'}}]}]},{type:'pageBreak'},{type:'paragraph'}]};
 await run('owner','documents.updateContent',{id:doc.id,contentJson:JSON.stringify(json)});
 const saved=await run('owner','documents.get',{id:doc.id}) as {contentJson:string;revision:number};expect(JSON.parse(saved.contentJson).content[0].content[0].marks[0].attrs.fontFamily).toBe('Georgia');
 expect(await run('outsider','documents.get',{id:doc.id})).toBeNull();
 await documentService(db).share('owner',doc.id,{email:'viewer@test.example',role:'viewer'});
 await expect(run('viewer','documents.updateContent',{id:doc.id,title:'Changed',expectedRevision:0})).rejects.toMatchObject({status:403});
 const version=await run('owner','versions.createSnapshot',{documentId:doc.id,expectedVersion:(await db.query('SELECT version FROM sv_documents WHERE id=$1',[doc.id])).rows[0].version,expectedRevision:0,label:'Rich copy'});
 const snapshot=await run('viewer','versions.get',{versionId:version}) as {contentJson:string};expect(snapshot.contentJson).toEqual(saved.contentJson);
 await expect(run('owner','documents.updateContent',{id:doc.id,contentJson:JSON.stringify(json)})).rejects.toMatchObject({status:409});
});
test('comments preserve anchor mapping, replies, assignments and stale revision safeguards',async()=>{
 const doc=await documentService(db).create('owner',{title:'Comments'});const thread=await run('owner','comments.createThread',{documentId:doc.id,threadId:'t_anchor',body:'First',quote:'Quote',requestId:crypto.randomUUID()});
 await run('owner','comments.addReply',{threadRowId:thread,body:'Reply',requestId:crypto.randomUUID()});
 const rows=await run('owner','comments.listForDocument',{documentId:doc.id}) as {threadId:string;messages:unknown[];revision:number}[];
 expect(rows[0].threadId).toBe('t_anchor');expect(rows[0].messages).toHaveLength(2);
 await run('owner','comments.resolveThread',{threadRowId:thread,expectedRevision:rows[0].revision});
 await expect(run('owner','comments.reopenThread',{threadRowId:thread,expectedRevision:rows[0].revision})).rejects.toMatchObject({status:409});
 await expect(run('outsider','comments.addReply',{threadRowId:thread,body:'No'})).rejects.toMatchObject({status:404});
});
test('claim and citation operations authorize scopes and preserve stable source identities',async()=>{
 const doc=await documentService(db).create('owner',{title:'Citations'});const requestId=crypto.randomUUID();const claim=await run('owner','claims.create',{documentId:doc.id,text:'A claim',requestId});expect(await run('owner','claims.create',{documentId:doc.id,text:'A claim',requestId})).toBe(claim);await expect(run('owner','claims.create',{documentId:doc.id,text:'Different claim',requestId})).rejects.toMatchObject({status:409});
 expect(await run('owner','claims.listForDocument',{documentId:doc.id})).toEqual([{_id:claim,text:'A claim',evidence:[]}]);
 await expect(run('outsider','claims.remove',{claimId:claim})).rejects.toMatchObject({status:404});
 const source={workspaceId:doc.workspace_id,title:'Evidence',authors:['Jane Smith'],origin:'crossref',externalId:'A',doi:'10.1234/abc',year:2024,content:'Actual evidence'};
 const first=await run('owner','researchSources.saveSearchResult',source);const second=await run('owner','researchSources.saveSearchResult',source);expect(first).toBe(second);
 const citations=await run('owner','citations.renderAll',{workspaceId:doc.workspace_id,style:'apa'}) as {bibliography:string}[];expect(citations).toHaveLength(1);expect(citations[0].bibliography).toContain('Evidence');
 await expect(run('outsider','citations.renderAll',{workspaceId:doc.workspace_id})).rejects.toMatchObject({status:404});
});
test('image uploads bind both actor and document and reject disguised content',async()=>{
 const doc=await documentService(db).create('owner',{title:'Images'});const files=editorFiles(db);const url=await files.begin('owner','image',{documentId:doc.id});const token=new URL(url,'http://localhost').searchParams.get('token')!;
 await expect(files.upload('outsider',token,new Request('http://localhost',{method:'POST',headers:{'Content-Type':'image/png'},body:'invalid'}))).rejects.toMatchObject({status:404});
 await expect(files.upload('owner',token,new Request('http://localhost',{method:'POST',headers:{'Content-Type':'image/png'},body:'invalid'}))).rejects.toMatchObject({status:400});
 const bytes=new Uint8Array([137,80,78,71,13,10,26,10]);const upload=await files.upload('owner',token,new Request('http://localhost',{method:'POST',headers:{'Content-Type':'image/png'},body:bytes}));
 const image=await files.image('owner',{documentId:doc.id,storageId:upload.storageId});expect(image.url).toContain(upload.storageId);
 expect((await files.download('owner',upload.storageId)).headers.get('Content-Type')).toBe('image/png');
 expect((await files.download('owner',upload.storageId)).headers.get('Content-Disposition')).toMatch(/^inline;/);
 await expect(files.download('outsider',upload.storageId)).rejects.toMatchObject({status:404});
});
test('document mentions only deliver saved content to current members and deduplicate retries',async()=>{
 const doc=await documentService(db).create('owner',{title:'Mentions'});await documentService(db).share('owner',doc.id,{email:'viewer@test.example',role:'viewer'});
 const content={type:'doc',content:[{type:'paragraph',content:[{type:'mention',attrs:{userId:'viewer',name:'Viewer',email:''}},{type:'mention',attrs:{userId:'outsider',name:'Outsider',email:''}}]}]};
 await run('owner','documents.updateContent',{id:doc.id,contentJson:JSON.stringify(content)});await run('owner','notifications.notifyMentions',{documentId:doc.id});await run('owner','notifications.notifyMentions',{documentId:doc.id});
 expect((await db.query('SELECT user_id FROM sv_document_mentions WHERE document_id=$1',[doc.id])).rows).toEqual([{user_id:'viewer'}]);await expect(run('viewer','notifications.notifyMentions',{documentId:doc.id})).rejects.toMatchObject({status:403});
});

test('failed research uploads cannot serve active HTML on the application origin',async()=>{
 const doc=await documentService(db).create('outsider',{title:'Unsafe upload'}),files=editorFiles(db);
 const uploadUrl=await files.begin('outsider','research',{workspaceId:doc.workspace_id});
 const token=new URL(uploadUrl,'http://localhost').searchParams.get('token')!;
 const uploaded=await files.upload('outsider',token,new Request('http://localhost',{method:'POST',headers:{'Content-Type':'text/html'},body:'<script>document.body.textContent="active"</script>'}));
 await expect(files.process('outsider',{storageId:uploaded.storageId,workspaceId:doc.workspace_id,name:'report.html'})).rejects.toMatchObject({status:400});
 const response=await files.download('outsider',uploaded.storageId);
 expect(response.headers.get('Content-Type')).toBe('application/octet-stream');
 expect(response.headers.get('Content-Disposition')).toBe('attachment; filename="report.html"');
 expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
 await expect(files.download('owner',uploaded.storageId)).rejects.toMatchObject({status:404});
});
test('citation import reports duplicate identifiers and missing titles without losing distinct works',async()=>{
 const doc=await documentService(db).create('viewer',{title:'Imported references'});const text='TY  - JOUR\nTI  - First edition\nDO  - 10.1234/first\nER  - \nTY  - JOUR\nTI  - First edition\nDO  - 10.1234/first\nER  - \nTY  - JOUR\nTI  - Second edition\nDO  - 10.1234/second\nER  - \nTY  - JOUR\nAU  - No title\nER  - ';
 expect(await run('viewer','citationImport.importRefs',{workspaceId:doc.workspace_id,text})).toMatchObject({inserted:2,duplicates:1,skipped:1,format:'ris'});
 expect(await run('viewer','researchSources.listForWorkspace',{workspaceId:doc.workspace_id})).toHaveLength(2);
});
import {Document,Packer,Paragraph} from 'docx';
test('Google Docs import operations persist the title and content for reopening by the importing user',async()=>{
 const bytes=await Packer.toArrayBuffer(new Document({sections:[{children:[new Paragraph('Imported Google Docs evidence')]}]}));
 const fetchMock=vi.fn(async(input:RequestInfo|URL)=>{
  expect(String(input)).toBe('https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/export?format=docx');
  return new Response(bytes,{headers:{'content-type':'application/vnd.openxmlformats-officedocument.wordprocessingml.document','content-disposition':"attachment; filename=\"Imported Research.docx\"; filename*=UTF-8''Imported%20Research.docx"}});
 });
 vi.stubGlobal('fetch',fetchMock);
 try{
  // Use the same conversion/create/content operations as the documents page.
  const imported=await run('outsider','importDocx.fromGoogleDocs',{url:'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit'}) as {title:string;json:string};
  const id=await run('outsider','documents.create',{title:imported.title}) as string;
  await run('outsider','documents.updateContent',{id,contentJson:imported.json});
  expect(fetchMock).toHaveBeenCalledTimes(1);
  // A new operation instance reads persisted content, not the conversion result.
  const reopened=await editorOperations(db)('outsider','documents.get',{id}) as {title:string;contentJson:string};
  expect(reopened.title).toBe('Imported Research');
  expect(JSON.parse(reopened.contentJson).content[0].content).toEqual([{type:'text',text:'Imported Google Docs evidence'}]);
  const stored=(await db.query('SELECT title,content,created_by FROM sv_documents WHERE id=$1',[id])).rows[0];
  expect(stored).toMatchObject({title:'Imported Research',created_by:'outsider',content:JSON.parse(reopened.contentJson)});
  expect(await run('owner','documents.get',{id})).toBeNull();
 }finally{vi.unstubAllGlobals();}
});
test('uploaded research files remain one citable source while all extracted chunks are retained',async()=>{
 const doc=await documentService(db).create('viewer',{title:'Research upload'});const files=editorFiles(db),text='Evidence segment '.repeat(1800)+'Unique concluding findings';const bytes=await Packer.toBuffer(new Document({sections:[{children:[new Paragraph(text)]}]}));
 const url=await files.begin('viewer','research',{workspaceId:doc.workspace_id});const token=new URL(url,'http://localhost').searchParams.get('token')!;const upload=await files.upload('viewer',token,new Request('http://localhost',{method:'POST',headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.wordprocessingml.document'},body:new Uint8Array(bytes)}));
 await files.process('viewer',{storageId:upload.storageId,workspaceId:doc.workspace_id,name:'Evidence report.docx'});
 const download=await files.download('viewer',upload.storageId);expect(download.headers.get('Content-Disposition')).toMatch(/^attachment;/);expect(download.headers.get('Content-Type')).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
 const sources=await run('viewer','researchSources.listForWorkspace',{workspaceId:doc.workspace_id}) as {_id:string}[];expect(sources).toHaveLength(1);
 const chunks=(await db.query('SELECT content FROM sv_source_chunks WHERE source_id=$1 ORDER BY position',[sources[0]._id])).rows;expect(chunks.length).toBeGreaterThan(2);expect(chunks.map(row=>row.content).join('').trim()).toBe(text.trim());expect((await claimSources(db,doc.workspace_id,'concluding findings'))[0].excerpt).toContain('Unique concluding findings');
 expect(await run('viewer','citations.renderAll',{workspaceId:doc.workspace_id,style:'apa'})).toHaveLength(1);
 await db.query("UPDATE sv_editor_uploads SET state='processing',processing_started_at=now(),processing_id='abandoned' WHERE id=$1",[upload.storageId]);
 await expect(run('viewer','files.retryProcessing',{fileId:upload.storageId})).rejects.toMatchObject({status:409});
 await db.query("UPDATE sv_editor_uploads SET processing_started_at=now()-interval '11 minutes' WHERE id=$1",[upload.storageId]);
 await run('viewer','files.retryProcessing',{fileId:upload.storageId});expect(await run('viewer','researchSources.listForWorkspace',{workspaceId:doc.workspace_id})).toHaveLength(1);
 await run('viewer','files.remove',{fileId:upload.storageId});expect(await run('viewer','researchSources.listForWorkspace',{workspaceId:doc.workspace_id})).toEqual([]);expect((await db.query('SELECT count(*)::int AS n FROM sv_source_chunks WHERE source_id=$1',[sources[0]._id])).rows[0].n).toBe(0);
});

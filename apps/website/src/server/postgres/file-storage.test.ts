// @vitest-environment node
import {beforeEach,expect,test,vi} from 'vitest';
import type {Pool} from 'pg';
import {withFileBucket,type FileBucket} from '../../../../../shared/file-bucket';
import {withServerEnvironment} from '../../../../../shared/server-environment';
vi.mock('./entitlements',()=>({assertFileStorageQuota:vi.fn(),adminAccess:vi.fn(async(_db:unknown,user:string)=>user==='admin')}));
vi.mock('./documents',()=>({documentAccess:vi.fn(async()=>({workspace_id:'workspace'}))}));
import {editorFiles,fileAccess} from './editor-files';
import {fileBucket,fileBytes} from './file-storage';
import {cleanupFiles,migrateFilesToR2} from './file-maintenance';
const png=Buffer.from([137,80,78,71,13,10,26,10]);
const objects=new Map<string,Uint8Array>();
const bucket:FileBucket={put:vi.fn(async(key,value)=>{objects.set(key,new Uint8Array(value));}),get:vi.fn(async key=>{const bytes=objects.get(key);return bytes?{arrayBuffer:async()=>new Uint8Array(bytes).buffer}:null;}),delete:vi.fn(async key=>{objects.delete(key);})};
beforeEach(()=>{objects.clear();vi.clearAllMocks();});
function pool(query:ReturnType<typeof vi.fn>){return {query,connect:async()=>({query,release:vi.fn()})} as unknown as Pool;}

test('unconfigured storage fails closed and request bindings do not leak',async()=>{
 await withServerEnvironment({},async()=>{expect(()=>fileBucket()).toThrow('not configured');await withFileBucket(bucket,async()=>expect(fileBucket()).toBe(bucket));expect(()=>fileBucket()).toThrow('not configured');});
});
test('workspace membership does not grant original-file access; application admin can access',async()=>{
 const query=vi.fn(async()=>({rows:[{role:'editor'}]})),db=pool(query),row={user_id:'owner',workspace_id:'workspace'};
 await expect(fileAccess(db,'editor',row)).rejects.toMatchObject({status:404});
 await expect(fileAccess(db,'editor',row,true)).rejects.toMatchObject({status:404});
 expect(query).not.toHaveBeenCalled();await expect(fileAccess(db,'owner',row)).resolves.toBeUndefined();
 await expect(fileAccess(db,'admin',row,true)).resolves.toBeUndefined();
});
test('downloads authorize before R2 access and never expose a bucket URL',async()=>{
 objects.set('private/image',png);
 const query=vi.fn(async()=>({rows:[{id:'image',user_id:'owner',object_key:'private/image',purpose:'image',content_type:'image/png',name:'image.png'}]})),files=editorFiles(pool(query));
 await withFileBucket(bucket,async()=>{
  await expect(files.download('other','image')).rejects.toMatchObject({status:404});expect(bucket.get).not.toHaveBeenCalled();
  for(const user of ['owner','admin']){const response=await files.download(user,'image');expect(Buffer.from(await response.arrayBuffer())).toEqual(png);expect(response.headers.get('cache-control')).toBe('private, no-store');expect(response.headers.get('location')).toBeNull();}
 });
});
test('uploads store only a key and byte size in SQL and lock one-use tokens',async()=>{
 const query=vi.fn(async(sql:string)=>({rows:sql.includes('SELECT * FROM sv_editor_uploads')?[{id:'file',purpose:'image',document_id:'doc'}]:sql.includes('SELECT id FROM sv_editor_uploads')||sql.startsWith('UPDATE sv_editor_uploads')?[{id:'file'}]:[],rowCount:1}));
 await withFileBucket(bucket,async()=>{await expect(editorFiles(pool(query)).upload('owner','token',new Request('https://app.test',{method:'POST',headers:{'content-type':'image/png'},body:new Uint8Array(png)}))).resolves.toEqual({storageId:'file'});});
 expect(bucket.put).toHaveBeenCalledOnce();
 const update=query.mock.calls.find(([sql])=>sql.startsWith('UPDATE sv_editor_uploads'))!;
 expect(update[0]).toContain('bytes=NULL');expect(update[0]).toContain('byte_size=$4');
 expect(query.mock.calls.some(([sql])=>sql.includes("state='pending' AND expires_at>now() FOR UPDATE"))).toBe(true);
});
test('failed migration readback preserves database bytes',async()=>{
 expect(await fileBytes({bytes:png})).toEqual(png);
 const query=vi.fn(async(sql:string)=>({rows:sql.startsWith('SELECT id FROM')?[{id:'legacy'}]:sql.startsWith('SELECT bytes')?[{bytes:png}]:[],rowCount:1}));
 await withFileBucket({...bucket,get:async()=>({arrayBuffer:async()=>new Uint8Array([1]).buffer})},async()=>{await expect(migrateFilesToR2(pool(query),10)).rejects.toThrow('original database bytes retained');});
 expect(query.mock.calls.some(([sql])=>sql.startsWith('UPDATE sv_editor_uploads'))).toBe(false);
 expect(query.mock.calls.some(([sql])=>sql==='ROLLBACK')).toBe(true);
});
test('cleanup only deletes queued unreferenced objects and retries failures',async()=>{
 const query=vi.fn(async(sql:string,args?:unknown[])=>({rows:sql.startsWith('SELECT object_key')?[{object_key:'live'},{object_key:'deleted'}]:sql.startsWith('SELECT 1')&&args?.[0]==='live'?[{exists:true}]:[],rowCount:sql.startsWith('SELECT 1')&&args?.[0]==='live'?1:0}));
 await withFileBucket(bucket,async()=>expect(await cleanupFiles(pool(query),10)).toBe(1));
 expect(bucket.delete).toHaveBeenCalledExactlyOnceWith('deleted');
 await withFileBucket({...bucket,delete:async()=>{throw Error('unavailable');}},async()=>{await expect(cleanupFiles(pool(query),10)).rejects.toThrow('unavailable');});
 expect(query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
});

test('imported embedded images are stored once in R2 and replaced with private API URLs',async()=>{
 const rows=new Map<string,{id:string;purpose:string;user_id:string;token_hash:string}>();
 const query=vi.fn(async(sql:string,args:unknown[]=[])=>{
  if(sql.startsWith('INSERT INTO sv_editor_uploads')){const [id,user,hash]=args as string[];rows.set(id,{id,purpose:'image',user_id:user,token_hash:hash});}
  const result=sql.includes('SELECT * FROM sv_editor_uploads')?[...rows.values()].filter(row=>row.token_hash===args[0]):sql.includes('SELECT id FROM sv_editor_uploads')?[{id:args[0]}]:[];
  return {rows:result,rowCount:1};
 });
 const src=`data:image/png;base64,${png.toString('base64')}`;
 await withFileBucket(bucket,async()=>{
  const result=JSON.parse(await editorFiles(pool(query)).importImages('owner',JSON.stringify({type:'doc',content:[{type:'image',attrs:{src}},{type:'image',attrs:{src}}]})));
  expect(result.content[0].attrs.src).toMatch(/^\/api\/postgres\/files\//);
  expect(result.content[1].attrs.src).toBe(result.content[0].attrs.src);expect(bucket.put).toHaveBeenCalledOnce();
 });
 await expect(editorFiles(pool(query)).importImages('owner',JSON.stringify({type:'image',attrs:{src:'data:image/svg+xml;base64,AAAA'}}))).rejects.toMatchObject({status:400});
});

test('successful migration verifies bytes before clearing the database copy',async()=>{
 const query=vi.fn(async(sql:string)=>({rows:sql.startsWith('SELECT id FROM')?[{id:'legacy'}]:sql.startsWith('SELECT bytes')?[{bytes:png}]:[],rowCount:1}));
 await withFileBucket(bucket,async()=>expect(await migrateFilesToR2(pool(query),10)).toBe(1));
 const statements=query.mock.calls.map(([sql])=>sql);
 expect(statements).toContain('UPDATE sv_editor_uploads SET object_key=$2,byte_size=$3,bytes=NULL WHERE id=$1');
 expect(statements.at(-1)).toBe('COMMIT');
});

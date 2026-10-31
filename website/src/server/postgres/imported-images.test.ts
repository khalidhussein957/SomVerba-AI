// @vitest-environment node
import {expect,test,vi} from 'vitest';
import type {PoolClient} from 'pg';
import {bindImportedImages} from './imported-images';
const id='11223344-1122-4433-8844-112233445566';
const content={type:'doc',content:[{type:'image',attrs:{src:`/api/postgres/files/${id}`}}]};
const future=new Date(Date.now()+86400000);

test('collaborative saves bind staged images and clear their expiration atomically',async()=>{
 const query=vi.fn(async(sql:string)=>({rows:sql.startsWith('SELECT')?[{id,user_id:'owner',document_id:'doc',import_expires_at:future}]:[]}));
 await bindImportedImages({query} as unknown as PoolClient,'owner','doc',content);
 expect(query.mock.calls[1][0]).toContain('import_expires_at=NULL');
 expect(query.mock.calls[1][0]).toContain('coalesce(d.workspace_id,p.workspace_id)');
});

test.each([
 {row:{id,user_id:'other',import_expires_at:future},status:403},
 {row:{id,user_id:'owner',document_id:'other-doc',import_expires_at:future},status:403},
 {row:{id,user_id:'owner',import_expires_at:new Date(0)},status:409},
 {row:null,status:409},
])('rejects expired, missing or incorrectly owned staged images: $status',async({row,status})=>{
 const query=vi.fn(async()=>({rows:row?[row]:[]}));
 await expect(bindImportedImages({query} as unknown as PoolClient,'owner','doc',content)).rejects.toMatchObject({status});
 expect(query).toHaveBeenCalledOnce();
});

test('existing images do not block ordinary saves or get rebound to another author',async()=>{
 const query=vi.fn();await bindImportedImages({query} as unknown as PoolClient,'editor','doc',content,content);
 expect(query).not.toHaveBeenCalled();
});

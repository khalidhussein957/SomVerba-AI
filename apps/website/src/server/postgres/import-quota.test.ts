// @vitest-environment node
import {expect,test,vi} from 'vitest';
import type {PoolClient} from 'pg';
import {SEED_PLANS} from '../../../../../shared/plans';
import {assertFileStorageQuota} from './entitlements';
const mb=1024*1024;
function client(images:number=0,parent=true){
 const plan={...SEED_PLANS[0],maxFileStorageMb:25};
 const query=vi.fn(async(sql:string)=>{
  if(sql.startsWith('SELECT id FROM sv_auth_user'))return {rows:[{id:'user'}],rowCount:1};
  if(sql.startsWith('SELECT * FROM sv_billing_accounts'))return {rows:[{id:'user:user',plan_key:plan.key,status:null,subscription_id:null}]};
  if(sql.startsWith('SELECT config'))return {rows:[{config:plan}]};
  if(sql.includes(') reservations'))return {rows:[{bytes:24*mb}]};
  if(sql.includes('AS images\n    FROM sv_editor_uploads f'))return {rows:parent?[{size:4*mb,images}]:[]};
  return {rows:[],rowCount:1};
 });return {query} as unknown as PoolClient;
}
test('temporary original and replacement images share quota instead of counting twice',async()=>{
 await expect(assertFileStorageQuota(client(),'user',3*mb)).rejects.toMatchObject({status:409});
 await expect(assertFileStorageQuota(client(),'user',3*mb,'import')).resolves.toBeUndefined();
});
test('reservation credit cannot be reused after image bytes consume it',async()=>{
 await expect(assertFileStorageQuota(client(4*mb),'user',3*mb,'import')).rejects.toMatchObject({status:409});
 await expect(assertFileStorageQuota(client(0,false),'user',3*mb,'missing')).rejects.toMatchObject({status:409});
});

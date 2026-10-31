import {createHash} from 'node:crypto';
import type {Pool} from 'pg';
import {transaction} from './db';
import {fileBucket} from './file-storage';

/** Only explicitly deleted or unsuccessfully stored objects enter this queue. */
export async function cleanupFiles(db:Pool,limit:number){
 return transaction(db,async tx=>{
  // Only explicitly staged imports expire; upload-token expiry never deletes saved files.
  await tx.query(`WITH expired AS (SELECT id FROM sv_editor_uploads WHERE import_expires_at<now()
   ORDER BY import_expires_at,id LIMIT $1 FOR UPDATE SKIP LOCKED)
   DELETE FROM sv_editor_uploads WHERE id IN (SELECT id FROM expired)`,[limit]);
  const rows=(await tx.query("SELECT object_key FROM sv_file_deletions WHERE created_at<now()-interval '1 hour' ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED",[limit])).rows;
  let deleted=0;
  for(const row of rows){
   if(!(await tx.query('SELECT 1 FROM sv_editor_uploads WHERE object_key=$1',[row.object_key])).rowCount){await fileBucket().delete(row.object_key);deleted++;}
   await tx.query('DELETE FROM sv_file_deletions WHERE object_key=$1',[row.object_key]);
  }
  return deleted;
 });
}

/** Explicit bounded backfill. SQL keeps the original bytes until R2 readback verifies. */
export async function migrateFilesToR2(db:Pool,limit:number){
 const candidates=(await db.query('SELECT id FROM sv_editor_uploads WHERE bytes IS NOT NULL AND object_key IS NULL ORDER BY id LIMIT $1',[limit])).rows;
 let migrated=0;
 for(const candidate of candidates){
  const key=`files/${candidate.id}/${crypto.randomUUID()}`;
  await db.query('INSERT INTO sv_file_deletions(object_key) VALUES($1)',[key]);
  migrated+=await transaction(db,async tx=>{
   const row=(await tx.query('SELECT bytes FROM sv_editor_uploads WHERE id=$1 AND bytes IS NOT NULL AND object_key IS NULL FOR UPDATE',[candidate.id])).rows[0];
   if(!row)return 0;
   if(!(await tx.query('SELECT object_key FROM sv_file_deletions WHERE object_key=$1 FOR UPDATE',[key])).rowCount)throw Error('Migration staging expired; retry');
   const bucket=fileBucket();await bucket.put(key,new Uint8Array(row.bytes));
   const copy=await bucket.get(key);
   const hash=(value:Uint8Array)=>createHash('sha256').update(value).digest('hex');
   if(!copy||hash(new Uint8Array(await copy.arrayBuffer()))!==hash(row.bytes))throw Error('R2 migration verification failed; original database bytes retained');
   await tx.query('UPDATE sv_editor_uploads SET object_key=$2,byte_size=$3,bytes=NULL WHERE id=$1',[candidate.id,key,row.bytes.length]);
   await tx.query('DELETE FROM sv_file_deletions WHERE object_key=$1',[key]);return 1;
  });
 }
 return migrated;
}

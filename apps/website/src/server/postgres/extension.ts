import {serverEnvironment} from '../../../../../shared/server-environment';
import {createHash,randomBytes} from 'node:crypto';
import type {Pool} from 'pg';
import {z} from 'zod';
import {ApiError,transaction} from './db';
const secret=z.string().regex(/^[a-f0-9]{64}$/);
const extensionId=z.string().regex(/^[a-p]{32}$/).nullable().default(null);
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
export function allowedExtensionIds(){return (serverEnvironment().NEXT_PUBLIC_EXTENSION_IDS??'').split(',').map(s=>s.trim()).filter(Boolean);}
export function extensionService(db:Pool) {
  return {
    async mint(userId:string,raw:unknown) {
      const input=z.object({extensionId}).strict().parse(raw);
      if(input.extensionId && !allowedExtensionIds().includes(input.extensionId))throw new ApiError(403,'Unknown extension');
      return transaction(db,async tx=>{
        // Serialize account-level mint limits, even when requests arrive together.
        if(!(await tx.query('SELECT id FROM sv_auth_user WHERE id=$1 AND "emailVerified"=true FOR UPDATE',[userId])).rowCount)throw new ApiError(401,'Verified account required');
        const limit=await tx.query(`INSERT INTO sv_extension_limits(user_id) VALUES($1) ON CONFLICT(user_id) DO UPDATE SET
          count=CASE WHEN sv_extension_limits.window_start<now()-interval '1 hour' THEN 1 ELSE sv_extension_limits.count+1 END,
          window_start=CASE WHEN sv_extension_limits.window_start<now()-interval '1 hour' THEN now() ELSE sv_extension_limits.window_start END
          WHERE sv_extension_limits.count<10 OR sv_extension_limits.window_start<now()-interval '1 hour' RETURNING count`,[userId]);
        if(!limit.rowCount)throw new ApiError(429,'Too many extension connection attempts; try again later');
        const code=randomBytes(32).toString('hex');
        const row=(await tx.query('INSERT INTO sv_extension_codes(code_hash,user_id,extension_id) VALUES($1,$2,$3) RETURNING expires_at',[digest(code),userId,input.extensionId])).rows[0];
        return {code,expiresAt:new Date(row.expires_at).getTime()};
      });
    },
    async exchange(raw:unknown) {
      const input=z.object({code:secret,extensionId}).strict().parse(raw);
      return transaction(db,async tx=>{
        const pending=(await tx.query('SELECT user_id FROM sv_extension_codes WHERE code_hash=$1',[digest(input.code)])).rows[0];
        if(!pending)throw new ApiError(401,'Connection code expired or already used');
        // Match mint/revoke-all/account deletion lock order: user before code.
        // Otherwise exchange can hold the code while revocation holds the user,
        // deadlocking on the new token's foreign-key check.
        const verified=(await tx.query('SELECT id FROM sv_auth_user WHERE id=$1 AND "emailVerified"=true FOR UPDATE',[pending.user_id])).rows[0];
        if(!verified)throw new ApiError(401,'Verified account required');
        const code=(await tx.query(`DELETE FROM sv_extension_codes WHERE code_hash=$1 AND expires_at>now()
          AND (extension_id IS NULL OR extension_id=$2) RETURNING user_id,extension_id`,[digest(input.code),input.extensionId])).rows[0];
        if(!code)throw new ApiError(401,'Connection code expired or already used');
        const token=randomBytes(32).toString('hex');
        const row=(await tx.query('INSERT INTO sv_extension_tokens(token_hash,user_id,extension_id) VALUES($1,$2,$3) RETURNING expires_at',[digest(token),code.user_id,input.extensionId])).rows[0];
        return {token,expiresAt:new Date(row.expires_at).getTime()};
      });
    },
    async authenticate(token:string) {
      if(!secret.safeParse(token).success)return null;
      return (await db.query<{id:string;name:string;email:string}>(`SELECT u.id,u.name,u.email FROM sv_extension_tokens t JOIN sv_auth_user u ON u.id=t.user_id
        WHERE t.token_hash=$1 AND t.expires_at>now() AND u."emailVerified"=true`,[digest(token)])).rows[0]??null;
    },
    async revoke(token:string) {
      if(secret.safeParse(token).success)await db.query('DELETE FROM sv_extension_tokens WHERE token_hash=$1',[digest(token)]);
      return {revoked:true};
    },
    async revokeAll(userId:string) {
      return transaction(db,async tx=>{
        await tx.query('SELECT id FROM sv_auth_user WHERE id=$1 FOR UPDATE',[userId]);
        await tx.query('DELETE FROM sv_extension_codes WHERE user_id=$1',[userId]);
        const result=await tx.query('DELETE FROM sv_extension_tokens WHERE user_id=$1',[userId]);
        return {revoked:result.rowCount??0};
      });
    },
  };
}

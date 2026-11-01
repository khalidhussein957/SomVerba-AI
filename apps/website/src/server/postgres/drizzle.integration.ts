import {dropTestDatabase} from "./test-database";
import {afterAll,beforeAll,expect,test} from 'vitest';
import {Pool} from 'pg';
import {getMigrations} from 'better-auth/db/migration';
import {generateDrizzleJson,generateMigration} from 'drizzle-kit/api';
import {eq} from 'drizzle-orm';
import {createPostgresAuth} from './auth';
import {migrateSchema} from './schema';
import {transaction} from './db';
import {createDrizzleDatabase,schema} from '../../../../../packages/database/src/index';

const target=new URL(process.env.POSTGRES_TEST_URL??'postgresql://postgres:local-test-only@127.0.0.1:55432/somverba_test');
if(!['localhost','127.0.0.1'].includes(target.hostname)||target.port!=='55432'||target.pathname!=='/somverba_test')throw Error('Only disposable local PostgreSQL tests are allowed');
const admin=new Pool({connectionString:target.toString()});
const names=['migrations','declarations'].map(label=>`sv_drizzle_${label}_${crypto.randomUUID().replaceAll('-','')}`);
const pools=names.map(name=>{const url=new URL(target);url.pathname=`/${name}`;return new Pool({connectionString:url.toString()});});
const [migrated,declared]=pools;
beforeAll(async()=>{
 for(const name of names)await admin.query(`CREATE DATABASE "${name}"`);
 const auth=createPostgresAuth(migrated,{url:'http://localhost:3200',secret:'local-schema-parity-secret-at-least-32-characters',sendOtp:async()=>{}});
 await(await getMigrations(auth.options)).runMigrations();await migrateSchema(migrated);
 const statements=await generateMigration(generateDrizzleJson({}),generateDrizzleJson(schema));
 for(const statement of statements)await declared.query(statement);
});
afterAll(async()=>{for(const pool of pools)await pool.end();for(const name of names)await dropTestDatabase(admin,name);await admin.end();});

async function catalog(db:Pool){
 // PostgreSQL canonicalizes definitions itself, so compare semantics rather than generator formatting.
 const columns=(await db.query(`SELECT c.relname AS table_name,a.attname AS column_name,
  format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull AS not_null,
  pg_get_expr(d.adbin,d.adrelid) AS default_value,a.attidentity AS identity
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
  LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
  WHERE n.nspname='public' AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped
  ORDER BY c.relname,a.attname`)).rows;
 const constraints=(await db.query(`SELECT c.relname AS table_name,k.conname AS name,k.contype AS type,
  pg_get_constraintdef(k.oid) AS definition FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
  JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' ORDER BY c.relname,k.conname`)).rows;
 const indexes=(await db.query(`SELECT tablename,indexname,indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY tablename,indexname`)).rows;
 const views=(await db.query(`SELECT viewname,definition FROM pg_views WHERE schemaname='public' ORDER BY viewname`)).rows;
 return {columns,constraints,indexes,views};
}

test('Drizzle represents every migrated table, column, constraint, index and authorization view',async()=>{
 expect(await catalog(declared)).toEqual(await catalog(migrated));
});

test('typed queries share existing transaction rollback and migration ledger remains idempotent',async()=>{
 const before=(await migrated.query('SELECT name,sha256 FROM sv_schema_migrations ORDER BY name')).rows;
 const orm=createDrizzleDatabase(migrated);
 const id=crypto.randomUUID();
 await expect(transaction(migrated,async tx=>{
  const typed=createDrizzleDatabase(tx);
  await typed.insert(schema.svAuthUser).values({id,name:'Transaction test',email:`${id}@test.example`,emailVerified:true,createdAt:new Date(),updatedAt:new Date()});
  expect((await tx.query('SELECT id FROM sv_auth_user WHERE id=$1',[id])).rows).toEqual([{id}]);
  throw Error('rollback test');
 })).rejects.toThrow('rollback test');
 expect(await orm.select({id:schema.svAuthUser.id}).from(schema.svAuthUser).where(eq(schema.svAuthUser.id,id))).toEqual([]);
 await migrateSchema(migrated);
 expect((await migrated.query('SELECT name,sha256 FROM sv_schema_migrations ORDER BY name')).rows).toEqual(before);
});

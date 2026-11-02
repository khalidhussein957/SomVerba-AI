import {database} from '../src/server/postgres/db';
import {migrateFilesToR2} from '../src/server/postgres/file-maintenance';
const db=database();
try {
 const target=new URL(process.env.NEON_DATABASE_URL!);
 console.log(`File migration target: ${target.hostname}${target.pathname}`);
 const count=(await db.query('SELECT count(*)::int AS n FROM sv_editor_uploads WHERE bytes IS NOT NULL AND object_key IS NULL')).rows[0].n;
 console.log(`${count} database files remain.`);
 if(!process.argv.includes('--apply'))console.log('No changes made. Configure private R2, then pass --apply. Each run migrates at most 100 files.');
 else console.log(`Verified and migrated ${await migrateFilesToR2(db,100)} files.`);
} finally {await db.end();}

import {Pool} from 'pg';
import {getMigrations} from 'better-auth/db/migration';
import {createPostgresAuth} from '../src/server/postgres/auth';
import {migrateSchema} from '../src/server/postgres/schema';
import {seedPlans} from '../src/server/postgres/entitlements';

async function seed(){
const target=new URL(process.env.NEON_DATABASE_URL??'');
if(process.env.SOMVERBA_DEMO!=='1'||target.protocol!=='postgresql:'||target.hostname!=='127.0.0.1'||target.pathname!=='/somverba_demo'||target.search||target.hash||!target.port)throw Error('Refusing to seed anything except an explicitly enabled isolated local demo.');
if(process.env.NEON_AUTH_URL!=='http://localhost:3310'||!process.env.SOMVERBA_DEMO_PASSWORD)throw Error('Missing local demo configuration.');
const db=new Pool({connectionString:target.toString()});
let otp='';
try{
 const auth=createPostgresAuth(db,{url:'http://localhost:3310',secret:process.env.NEON_AUTH_SECRET??'',sendOtp:async value=>{otp=value.otp;}});
 await (await getMigrations(auth.options)).runMigrations();await migrateSchema(db);await seedPlans(db);
 const headers={origin:'http://localhost:3310','content-type':'application/json'};
 const signup=await auth.handler(new Request('http://localhost:3310/api/postgres/auth/sign-up/email',{method:'POST',headers,body:JSON.stringify({name:'Demo Student',email:'demo@example.test',password:process.env.SOMVERBA_DEMO_PASSWORD})}));
 if(!signup.ok)throw Error('Demo signup failed.');
 const verify=await auth.handler(new Request('http://localhost:3310/api/postgres/auth/email-otp/verify-email',{method:'POST',headers,body:JSON.stringify({email:'demo@example.test',otp})}));
 if(!verify.ok)throw Error('Demo verification failed.');
}finally{await db.end();}
}
seed().catch(()=>{console.error('Local demo seeding failed. No credentials were logged.');process.exitCode=1;});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateState,localDockerEndpoint,isolatedEnvironment,run,validateContainer,resume} from './local-dev.mjs';
const state={id:'a'.repeat(64),owner:'b'.repeat(64),name:'somverba-demo-11111111-1111-1111-1111-111111111111',databaseUrl:'postgresql://postgres:secret@127.0.0.1:54321/somverba_demo',authSecret:'local-secret',password:'demo-password'};
const stopped={Id:state.id,Name:`/${state.name}`,Config:{Labels:{'ai.somverba.local-demo':state.owner}},State:{Running:false},HostConfig:{PortBindings:{'5432/tcp':[{HostIp:'127.0.0.1',HostPort:''}]}},NetworkSettings:{Ports:{}}};
test('stopped demo resumes with its newly assigned local port and preserves credentials',async()=>{
 const current={...state};const calls=[];let saved;
 const running={...stopped,State:{Running:true},NetworkSettings:{Ports:{'5432/tcp':[{HostIp:'127.0.0.1',HostPort:'54322'}]}}};
 await resume(current,args=>{calls.push(args[0]);return args[0]==='inspect'?JSON.stringify([calls.length===1?stopped:running]):args[0]==='port'?'127.0.0.1:54322':'';},value=>{saved=value;},async id=>assert.equal(id,state.id));
 assert.deepEqual(calls,['inspect','start','port','inspect']);
 assert.deepEqual(saved,{...state,databaseUrl:state.databaseUrl.replace('54321','54322')});assert.deepEqual(current,saved);
});
test('recovery refuses foreign ownership and unsafe port mappings before starting',async()=>{
 for(const container of [{...stopped,Id:'c'.repeat(64)},{...stopped,Config:{Labels:{}}},{...stopped,HostConfig:{PortBindings:{'5432/tcp':[{HostIp:'0.0.0.0',HostPort:''}]}}}]){
  const calls=[];
  await assert.rejects(resume({...state},args=>{calls.push(args[0]);return JSON.stringify([container]);},()=>assert.fail('must not save'),async()=>assert.fail('must not wait')));
  assert.deepEqual(calls,['inspect']);
 }
 assert.equal(validateContainer(state,stopped),stopped);
 assert.throws(()=>validateContainer(state,{...stopped,State:{Running:true}}),/port/);
});
test('running demo waits for PostgreSQL without restarting or rewriting state',async()=>{
 const running={...stopped,State:{Running:true},NetworkSettings:{Ports:{'5432/tcp':[{HostIp:'127.0.0.1',HostPort:'54321'}]}}};
 const calls=[];let ready=false;
 await resume({...state},args=>{calls.push(args[0]);return JSON.stringify([running]);},()=>assert.fail('must not save'),async()=>{ready=true;});
 assert.deepEqual(calls,['inspect']);assert.equal(ready,true);
});
test('command failures distinguish a missing executable from a failed process without exposing seed output',()=>{
 assert.throws(()=>run('somverba-missing-executable-123',[]),/ENOENT/);
 assert.throws(()=>run(process.execPath,['-e','console.error("private seed output"); process.exit(7)']),error=>error.message.includes('exit 7')&&!error.message.includes('private seed output'));
});
test('cleanup rejects other containers and database targets',()=>{
 assert.equal(validateState(state),state);
 for(const databaseUrl of ['postgresql://postgres:secret@neon.example:5432/somverba_demo','postgresql://postgres:secret@127.0.0.1:5432/production',state.databaseUrl+'?host=remote',state.databaseUrl+'#override'])assert.throws(()=>validateState({...state,databaseUrl}));
 for(const id of ['other-container','--all','',undefined])assert.throws(()=>validateState({...state,id}));
 assert.equal(localDockerEndpoint('unix:///var/run/docker.sock'),true);
 assert.equal(localDockerEndpoint('npipe:////./pipe/docker_engine'),true);
 for(const host of ['tcp://127.0.0.1:2375','ssh://production','tcp://remote:2376'])assert.equal(localDockerEndpoint(host),false);
});
test('demo suppresses inherited and dotenv provider credentials without changing OS paths',()=>{
 const env=isolatedEnvironment({PATH:'safe',NEON_DATABASE_URL:'remote',OPENAI_API_KEY:'secret',NODE_OPTIONS:'--require evil'},['OPENAI_API_KEY=another\nNEON_DATABASE_URL=remote\nexport AUTH_RESEND_KEY=secret'],state);
 assert.equal(env.PATH,'safe');assert.equal(env.NEON_DATABASE_URL,state.databaseUrl);
 assert.equal(env.OPENAI_API_KEY,'');assert.equal(env.AUTH_RESEND_KEY,'');assert.equal(env.NODE_OPTIONS,undefined);
 assert.equal(env.NEON_AUTH_URL,'http://localhost:3310');
});

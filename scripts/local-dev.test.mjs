import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateState,localDockerEndpoint,isolatedEnvironment} from './local-dev.mjs';
const state={id:'a'.repeat(64),owner:'b'.repeat(64),name:'somverba-demo-11111111-1111-1111-1111-111111111111',databaseUrl:'postgresql://postgres:secret@127.0.0.1:54321/somverba_demo',authSecret:'local-secret',password:'demo-password'};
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

import {spawnSync,spawn} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,unlinkSync,existsSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const statePath=resolve(root,'.env.demo.json'); // Already ignored by .env*; never replaces .env.local.
const label='ai.somverba.local-demo';
export function validateState(state){
  if(!state || !/^[a-f0-9]{64}$/.test(state.id) || !/^somverba-demo-[a-f0-9-]{36}$/.test(state.name) || !/^[a-f0-9]{64}$/.test(state.owner))throw Error('Invalid demo ownership record; refusing cleanup.');
  const url=new URL(state.databaseUrl);
  if(url.protocol!=='postgresql:' || url.hostname!=='127.0.0.1' || url.pathname!=='/somverba_demo' || url.username!=='postgres' || !url.password || !url.port || url.search || url.hash)throw Error('Demo database must be the dedicated local target.');
  return state;
}
export function localDockerEndpoint(host){
  return /^unix:\/\/\//.test(host) || /^npipe:\/\/\/\/\.\/pipe\/[\w.-]+$/.test(host);
}
export function run(command,args,options={}){
  const result=spawnSync(command,args,{cwd:root,encoding:'utf8',windowsHide:true,...options});
  if(result.error || result.status!==0){
    const reason=result.error?.code??`exit ${result.status ?? result.signal}`;
    const details=command==='docker'?result.stderr?.trim():'';
    throw Error(`${command} failed (${reason}).${details?`\n${details}`:''}${command==='docker'?'\nStart Docker Desktop and wait for its engine, then check: docker --context default info':''}`);
  }
  return result.stdout?.trim()??'';
}
function docker(args,options){return run('docker',['--context','default',...args],options);}
function checkDocker(){
  const context=JSON.parse(run('docker',['context','inspect','default']));
  if(!localDockerEndpoint(context[0]?.Endpoints?.docker?.Host??''))throw Error('Demo requires the default Docker context to use a local Unix socket or Windows named pipe.');
  docker(['info','--format','{{.ServerVersion}}']);
}
export function validateContainer(state,container){
  validateState(state);
  if(container.Id!==state.id || container.Name!==`/${state.name}` || container.Config.Labels?.[label]!==state.owner)throw Error('Container ownership mismatch; refusing to modify it.');
  const running=container.State?.Running===true;
  const binding=running?container.NetworkSettings.Ports?.['5432/tcp']:container.HostConfig.PortBindings?.['5432/tcp'];
  if(binding?.length!==1 || binding[0].HostIp!=='127.0.0.1' || (binding[0].HostPort!==new URL(state.databaseUrl).port && (running || binding[0].HostPort!=='')))throw Error('Container port does not match the local demo database.');
  return container;
}
function owned(state){return validateContainer(state,JSON.parse(docker(['inspect',state.id]))[0]);}
async function waitForDatabase(id){
  for(let attempt=0;attempt<60;attempt++){
    const ready=spawnSync('docker',['--context','default','exec',id,'pg_isready','-U','postgres','-d','somverba_demo'],{windowsHide:true,stdio:'ignore'});
    if(ready.status===0)return;
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  throw Error('Local PostgreSQL did not become ready.');
}
export async function resume(state,command=docker,save=value=>writeFileSync(statePath,JSON.stringify(value,null,2)+'\n',{mode:0o600}),wait=waitForDatabase){
  const container=validateContainer(state,JSON.parse(command(['inspect',state.id]))[0]);
  if(!container.State.Running){
    command(['start',state.id]);
    const port=command(['port',state.id,'5432/tcp']).match(/^127\.0\.0\.1:(\d+)$/)?.[1];
    if(!port)throw Error('Docker did not provide an isolated loopback port.');
    const url=new URL(state.databaseUrl);url.port=port;
    const updated={...state,databaseUrl:url.href};
    validateContainer(updated,JSON.parse(command(['inspect',state.id]))[0]);
    save(updated);Object.assign(state,updated);
  }
  await wait(state.id);
}
export function isolatedEnvironment(parent,envFiles,state){
  const env={};
  // Do not inherit production provider keys, database URLs or Node preload flags.
  for(const [key,value] of Object.entries(parent))if(/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|HOME|USERPROFILE|APPDATA|LOCALAPPDATA)$/i.test(key))env[key]=value;
  // Next loads .env files itself. Empty explicit values suppress those defaults.
  for(const source of envFiles)for(const match of source.matchAll(/^\s*(?:export\s+)?([A-Za-z_][\w]*)\s*=/gm))if(!(match[1] in env))env[match[1]]='';
  return {...env,NODE_ENV:'development',NEON_DATABASE_URL:state.databaseUrl,NEON_AUTH_URL:'http://localhost:3310',NEON_AUTH_SECRET:state.authSecret,SOMVERBA_DEMO:'1',SOMVERBA_DEMO_PASSWORD:state.password};
}
function environment(state){
  const contents=[];
  for(const directory of [root,resolve(root,'apps/website')])for(const name of ['.env','.env.local','.env.development','.env.development.local']){
    const path=resolve(directory,name);if(existsSync(path))contents.push(readFileSync(path,'utf8'));
  }
  return isolatedEnvironment(process.env,contents,state);
}
function stop(state){
  checkDocker();owned(state);
  docker(['rm','--force','--volumes',state.id]);
  unlinkSync(statePath);
  console.log('Removed only the owned demo database. Existing environment files were untouched.');
}
async function bootstrap(){
  if(existsSync(statePath))throw Error('A demo ownership record already exists. Use dev:demo or demo:stop first.');
  checkDocker();
  const name=`somverba-demo-${randomUUID()}`,owner=randomBytes(32).toString('hex'),password=randomBytes(24).toString('hex');
  let id,recordWritten=false;
  try{
    id=docker(['run','--detach','--name',name,'--label',`${label}=${owner}`,'--publish','127.0.0.1::5432','--env','POSTGRES_PASSWORD','--env','POSTGRES_DB=somverba_demo','postgres:16-alpine'],{env:{...process.env,POSTGRES_PASSWORD:password}});
    const port=docker(['port',id,'5432/tcp']).match(/^127\.0\.0\.1:(\d+)$/)?.[1];
    if(!port)throw Error('Docker did not provide an isolated loopback port.');
    const state={id,name,owner,databaseUrl:`postgresql://postgres:${password}@127.0.0.1:${port}/somverba_demo`,authSecret:randomBytes(32).toString('hex'),password:randomBytes(24).toString('hex')};
    validateState(state);owned(state);
    writeFileSync(statePath,JSON.stringify(state,null,2)+'\n',{flag:'wx',mode:0o600});recordWritten=true;
    await waitForDatabase(id);
    run(process.execPath,[resolve(root,'node_modules/tsx/dist/cli.mjs'),'apps/website/scripts/seed-local-demo.ts'],{env:environment(state)});
    console.log('Local demo prepared. Login: demo@example.test. Password is stored in the ignored .env.demo.json file; it is never printed. Run pnpm dev:demo.');
    return state;
  }catch(error){
    // Only an ID returned by this invocation can be cleaned after setup failure.
    if(id && /^[a-f0-9]{64}$/.test(id))docker(['rm','--force','--volumes',id]);
    if(recordWritten)unlinkSync(statePath);
    throw error;
  }
}
async function main(){
  const mode=process.argv[2];
  if(!['bootstrap','demo','stop'].includes(mode))throw Error('Use bootstrap, demo or stop.');
  if(mode==='bootstrap'){await bootstrap();return;}
  const state=existsSync(statePath)?validateState(JSON.parse(readFileSync(statePath,'utf8'))):mode==='demo'?await bootstrap():null;
  if(!state)throw Error('No owned demo exists.');
  if(mode==='stop'){stop(state);return;}
  checkDocker();await resume(state);
  console.log('Disposable demo: http://localhost:3310 — database is removed when this process exits. AI, email and payment providers are not configured.');
  const next=resolve(root,'apps/website/node_modules/next/dist/bin/next');
  const child=spawn(process.execPath,[next,'dev','--hostname','127.0.0.1','--port','3310'],{cwd:resolve(root,'apps/website'),env:environment(state),stdio:'inherit',windowsHide:true});
  const terminate=()=>{if(process.platform==='win32'&&child.pid)spawnSync('taskkill',['/pid',String(child.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});else child.kill('SIGTERM');};
  process.once('SIGINT',terminate);process.once('SIGTERM',terminate);
  try{await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',code=>code===0||code===null?resolve():reject(Error('Demo server stopped.')));});}
  finally{process.removeListener('SIGINT',terminate);process.removeListener('SIGTERM',terminate);stop(state);}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{console.error(error.message);process.exitCode=1;});

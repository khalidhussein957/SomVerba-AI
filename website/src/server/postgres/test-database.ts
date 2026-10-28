import type {Pool} from 'pg';

/** pg-pool can resolve end() before the last socket closes. Never force-kill that socket. */
export async function dropTestDatabase(admin:Pool,name:string){
  const url=new URL(admin.options.connectionString??'');
  if(!['localhost','127.0.0.1'].includes(url.hostname)||url.port!=='55432'||url.pathname!=='/somverba_test'||!/^sv_[a-z0-9_]+$/.test(name)||name==='somverba_test')throw Error('Only isolated disposable local databases may be dropped');
  const deadline=Date.now()+10000;
  while((await admin.query('SELECT 1 FROM pg_stat_activity WHERE datname=$1 LIMIT 1',[name])).rowCount){
    if(Date.now()>=deadline)throw Error(`Test connections did not close: ${name}`);
    await new Promise(resolve=>setTimeout(resolve,25));
  }
  await admin.query(`DROP DATABASE IF EXISTS "${name}"`);
}

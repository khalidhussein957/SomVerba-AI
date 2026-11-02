import {AsyncLocalStorage} from 'node:async_hooks';
import type {Pool} from 'pg';
import type {createPostgresAuth} from './auth';

export type PostgresRequestContext={pool:Pool;auth?:ReturnType<typeof createPostgresAuth>;pending:Set<Promise<unknown>>};
const contexts=new AsyncLocalStorage<PostgresRequestContext>();
export const postgresRequestContext=()=>contexts.getStore();
export function withPostgresRequest<T>(context:PostgresRequestContext,work:()=>T):T{return contexts.run(context,work);}
/** Keep request-owned database connections alive until streaming persistence finishes. */
export function trackRequestWork<T>(work:Promise<T>):Promise<T>{
 const pending=contexts.getStore()?.pending;
 if(pending){pending.add(work);void work.then(()=>pending.delete(work),()=>pending.delete(work));}
 return work;
}

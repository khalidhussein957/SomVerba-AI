import {AsyncLocalStorage} from 'node:async_hooks';

export type ServerEnvironment=Readonly<Record<string,string|undefined>>;
const environments=new AsyncLocalStorage<ServerEnvironment>();
/** Worker secrets remain scoped to a request; Node applications retain their environment. */
export function serverEnvironment():ServerEnvironment{return environments.getStore()??process.env;}
export function withServerEnvironment<T>(environment:ServerEnvironment,work:()=>T):T{return environments.run(environment,work);}

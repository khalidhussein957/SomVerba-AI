import {AsyncLocalStorage} from 'node:async_hooks';

/** Structural subset of Cloudflare's R2 binding, scoped to each API request. */
export type FileBucket = {
 put(key:string,value:Uint8Array):Promise<unknown>;
 get(key:string):Promise<{arrayBuffer():Promise<ArrayBuffer>}|null>;
 delete(key:string):Promise<unknown>;
};
const buckets=new AsyncLocalStorage<FileBucket|undefined>();
export const requestFileBucket=()=>buckets.getStore();
export function withFileBucket<T>(bucket:FileBucket|undefined,work:()=>T):T{return buckets.run(bucket,work);}

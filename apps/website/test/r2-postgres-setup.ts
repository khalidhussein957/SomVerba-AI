import {vi} from 'vitest';
// Disposable database tests must never contact an account's real R2 bucket.
export const testObjects=new Map<string,Uint8Array>();
vi.mock('../../../shared/file-bucket',async importOriginal=>{
 const actual=await importOriginal<typeof import('../../../shared/file-bucket')>();
 const bucket={
  async put(key:string,value:Uint8Array){testObjects.set(key,new Uint8Array(value));},
  async get(key:string){const value=testObjects.get(key);return value?{arrayBuffer:async()=>new Uint8Array(value).buffer}:null;},
  async delete(key:string){testObjects.delete(key);},
 };
 return {...actual,requestFileBucket:()=>actual.requestFileBucket()??bucket};
});

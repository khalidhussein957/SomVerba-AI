import {expect,test,vi} from 'vitest';
import type {Pool} from 'pg';

// These validation checks do not require a live database or load pg sockets.
vi.mock('./db',()=>({
  ApiError:class extends Error{constructor(public status:number,message:string){super(message);}},
  transaction:vi.fn(),
}));
import {aiService} from './ai';

test.each(['accepted','rejected'] as const)('accepts an outcome-only %s event from the editor',async outcome=>{
  const query=vi.fn(async()=>({rowCount:1}));
  const requestId=crypto.randomUUID();
  await expect(aiService({query} as unknown as Pool).feedback('owner',{requestId,outcome})).resolves.toEqual({saved:true});
  expect(query.mock.calls[0]).toEqual([expect.any(String),[requestId,'owner',null,outcome,null]]);
});

test('accepts ratings independently and rejects empty or invalid feedback before querying',async()=>{
  const query=vi.fn(async()=>({rowCount:1})),service=aiService({query} as unknown as Pool);
  const requestId=crypto.randomUUID();
  await service.feedback('owner',{requestId,rating:'up'});
  expect(query.mock.calls[0]).toEqual([expect.any(String),[requestId,'owner','up',null,null]]);
  query.mockClear();
  for(const input of [{requestId},{requestId,outcome:'invalid'},{requestId,rating:'invalid'}])await expect(service.feedback('owner',input)).rejects.toThrow();
  expect(query).not.toHaveBeenCalled();
});

test('rejects feedback when the completed request does not belong to the caller',async()=>{
  const query=vi.fn(async()=>({rowCount:0}));
  await expect(aiService({query} as unknown as Pool).feedback('outsider',{requestId:crypto.randomUUID(),outcome:'accepted'})).rejects.toMatchObject({status:404});
});

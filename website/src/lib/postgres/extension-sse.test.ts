import {expect,test} from 'vitest';
import {readSse} from '../../../../som-verba-ai/lib/sse';
const stream=(...chunks:string[])=>new ReadableStream<Uint8Array>({start(controller){for(const chunk of chunks)controller.enqueue(new TextEncoder().encode(chunk));controller.close();}});
test('extension streaming replaces partial text with the committed full answer',async()=>{
  const values:string[]=[];
  expect(await readSse(stream('data: {"delta":"Part"}\n\n','data: {"done":true,"text":"Complete reply"}\n\n'),value=>values.push(value))).toBe('Complete reply');
  expect(values).toEqual(['Part','Complete reply']);
});
test('extension does not report success for truncated or failed streams',async()=>{
  await expect(readSse(stream('data: {"delta":"Partial"}\n\n'),()=>{})).rejects.toThrow('before the reply was saved');
  await expect(readSse(stream('data: {"error":"Quota exceeded"}\n\n'),()=>{})).rejects.toThrow('Quota exceeded');
});
test('extension handles CRLF separators split across network packets without duplicating dual deltas',async()=>{
  expect(await readSse(stream('data: {"delta":"Part","chunk":"Part"}\r','\n\r','\ndata: {"done":true,"text":"Saved"}\r','\n\r\n'),()=>{})).toBe('Saved');
});

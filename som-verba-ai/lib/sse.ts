/** A saved completion frame is required; a closed connection is not success. */
export async function readSse(body:ReadableStream<Uint8Array>,onText:(text:string)=>void):Promise<string>{
  const reader=body.getReader(),decoder=new TextDecoder();let buffer='',text='',completed=false
  function frame(raw:string){
    const data=raw.split('\n').filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n')
    if(!data)return
    const payload=JSON.parse(data) as {delta?:string;chunk?:string;text?:string;done?:boolean;error?:string}
    if(payload.error)throw new Error(payload.error)
    const delta=payload.delta??payload.chunk
    if(typeof delta==='string'){text+=delta;onText(text)}
    if(payload.done){completed=true;if(typeof payload.text==='string'){text=payload.text;onText(text)}}
  }
  try {
    for(;;){const next=await reader.read();if(next.done)break;buffer=(buffer+decoder.decode(next.value,{stream:true})).replaceAll('\r\n','\n');let end:number;while((end=buffer.indexOf('\n\n'))!==-1){frame(buffer.slice(0,end));buffer=buffer.slice(end+2)}if(completed){await reader.cancel();return text}}
    buffer+=decoder.decode();if(buffer.trim())frame(buffer)
    if(!completed)throw new Error('Connection ended before the reply was saved. Reopen the chat to check its status.')
    return text
  } finally {reader.releaseLock()}
}

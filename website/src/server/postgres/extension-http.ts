import {ApiError} from "./db";
export async function extensionBody(request:Request):Promise<unknown> {
  if(!request.headers.get('content-type')?.startsWith('application/json'))throw new ApiError(415,'JSON required');
  const reader=request.body?.getReader();const decoder=new TextDecoder();let text='',size=0;
  if(reader)try{for(;;){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;if(size>100000){await reader.cancel();throw new ApiError(413,'Request too large');}text+=decoder.decode(chunk.value,{stream:true});}text+=decoder.decode();}finally{reader.releaseLock();}
  try{return JSON.parse(text);}catch{throw new ApiError(400,'Invalid JSON');}
}

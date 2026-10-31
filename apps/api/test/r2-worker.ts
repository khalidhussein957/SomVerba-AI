// Local smoke entry only. Production never imports these test routes.
import {withFileBucket,type FileBucket} from '../../../shared/file-bucket';
import {fileBucket} from '../../../website/src/server/postgres/file-storage';
export default {async fetch(_request:Request,env:{FILES:FileBucket}){
 return withFileBucket(env.FILES,async()=>{
  const key=`test/${crypto.randomUUID()}`,bytes=new TextEncoder().encode('Private R2 test');
  const bucket=fileBucket();
  try {await bucket.put(key,bytes);const object=await bucket.get(key);if(!object)throw Error('R2 object missing');const text=new TextDecoder().decode(await object.arrayBuffer());if(text!=='Private R2 test')throw Error('R2 bytes differ');}
  finally {await bucket.delete(key);}
  if(await bucket.get(key))throw Error('R2 deletion failed');
  return Response.json({stored:true,read:true,deleted:true});
 });
}};

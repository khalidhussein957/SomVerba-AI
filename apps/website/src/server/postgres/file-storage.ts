import {AwsClient} from 'aws4fetch';
import {requestFileBucket,type FileBucket} from '../../../../../shared/file-bucket';
import {serverEnvironment} from '../../../../../shared/server-environment';
import {ApiError} from './db';

/** Node development uses R2's S3 API. Workers use the private bucket binding. */
export function fileBucket():FileBucket {
 const bound=requestFileBucket();if(bound)return bound;
 const env=serverEnvironment();
 const {R2_ACCOUNT_ID:account,R2_BUCKET_NAME:bucket,R2_ACCESS_KEY_ID:accessKeyId,R2_SECRET_ACCESS_KEY:secretAccessKey}=env;
 if(!account||!bucket||!accessKeyId||!secretAccessKey)throw new ApiError(503,'Private R2 file storage is not configured');
 if(!/^[a-f0-9]{32}$/.test(account)||!/[a-z0-9]/.test(bucket)||!/^[a-z0-9-]+$/.test(bucket))throw new ApiError(503,'Invalid R2 configuration');
 const aws=new AwsClient({accessKeyId,secretAccessKey,service:'s3',region:'auto'});
 const url=(key:string)=>`https://${account}.r2.cloudflarestorage.com/${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`;
 async function send(key:string,method:string,body?:Uint8Array){
  const response=await aws.fetch(url(key),{method,body:body as BodyInit|undefined});
  if(response.status===404&&method==='GET')return null;
  if(!response.ok)throw new ApiError(503,'Private file storage is unavailable');
  return response;
 }
 return {put:(key,value)=>send(key,'PUT',value),get:key=>send(key,'GET'),delete:key=>send(key,'DELETE')};
}

export async function fileBytes(row:{object_key?:string|null;bytes?:Buffer|null}):Promise<Buffer>{
 if(row.object_key){const object=await fileBucket().get(row.object_key);if(!object)throw new ApiError(404,'File not found');return Buffer.from(await object.arrayBuffer());}
 // Existing rows remain readable until the explicit verified R2 migration runs.
 if(row.bytes)return row.bytes;
 throw new ApiError(404,'File not found');
}

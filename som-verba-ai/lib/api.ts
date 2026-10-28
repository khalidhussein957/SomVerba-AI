import {API_URL} from './config'
export type ExtensionUser={_id:string;name:string|null;email:string|null}
export type RewriteIntent='improve'|'rewrite'|'fix'|'shorten'|'expand'|'tone'|'ask'
export type RewriteResult={text:string;inputTokens:number;outputTokens:number;model:string;latencyMs:number}
export type ChatMessage={role:'user'|'assistant';content:string}
class ApiError extends Error {constructor(public status:number,message:string){super(message)}}
async function request<T>(path:string,token?:string,body?:unknown):Promise<T>{
  const response=await fetch(`${API_URL}/${path}`,{method:body===undefined?'GET':'POST',credentials:'omit',headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)})
  const result=await response.json()
  if(!response.ok)throw new ApiError(response.status,typeof result.error==='string'?result.error:'SomVerba request failed')
  return result as T
}
export const exchangeCode=(code:string)=>request<{token:string;expiresAt:number}>('exchange',undefined,{code,extensionId:(globalThis as typeof globalThis & {chrome:{runtime:{id:string}}}).chrome.runtime.id})
export async function fetchUserForToken(token:string):Promise<ExtensionUser|null>{try{return await request<ExtensionUser>('user',token)}catch(error){if(error instanceof ApiError && error.status===401)return null;throw error}}
export async function revokeExtensionToken(token:string){await request('revoke',token,{})}
export async function openChat(token:string,fresh=false){try{return await request<{conversationId:string;messages:ChatMessage[]}>('chat',token,{fresh,requestId:crypto.randomUUID()})}catch(error){if(error instanceof ApiError&&error.status===401)return null;throw error}}
export function runRewrite(args:{token:string;text:string;intent:RewriteIntent;hint?:string}){const {token,...input}=args;return request<RewriteResult>('rewrite',token,{...input,requestId:crypto.randomUUID()})}

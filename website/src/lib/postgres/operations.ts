'use client';
import { useQuery as query,useMutation as mutation,useQueryClient } from '@tanstack/react-query';
import {request,HttpError} from './client';
import {usePostgresSession} from './session';
export type Plain<T> = T extends {__tableName:string}?string:T extends readonly (infer U)[]?Plain<U>[]:T extends object?{[K in keyof T]:Plain<T[K]>}:T;
export type Operation<A,R>={name:string;endpoint:string;_args?:A;_result?:R};
export function operation<A,R>(endpoint:string,name:string):Operation<A,R>{return {endpoint,name};}
export function useOperationQuery<A,R>(op:Operation<A,R>,args?:A|'skip'):R|undefined {
  const session=usePostgresSession();
  const result=query({queryKey:['operations',session.data?.user.id,op.endpoint,op.name,args],
    queryFn:({signal})=>request<R>(op.endpoint,{operation:op.name,args:args??{}},signal),
    enabled:args!=='skip' && !!session.data?.user.emailVerified,refetchInterval:3000});
  if(result.error && (result.data===undefined || (result.error instanceof HttpError && [401,403,404].includes(result.error.status))))throw result.error;
  return result.data;
}
export function useOperationMutation<A,R>(op:Operation<A,R>):(args:A)=>Promise<R> {
  const cache=useQueryClient();
  return mutation({mutationFn:(args:A)=>request<R>(op.endpoint,{operation:op.name,args}),
    onSuccess:()=>{void cache.invalidateQueries();}}).mutateAsync;
}

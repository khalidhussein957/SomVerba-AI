'use client';
import {useQuery,useMutation,useQueryClient} from '@tanstack/react-query';
import {toast} from 'sonner';
import {request} from './client';
import {usePostgresSession} from './session';
import type {InboxPage} from '@/server/postgres/notifications';
export function useInboxPage(input:{kind?:string;readState?:string;cursor?:string}={},options:{throwOnError?:boolean}={}) {
  const session=usePostgresSession();const params=new URLSearchParams(Object.entries(input).filter((entry):entry is [string,string]=>entry[1]!==undefined));
  return useQuery({queryKey:['postgres',session.data?.user.id,'inbox',input],queryFn:({signal})=>request<InboxPage>(`inbox?${params}`,undefined,signal),enabled:!!session.data?.user.emailVerified,refetchInterval:3000,throwOnError:options.throwOnError??true});
}
export function useReadNotifications(){
  const session=usePostgresSession(),cache=useQueryClient();
  return useMutation({mutationFn:(input:{ids:string[]|null})=>request('inbox',input),onSuccess:()=>{void cache.invalidateQueries({queryKey:['postgres',session.data?.user.id,'inbox']});},onError:error=>toast.error(error.message)});
}

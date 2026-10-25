'use client';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {request} from './client';
import {usePostgresSession} from './session';
export function useAccountQuery<T>(path='') {
  const session=usePostgresSession();
  return useQuery({queryKey:['postgres',session.data?.user.id,'account',path],queryFn:({signal})=>request<T>(`account${path?`/${path}`:''}`,undefined,signal),enabled:!!session.data?.user.emailVerified,throwOnError:true});
}
export function useAccountMutation(path='') {
  const cache=useQueryClient();const session=usePostgresSession();
  return useMutation({mutationFn:(body:unknown)=>request(`account${path?`/${path}`:''}`,body),onSuccess:()=>{void cache.invalidateQueries({queryKey:['postgres',session.data?.user.id,'account']});void cache.invalidateQueries({queryKey:['postgres-session']});}});
}

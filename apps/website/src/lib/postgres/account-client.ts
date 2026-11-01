'use client';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {request} from './client';
import {usePostgresSession} from './session';
export function useAccountQuery<T>(path='', options: {throwOnError?: boolean} = {}) {
  const session=usePostgresSession();
  return useQuery({queryKey:['postgres',session.data?.user.id,'account',path],queryFn:({signal})=>request<T>(`account${path?`/${path}`:''}`,undefined,signal),enabled:!!session.data?.user.emailVerified,throwOnError:options.throwOnError ?? true});
}
export function useAccountMutation(path='') {
  const cache=useQueryClient();const session=usePostgresSession();
  return useMutation({mutationFn:(body:unknown)=>request(`account${path?`/${path}`:''}`,body),onSuccess:(_result,body)=>{
    if(path==='writing'&&body&&typeof body==='object')cache.setQueryData<Record<string,unknown>>(['postgres',session.data?.user.id,'account','writing'],old=>{
      const next={...old,...body as Record<string,unknown>};
      for(const key of Object.keys(next))if(next[key]===null)delete next[key];
      return next;
    });
    void cache.invalidateQueries({queryKey:['postgres',session.data?.user.id,'account']});void cache.invalidateQueries({queryKey:['postgres-session']});}});
}

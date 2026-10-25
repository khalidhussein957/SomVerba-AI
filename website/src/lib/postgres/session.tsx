'use client';
import { useCallback } from 'react';
import { useQuery,useQueryClient } from '@tanstack/react-query';
import { request,HttpError } from './client';
export type Session={user:{id:string;name:string;email:string;emailVerified:boolean;image?:string|null;phone?:string|null}};
export function usePostgresSession() {
  return useQuery({queryKey:['postgres-session'],queryFn:({signal})=>request<Session|null>('auth/get-session',undefined,signal),retry:false,refetchInterval:15000});
}
export function useAdminAccess() {
  const session=usePostgresSession();
  return useQuery({queryKey:['postgres',session.data?.user.id,'admin-access'],queryFn:()=>request<{isAdmin:boolean}>('admin/access'),enabled:!!session.data?.user.emailVerified,retry:false});
}
export function useAppAuth() {
  const cache=useQueryClient();
  const signIn=useCallback(async(provider:string,params:Record<string,string>)=>{
    if(provider!=='password') {
      const result=await request<{url:string}>('auth/sign-in/social',{provider,callbackURL:params.redirectTo??'/dashboard'});
      window.location.assign(result.url);return {signingIn:false,redirect:result.url};
    }
    const {email,password,code}=params;
    if(params.flow==='signUp') {
      await request('auth/sign-up/email',{email,password,name:params.name,phone:params.phone});
      return {signingIn:false};
    }
    if(params.flow==='reset') {
      await request('auth/email-otp/request-password-reset',{email});return {signingIn:false};
    }
    if(params.flow==='reset-verification') {
      await request('auth/email-otp/reset-password',{email,otp:code,password:params.newPassword});
      await request('auth/sign-in/email',{email,password:params.newPassword});
    } else if(code) {
      await request('auth/email-otp/verify-email',{email,otp:code});
    } else if(params.flow==='resend') {
      await request('auth/email-otp/send-verification-otp',{email,type:'email-verification'});return {signingIn:false};
    } else {
      try {await request('auth/sign-in/email',{email,password});}
      catch(error) {
        if(error instanceof HttpError && error.status===403 && /verif/i.test(error.message)) {
          await request('auth/email-otp/send-verification-otp',{email,type:'email-verification'});return {signingIn:false};
        }
        throw error;
      }
    }
    await cache.cancelQueries();cache.clear();
    return {signingIn:true};
  },[cache]);
  const signOut=useCallback(async()=>{
    await request('auth/sign-out',{});
    await cache.cancelQueries();cache.clear();
    cache.setQueryData(['postgres-session'],null);
  },[cache]);
  return {signIn,signOut};
}

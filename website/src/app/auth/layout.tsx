import {headers} from 'next/headers';
import {redirect} from 'next/navigation';
import {Suspense,type ReactNode} from 'react';
import {postgresAuth} from '@/server/postgres/auth';

export default async function AuthLayout({children}:{children:ReactNode}) {
  const session=await postgresAuth().api.getSession({headers:await headers()});
  if(session?.user.emailVerified)redirect('/dashboard');
  return <Suspense fallback={<p>Loading sign-in…</p>}>{children}</Suspense>;
}

import {headers} from 'next/headers';
import {redirect} from 'next/navigation';
import {Suspense,type ReactNode} from 'react';
import {postgresAuth} from '@/server/postgres/auth';
import {authDestination} from '@/lib/pending-plan';

export default async function AuthLayout({children}:{children:ReactNode}) {
  const incoming=await headers();
  const session=await postgresAuth().api.getSession({headers:incoming});
  if(session?.user.emailVerified)redirect(authDestination(new URLSearchParams(incoming.get('x-somverba-search')??'')));
  return <Suspense fallback={<p>Loading sign-in…</p>}>{children}</Suspense>;
}

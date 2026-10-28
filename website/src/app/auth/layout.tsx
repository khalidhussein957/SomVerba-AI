import {headers} from 'next/headers';
import {redirect} from 'next/navigation';
import {Suspense,type ReactNode} from 'react';
import {serverSession} from '@/server/postgres/server-session';
import {authDestination} from '@/lib/pending-plan';

export default async function AuthLayout({children}:{children:ReactNode}) {
  const incoming=await headers();
  const session=await serverSession(incoming);
  if(session?.user.emailVerified)redirect(authDestination(new URLSearchParams(incoming.get('x-somverba-search')??'')));
  return <Suspense fallback={<p>Loading sign-in…</p>}>{children}</Suspense>;
}

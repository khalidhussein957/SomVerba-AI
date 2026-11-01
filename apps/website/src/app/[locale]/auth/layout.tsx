import {getUiText} from "@/i18n/server";
import {headers} from 'next/headers';
import {localizedRedirect} from "@/i18n/server";
import {Suspense,type ReactNode} from 'react';
import {serverSession} from '@/server/postgres/server-session';
import {authDestination} from '@/lib/pending-plan';

export default async function AuthLayout({children}:{children:ReactNode}) {
  const ui = await getUiText();

  const incoming=await headers();
  const session=await serverSession(incoming);
  if(session?.user.emailVerified)await localizedRedirect(authDestination(new URLSearchParams(incoming.get('x-somverba-search')??'')));
  return <Suspense fallback={<p>{ui("Loading sign-in…")}</p>}>{children}</Suspense>;
}

import type { ReactNode } from "react";
import {PersonalizationGate} from "@/components/onboarding/personalization-gate";
import { AppShell } from "@/components/nav/app-shell";
import { headers } from "next/headers";
import {localizedRedirect} from "@/i18n/server";
import {serverSession} from '@/server/postgres/server-session';

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const incoming=await headers();
  const path=incoming.get('x-somverba-path')??'';
  // This compatibility workspace has its own inline authentication screen.
  if(path==='/dashboard/postgres-documents'||path.startsWith('/dashboard/postgres-documents/'))return children;
  const session=await serverSession(incoming);
  if(!session?.user.emailVerified)await localizedRedirect('/auth/sign-in');
  return <PersonalizationGate><AppShell section="user">{children}</AppShell></PersonalizationGate>;
}

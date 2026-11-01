import type { ReactNode } from "react";
import { AdminGate } from "@/components/nav/admin-gate";
import { AppShell } from "@/components/nav/app-shell";
import {headers} from 'next/headers';
import {localizedRedirect} from "@/i18n/server";
import {serverSession} from '@/server/postgres/server-session';

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const session=await serverSession(await headers());
  if(!session?.user.emailVerified)await localizedRedirect('/auth/sign-in');
  return (
    <AppShell section="admin">
      <AdminGate>{children}</AdminGate>
    </AppShell>
  );
}

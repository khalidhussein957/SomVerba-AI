import type { ReactNode } from "react";
import { AdminGate } from "@/components/nav/admin-gate";
import { AppShell } from "@/components/nav/app-shell";
import {headers} from 'next/headers';
import {redirect} from 'next/navigation';
import {serverSession} from '@/server/postgres/server-session';

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const session=await serverSession(await headers());
  if(!session?.user.emailVerified)redirect('/auth/sign-in');
  return (
    <AppShell section="admin">
      <AdminGate>{children}</AdminGate>
    </AppShell>
  );
}

import type { ReactNode } from "react";
import { AppShell } from "@/components/nav/app-shell";
import { headers } from "next/headers";
import {redirect} from 'next/navigation';
import {postgresAuth} from '@/server/postgres/auth';

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const incoming=await headers();
  const path=incoming.get('x-somverba-path')??'';
  // This compatibility workspace has its own inline authentication screen.
  if(path==='/dashboard/postgres-documents'||path.startsWith('/dashboard/postgres-documents/'))return children;
  const session=await postgresAuth().api.getSession({headers:incoming});
  if(!session?.user.emailVerified)redirect('/auth/sign-in');
  return <AppShell section="user">{children}</AppShell>;
}

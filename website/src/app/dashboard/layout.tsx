import type { ReactNode } from "react";
import { AppShell } from "@/components/nav/app-shell";

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <AppShell section="user">{children}</AppShell>;
}

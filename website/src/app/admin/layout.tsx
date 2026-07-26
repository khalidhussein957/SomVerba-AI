import type { ReactNode } from "react";
import { AdminGate } from "@/components/nav/admin-gate";
import { AppShell } from "@/components/nav/app-shell";

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell section="admin">
      <AdminGate>{children}</AdminGate>
    </AppShell>
  );
}

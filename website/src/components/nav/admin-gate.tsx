"use client";


import {useUiText} from "@/i18n/use-ui-text";
import { useAdminAccess } from "@/lib/postgres/session";

import { Loader2, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";

export function AdminGate({ children }: { children: ReactNode }) {
  const ui = useUiText();

  const access=useAdminAccess();
  const isAdmin=access.error?false:access.data?.isAdmin;

  if (isAdmin === undefined) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />{ui(" Checking access…")}</div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-border bg-card p-8 text-center">
        <ShieldCheck className="mx-auto size-10 text-muted-foreground" />
        <h1 className="mt-6 text-2xl font-semibold">{ui("Admin only")}</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          {ui("Your account isn't on the admin list. Ask an existing admin to add your email to ")}<code>{ui("NEON_ADMIN_EMAILS")}</code>{ui(" in the server environment.")}</p>
      </div>
    );
  }

  return <>{children}</>;
}

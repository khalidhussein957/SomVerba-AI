"use client";


import {useUiText} from "@/i18n/use-ui-text";
import {request} from "@/lib/postgres/client";
import {useAppAuth,usePostgresSession,useAdminAccess} from "@/lib/postgres/session";
import {useMutation} from "@tanstack/react-query";
import { LogOut, ShieldCheck } from "lucide-react";
import Image from "next/image";
import {Link as Link} from "@/i18n/navigation";
import {usePathname,useRouter} from "@/i18n/navigation";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { NotificationsMenu } from "./notifications-menu";

export function DashboardHeader() {
  const ui = useUiText();

  const router = useRouter();
  const pathname = usePathname();
  const { signOut } = useAppAuth();
  const user = usePostgresSession().data?.user;
  const isAdmin = useAdminAccess().data?.isAdmin;
  const {mutateAsync:revokeAllExtensionTokens}=useMutation({mutationFn:()=>request("extension/revoke-all",{})});
  const [signingOut, setSigningOut] = useState(false);
  const onAdminPage = pathname?.startsWith("/admin");

  const onSignOut = async () => {
    setSigningOut(true);
    try {
      // Revoke extension tokens first. The mutation needs the user to still
      // be authenticated. If revoke fails (e.g. offline) we still sign out.
      try {
        await revokeAllExtensionTokens();
      } catch {
        /* best-effort */
      }
      await signOut();
      router.replace("/");
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <header className="sticky top-0 z-40 w-full border-b border-border bg-background/85 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-5 sm:px-8">
        <Link
          href="/dashboard"
          className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground"
        >
          <Image
            src="/logo.png"
            alt={ui("SomVerba")}
            width={52}
            height={52}
            className="size-12 rounded-xl object-cover"
          />
          <span className="text-base">
            {ui("SomVerba ")}<span className="font-normal text-primary">{ui("AI")}</span>
          </span>
        </Link>
        <div className="ms-auto flex items-center gap-3">
          {user?.email && (
            <span className="hidden text-xs text-muted-foreground sm:inline">
              {user.email}
            </span>
          )}
          <NotificationsMenu />
          {isAdmin && (
            <Link
              href={onAdminPage ? "/dashboard?stay=1" : "/admin"}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-primary/30 bg-primary/10 px-3 text-xs font-semibold text-primary hover:bg-primary/15"
            >
              <ShieldCheck className="size-3.5" />
              {onAdminPage ? ui("Dashboard") : ui("Admin")}
            </Link>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={onSignOut}
            disabled={signingOut}
          >
            <LogOut className="size-4" />{ui(" Sign out")}</Button>
        </div>
      </div>
    </header>
  );
}

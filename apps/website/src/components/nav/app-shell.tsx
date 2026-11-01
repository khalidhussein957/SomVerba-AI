"use client";

import {usePathname} from "@/i18n/navigation";
import { useUiText } from "@/i18n/use-ui-text";
import { LanguageSwitcher } from "@/i18n/language-switcher";
import { api } from "@/lib/postgres/workspace-api";
import { useOperationMutation as useMutation } from "@/lib/postgres/operations";
import { useEffect, type ReactNode } from "react";
import { InvitationsBadge } from "@/components/dashboard/invitations-badge";
import { NotificationsMenu } from "@/components/dashboard/notifications-menu";
import { AppSidebar } from "@/components/nav/app-sidebar";
import { Separator } from "@/components/ui/separator";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { hydrateUIStore, useUIStore } from "@/stores/ui";

type Props = {
  children: ReactNode;
  section: "user" | "admin";
};

/**
 * Two-column shell (sidebar + main) built on the shadcn SidebarProvider.
 *
 * - Desktop: sidebar collapses to an icon strip; toggle via the header
 *   trigger or ctrl+B / cmd+B.
 * - Mobile: sidebar becomes a Sheet drawer, triggered by the same
 *   header button.
 * - Focus mode: unmounts the sidebar entirely so the editor gets the
 *   full page width; the SidebarProvider stays mounted just to keep
 *   the keyboard-shortcut listener alive on other routes.
 */
export function AppShell({ children, section }: Props) {
  const ui = useUiText();
  const isChat = usePathname() === "/dashboard/ai-assistant";

  const focusMode = useUIStore((s) => s.focusMode);
  const ensureMinePersonal = useMutation(api.workspaces.ensureMinePersonal);

  // Hydrate persisted panel prefs once we mount on the client. Kept
  // here (not in the root layout) so landing/auth pages don't pay for
  // a localStorage read they'll never use.
  useEffect(() => {
    hydrateUIStore();
  }, []);

  // Ensure the caller has a personal workspace + any legacy documents
  // are backfilled into it. Idempotent server-side, so calling on
  // every dashboard mount is safe. Errors are swallowed — if the
  // network is down or the mutation fails, the user's next explicit
  // action (create doc, open editor) will retry via its own code path.
  useEffect(() => {
    void ensureMinePersonal({}).catch(() => {
      /* provisioning is best-effort on mount */
    });
  }, [ensureMinePersonal]);

  return (
    <SidebarProvider>
      {!focusMode && <AppSidebar section={section} />}
      <SidebarInset className={isChat ? "h-dvh min-h-0 overflow-hidden" : undefined}>
        {!focusMode && (
          <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background/85 px-4 backdrop-blur-xl">
            <SidebarTrigger />
            <LanguageSwitcher />
            <Separator orientation="vertical" className="mx-1 h-6" />
            <span className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              {section === "admin" ? ui("Admin") : ui("Workspace")}
            </span>
            {section === "user" && (
              <div className="ml-auto flex items-center gap-2">
                <NotificationsMenu />
                <InvitationsBadge />
              </div>
            )}
          </header>
        )}
        {/* Focus mode only hides the chrome; the editor centres its
            own page, so no narrow container (it squeezed the page to
            ~450px beside the tool panel). */}
        <div className={isChat ? "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" : "min-w-0 px-5 py-8 sm:px-8 lg:py-10"}>{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}

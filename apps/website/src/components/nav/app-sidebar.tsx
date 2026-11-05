"use client";

import { useUiText } from "@/i18n/use-ui-text";
import { LanguageSwitcher } from "@/i18n/language-switcher";
import { request } from "@/lib/postgres/client";
import {
  useAppAuth,
  usePostgresSession,
  useAdminAccess,
} from "@/lib/postgres/session";
import { useMutation } from "@tanstack/react-query";
import {
  ChevronsUpDown,
  CreditCard,
  Gauge,
  Loader2,
  LogOut,
  Settings,
  ShieldCheck,
  Sparkles as SparklesIcon,
  UserRound,
} from "lucide-react";
import Image from "next/image";
import { Link as Link } from "@/i18n/navigation";
import { usePathname, useRouter } from "@/i18n/navigation";

import { useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { WorkspaceSwitcher } from "@/components/nav/workspace-switcher";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { adminNavGroups, userNavGroups } from "@/lib/nav-items";
import {
  SidebarNewMenu,
  SidebarDocuments,
  SidebarSetup,
  SidebarSupport,
  SidebarAllowance,
} from "./sidebar-tools";

/**
 * Dashboard sidebar built on the shadcn Sidebar primitive.
 *
 * Structure:
 *   - Header — brand link + WorkspaceSwitcher (user section only)
 *   - Content — nav grouped into labelled sections (Workspace /
 *     Research / Setup for users; Platform / Insights / Operations
 *     for admins). SidebarGroupLabel hides when the sidebar is
 *     collapsed to icons so the strip stays compact.
 *   - Footer — user menu (avatar + name/email + chevron) → dropdown
 *     with Settings, Plans & billing, Usage, admin toggle, and Sign out.
 */
type Props = {
  section: "user" | "admin";
};

export function AppSidebar({ section }: Props) {
  const ui = useUiText();

  const pathname = usePathname();
  const groups = section === "admin" ? adminNavGroups : userNavGroups;
  const homeHref = section === "admin" ? "/admin" : "/dashboard";
  const isAdmin = useAdminAccess().data?.isAdmin;
  const { setOpenMobile } = useSidebar();

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              size="lg"
              className="hover:bg-transparent focus-visible:bg-transparent active:bg-transparent"
            >
              <Link href={homeHref}>
                <div className="flex aspect-square size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                  <Image
                    src="/logo.png"
                    alt={ui("SomVerba")}
                    width={32}
                    height={32}
                    className="size-8 rounded-lg object-cover"
                  />
                </div>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold tracking-tight text-foreground">
                    {ui("SomVerba ")}
                    <span className="font-normal text-primary">{ui("AI")}</span>
                  </span>
                  <span className="truncate text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                    {section === "admin"
                      ? ui("Admin console")
                      : ui("Writing suite")}
                  </span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        {section === "user" && <WorkspaceSwitcher />}
        {section === "user" && <SidebarNewMenu />}
      </SidebarHeader>

      <SidebarContent>
        {groups.map((group) => (
          <SidebarGroup key={group.label}>
            <SidebarGroupLabel>{ui(group.label)}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => {
                  const active =
                    item.href === homeHref
                      ? pathname === item.href
                      : pathname === item.href ||
                        pathname?.startsWith(`${item.href}/`) ||
                        (item.href === "/dashboard/library" &&
                          [
                            "/dashboard/research",
                            "/dashboard/citations",
                          ].includes(pathname));
                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton
                        asChild
                        isActive={active}
                        tooltip={ui(item.label)}
                      >
                        <Link
                          href={item.href}
                          onClick={() => setOpenMobile(false)}
                        >
                          <item.icon />
                          <span>{ui(item.label)}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
        {section === "user" && (
          <>
            <SidebarDocuments />
            <div className="mt-auto space-y-2 px-2 py-3">
              <SidebarSetup />
              <SidebarSupport />
              <SidebarAllowance />
            </div>
          </>
        )}
      </SidebarContent>

      <SidebarFooter>
        <UserMenu section={section} isAdmin={isAdmin ?? false} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

function UserMenu({
  section,
  isAdmin,
}: {
  section: "user" | "admin";
  isAdmin: boolean;
}) {
  const ui = useUiText();

  const user = usePostgresSession().data?.user;
  const { signOut } = useAppAuth();
  const router = useRouter();
  const { mutateAsync: revokeAllExtensionTokens } = useMutation({
    mutationFn: () => request("extension/revoke-all", {}),
  });
  const { isMobile } = useSidebar();
  const [signingOut, setSigningOut] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const accountTrigger = useRef<HTMLButtonElement>(null);

  const onSignOut = async () => {
    setSigningOut(true);
    try {
      try {
        await revokeAllExtensionTokens();
      } catch {
        /* best-effort */
      }
      await signOut();
      // Router.replace before the query subscriptions notice the auth
      // clear — the dashboard's queries return [] / null for unauth
      // now (documents.list etc), so we don't crash mid-transition.
      router.replace("/");
    } finally {
      setSigningOut(false);
      setConfirmOpen(false);
    }
  };

  const name = user?.name ?? ui("Signed in");
  const email = user?.email ?? "";
  const initial = (user?.name?.[0] ?? user?.email?.[0] ?? "?").toUpperCase();
  const oppositeHref = section === "admin" ? "/dashboard?stay=1" : "/admin";
  const oppositeLabel = section === "admin" ? "Writer view" : "Admin console";

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              ref={accountTrigger}
              aria-label={ui("Account menu")}
              className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
              disabled={signingOut}
            >
              <Avatar>
                {user?.image && <AvatarImage src={user.image} alt={name} />}
                <AvatarFallback>{initial}</AvatarFallback>
              </Avatar>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-medium text-foreground">
                  {name}
                </span>
                {email && (
                  <span className="truncate text-xs text-muted-foreground">
                    {email}
                  </span>
                )}
              </div>
              <ChevronsUpDown className="ml-auto !size-4 text-muted-foreground" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            onCloseAutoFocus={event => {if (confirmOpen) event.preventDefault();}}
            className="w-(--radix-dropdown-menu-trigger-width) min-w-60 max-w-[calc(100vw-1rem)] max-h-[min(var(--radix-dropdown-menu-content-available-height),calc(100dvh-1rem))] rounded-lg [&_[role=menuitem]]:min-h-11"
            align="end"
            side={isMobile ? "bottom" : "right"}
            sideOffset={4}
            collisionPadding={8}
            sticky="always"
          >
            <DropdownMenuLabel className="p-0 font-normal">
              <div className="flex items-center gap-2 px-2 py-2 text-left text-sm">
                <Avatar>
                  {user?.image && <AvatarImage src={user.image} alt={name} />}
                  <AvatarFallback>{initial}</AvatarFallback>
                </Avatar>
                <div className="grid min-w-0 flex-1 text-left leading-tight">
                  <span className="truncate font-medium">{name}</span>
                  {email && (
                    <span className="truncate text-xs text-muted-foreground">
                      {email}
                    </span>
                  )}
                </div>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem asChild>
                <Link href="/dashboard/profile">
                  <UserRound />
                  <span>{ui("Profile")}</span>
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/dashboard/subscription">
                  <CreditCard />
                  <span>{ui("Plans & billing")}</span>
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/dashboard/usage"><Gauge /><span>{ui("Usage")}</span></Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/dashboard/settings">
                  <Settings />
                  <span>{ui("Settings")}</span>
                </Link>
              </DropdownMenuItem>
              {isAdmin && (
                <DropdownMenuItem asChild>
                  <Link href={oppositeHref}>
                    {section === "admin" ? <SparklesIcon /> : <ShieldCheck />}
                    <span>{ui(oppositeLabel)}</span>
                  </Link>
                </DropdownMenuItem>
              )}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <LanguageSwitcher menu />
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onSelect={(e: Event) => {
                // Transfer the modal focus trap from the menu to the dialog.
                e.preventDefault();
                setMenuOpen(false);
                setConfirmOpen(true);
              }}
              disabled={signingOut}
            >
              <LogOut />
              <span>{ui("Sign out")}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
      {confirmOpen && (
        <SignOutDialog
          name={name}
          busy={signingOut}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={onSignOut}
          onRestoreFocus={() => accountTrigger.current?.focus()}
        />
      )}
    </SidebarMenu>
  );
}

function SignOutDialog({
  name,
  busy,
  onCancel,
  onConfirm,
  onRestoreFocus,
}: {
  name: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  onRestoreFocus: () => void;
}) {
  const ui = useUiText();
  const cancel = useRef<HTMLButtonElement>(null);

  return (
    <Dialog.Root open onOpenChange={open => {if (!open && !busy) onCancel();}}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/50" />
        <Dialog.Content
          onOpenAutoFocus={event => {event.preventDefault(); cancel.current?.focus();}}
          onCloseAutoFocus={event => {event.preventDefault(); onRestoreFocus();}}
          onEscapeKeyDown={event => {if (busy) event.preventDefault();}}
          onInteractOutside={event => {if (busy) event.preventDefault();}}
          className="fixed left-1/2 top-1/2 z-[101] max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-border bg-card p-6 shadow-xl"
        >
          <Dialog.Title className="text-lg font-semibold">{ui("Sign out?")}</Dialog.Title>
          <Dialog.Description className="mt-2 break-words text-sm text-muted-foreground">
            {ui("You'll be signed out from this browser and any active browser extension sessions")}
            {name && name !== "Signed in" ? ` for ${name}` : ""}
            {ui(". You can sign back in any time.")}
          </Dialog.Description>
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <Button ref={cancel} variant="outline" onClick={onCancel} disabled={busy}>
              {ui("Stay signed in")}
            </Button>
            <Button variant="destructive" onClick={onConfirm} disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              <LogOut className="size-4" />
              {busy ? ui("Signing out\u2026") : ui("Sign out")}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

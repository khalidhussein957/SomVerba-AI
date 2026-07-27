"use client";

import { api } from "@convex/_generated/api";
import { useAuthActions } from "@convex-dev/auth/react";
import { useMutation, useQuery } from "convex/react";
import { LogOut, Menu, ShieldCheck, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { adminNav, userNav } from "@/lib/nav-items";
import { WorkspaceSwitcher } from "@/components/nav/workspace-switcher";

type Props = {
  section: "user" | "admin";
};

export function AppSidebar({ section }: Props) {
  const items = section === "admin" ? adminNav : userNav;
  const pathname = usePathname();
  const router = useRouter();
  const { signOut } = useAuthActions();
  const user = useQuery(api.users.currentUser);
  const isAdmin = useQuery(api.admin.isCurrentUserAdmin);
  const revokeAllExtensionTokens = useMutation(
    api.extension.revokeAllForCurrentUser,
  );
  const [signingOut, setSigningOut] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const closeMobile = () => setMobileOpen(false);

  // Lock body scroll while drawer is open on mobile.
  useEffect(() => {
    if (typeof document === "undefined") return;
    document.body.style.overflow = mobileOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [mobileOpen]);

  const onSignOut = async () => {
    setSigningOut(true);
    try {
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

  const homeHref = section === "admin" ? "/admin" : "/dashboard";
  const oppositeHref =
    section === "admin" ? "/dashboard?stay=1" : "/admin";
  const oppositeLabel = section === "admin" ? "Writer view" : "Admin";

  return (
    <>
      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-sidebar-border bg-background/85 px-4 backdrop-blur-xl lg:hidden">
        <Link href={homeHref} className="flex items-center gap-2">
          <Image
            src="/logo.png"
            alt="SomVerba"
            width={36}
            height={36}
            className="size-9 rounded-lg object-cover"
          />
          <span className="text-sm font-semibold tracking-tight">
            SomVerba <span className="font-normal text-primary">AI</span>
          </span>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen((v) => !v)}
          aria-label={mobileOpen ? "Close menu" : "Open menu"}
          className="inline-flex size-9 items-center justify-center rounded-lg border border-border bg-background text-foreground"
        >
          {mobileOpen ? <X className="size-4" /> : <Menu className="size-4" />}
        </button>
      </header>

      {/* Backdrop */}
      {mobileOpen && (
        <button
          type="button"
          aria-label="Close menu"
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-30 bg-foreground/40 backdrop-blur-sm lg:hidden"
        />
      )}

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-transform lg:sticky lg:top-0 lg:h-svh lg:translate-x-0",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex h-16 items-center gap-2 border-b border-sidebar-border px-5">
          <Link
            href={homeHref}
            className="flex items-center gap-2 text-sm font-semibold tracking-tight text-sidebar-foreground"
          >
            <Image
              src="/logo.png"
              alt="SomVerba"
              width={40}
              height={40}
              className="size-10 rounded-lg object-cover"
            />
            <span className="text-base">
              SomVerba <span className="font-normal text-primary">AI</span>
            </span>
          </Link>
        </div>

        {section === "user" && <WorkspaceSwitcher />}

        <div className="px-5 pt-5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
            {section === "admin" ? "Admin platform" : "User platform"}
          </p>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-3">
          <ul className="grid gap-0.5">
            {items.map((item) => {
              const active =
                item.href === homeHref
                  ? pathname === item.href
                  : pathname === item.href ||
                    pathname?.startsWith(`${item.href}/`);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={closeMobile}
                    className={cn(
                      "group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition",
                      active
                        ? "bg-sidebar-primary text-sidebar-primary-foreground shadow-sm"
                        : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                    )}
                  >
                    <item.icon
                      className={cn(
                        "size-4 shrink-0",
                        active
                          ? "text-sidebar-primary-foreground"
                          : "text-muted-foreground group-hover:text-sidebar-accent-foreground",
                      )}
                    />
                    <span className="truncate">{item.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="border-t border-sidebar-border p-4">
          {isAdmin && (
            <Link
              href={oppositeHref}
              onClick={closeMobile}
              className="mb-3 flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-xs font-semibold text-primary hover:bg-primary/15"
            >
              <ShieldCheck className="size-4" />
              Switch to {oppositeLabel}
            </Link>
          )}
          <div className="flex items-center gap-3 rounded-lg bg-background/60 p-2">
            <div className="grid size-9 place-items-center rounded-full bg-primary/15 text-sm font-semibold text-primary">
              {(user?.name?.[0] ?? user?.email?.[0] ?? "?").toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-foreground">
                {user?.name ?? "Signed in"}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {user?.email ?? ""}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onSignOut}
              disabled={signingOut}
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut className="size-4" />
            </Button>
          </div>
        </div>
      </aside>
    </>
  );
}

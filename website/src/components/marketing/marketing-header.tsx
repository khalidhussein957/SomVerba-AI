"use client";

import { Menu, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { scrollToTop } from "@/lib/scroll";

type Link = { label: string; href: string };

const links: Link[] = [
  { label: "Product", href: "/#product" },
  { label: "Research", href: "/#research" },
  { label: "Extension", href: "/extension" },
  { label: "Pricing", href: "/#pricing" },
  { label: "About", href: "/about" },
  { label: "Contact", href: "/contact" },
];

function Brand({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const onClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    onNavigate?.();
    if (pathname === "/") {
      event.preventDefault();
      scrollToTop();
    }
  };
  return (
    <Link
      href="/"
      onClick={onClick}
      className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground"
    >
      <Image
        src="/logo.png"
        alt="SomVerba"
        width={52}
        height={52}
        priority
        className="size-12 rounded-xl object-cover"
      />
      <span className="text-base">
        SomVerba <span className="font-normal text-primary">AI</span>
      </span>
    </Link>
  );
}

export function MarketingHeader() {
  const [open, setOpen] = useState(false);

  return (
    <header className="sticky top-0 z-50 w-full border-b border-border bg-background/85 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-5 sm:gap-6 sm:px-6 lg:px-8">
        <Brand />
        <nav className="hidden flex-1 items-center justify-center gap-1 lg:flex">
          {links.map(({ label, href }) => (
            <Link
              key={label}
              href={href}
              className="rounded-md px-2.5 py-1.5 text-[13px] font-medium text-muted-foreground transition hover:text-foreground"
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="ms-auto hidden items-center gap-2 lg:flex">
          <Link
            href="/auth/sign-in"
            className="rounded-md px-3 py-2 text-[13px] font-medium text-muted-foreground transition hover:text-foreground"
          >
            Log in
          </Link>
          <Link
            href="/auth/sign-up"
            className="rounded-md bg-primary px-3.5 py-2 text-[13px] font-semibold text-primary-foreground shadow-sm shadow-primary/20 transition hover:opacity-90"
          >
            Start writing
          </Link>
        </div>
        <button
          type="button"
          aria-label="Open navigation"
          className="ms-auto rounded-md p-2 text-muted-foreground transition hover:bg-muted hover:text-foreground lg:hidden"
          onClick={() => setOpen(true)}
        >
          <Menu className="size-5" />
        </button>
      </div>
      {open && (
        <div
          className="fixed inset-0 z-50 bg-foreground/20 lg:hidden"
          onClick={() => setOpen(false)}
        >
          <aside
            className="absolute right-0 top-0 flex h-dvh w-[85vw] max-w-xs flex-col bg-card shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex h-16 items-center justify-between border-b border-border px-5">
              <Brand onNavigate={() => setOpen(false)} />
              <button
                type="button"
                aria-label="Close navigation"
                className="rounded-md p-2 text-muted-foreground hover:bg-muted"
                onClick={() => setOpen(false)}
              >
                <X className="size-5" />
              </button>
            </div>
            <nav className="flex flex-1 flex-col gap-1 overflow-y-auto p-4">
              {links.map(({ label, href }) => (
                <Link
                  key={label}
                  href={href}
                  onClick={() => setOpen(false)}
                  className="rounded-lg px-3 py-3 text-sm font-medium text-secondary-foreground hover:bg-muted"
                >
                  {label}
                </Link>
              ))}
            </nav>
            <div className="grid gap-2 border-t border-border p-4">
              <Link
                href="/auth/sign-up"
                className="rounded-md bg-primary px-4 py-3 text-center text-sm font-semibold text-primary-foreground"
                onClick={() => setOpen(false)}
              >
                Start writing
              </Link>
              <Link
                href="/auth/sign-in"
                className="rounded-md border border-border bg-card px-4 py-3 text-center text-sm font-semibold text-secondary-foreground"
                onClick={() => setOpen(false)}
              >
                Log in
              </Link>
            </div>
          </aside>
        </div>
      )}
    </header>
  );
}

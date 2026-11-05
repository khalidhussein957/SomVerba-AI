"use client";

import {useEffect, useState, type MouseEvent} from "react";
import Image from "next/image";
import {Menu} from "lucide-react";
import {toast} from "sonner";
import {Link, usePathname} from "@/i18n/navigation";
import {useUiText} from "@/i18n/use-ui-text";
import {LanguageSwitcher} from "@/i18n/language-switcher";
import {Sheet, SheetContent, SheetTitle, SheetTrigger} from "@/components/ui/sheet";
import {saveLandingDraft} from "@/lib/landing-draft";
import {scrollToTop} from "@/lib/scroll";
import {usePostgresSession} from "@/lib/postgres/session";
import styles from "./marketing-header.module.css";

const links = [
  {label: "Features", href: "/#writing-tools"},
  {label: "How it works", href: "/#how-it-works"},
  {label: "Pricing", href: "/#pricing"},
  {label: "About", href: "/about"},
  {label: "Contact", href: "/contact"},
];
const secondaryLinks = [
  {label: "Extension", href: "/extension"},
];

function Brand({onNavigate}: {onNavigate?: () => void}) {
  const ui = useUiText();
  const pathname = usePathname();
  return (
    <Link href="/" className={styles.brand} aria-label={ui("SomVerba AI home")}
      onClick={event => {
        onNavigate?.();
        if (pathname === "/") {event.preventDefault(); scrollToTop();}
      }}>
      <span className={styles.logoMark}><Image src="/logo.png" alt="" width={64} height={64} priority /></span>
      <span>SomVerba<span className={styles.ai}> AI</span></span>
    </Link>
  );
}

export function MarketingHeader() {
  const ui = useUiText();
  const pathname = usePathname();
  const signedIn = !!usePostgresSession().data?.user;
  const destination = signedIn ? "/dashboard" : "/auth/sign-up";
  const actionLabel = signedIn ? "Dashboard" : "Get started";
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1100px)");
    const closeOnDesktop = () => {if (desktop.matches) setOpen(false);};
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

  function authNavigate(event: MouseEvent<HTMLAnchorElement>) {
    const draft = document.querySelector<HTMLTextAreaElement>("#research-prompt")?.value;
    if (draft && !saveLandingDraft(draft)) {
      event.preventDefault();
      toast.error(ui("Could not save your draft. Allow browser storage first."));
      return;
    }
    setOpen(false);
  }

  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <Brand />
        <nav className={styles.navigation} aria-label={ui("Main navigation")}>
          {links.map(({label, href}) => (
            <Link key={label} href={href} aria-current={pathname === href ? "page" : undefined}>{ui(label)}</Link>
          ))}
        </nav>
        <div className={styles.actions}>
          <div className={styles.language}><LanguageSwitcher /></div>
          {!signedIn && <Link href="/auth/sign-in" className={styles.signIn} onClick={authNavigate}>{ui("Sign in")}</Link>}
          <Link href={destination} className={styles.start} onClick={authNavigate}>{ui(actionLabel)}</Link>
        </div>
        <div className={styles.mobileActions}>
          <Link href={destination} className={styles.start} onClick={authNavigate}>{ui(actionLabel)}</Link>
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <button type="button" className={styles.menuButton} aria-label={ui("Open navigation")}><Menu size={22} aria-hidden /></button>
            </SheetTrigger>
            <SheetContent side="right" className={styles.mobilePanel} aria-describedby={undefined}>
              <SheetTitle className="sr-only">{ui("Main navigation")}</SheetTitle>
              <div className={styles.panelBrand}><Brand onNavigate={() => setOpen(false)} /></div>
              <nav className={styles.mobileNavigation} aria-label={ui("Main navigation")}>
                {links.map(({label, href}) => <Link key={label} href={href} onClick={() => setOpen(false)}>{ui(label)}</Link>)}
              </nav>
              <nav className={styles.secondary} aria-label={ui("More links")}>
                {secondaryLinks.map(({label, href}) => <Link key={label} href={href} onClick={() => setOpen(false)}>{ui(label)}</Link>)}
              </nav>
              <div className={styles.panelFooter}>
                <div className={styles.panelLanguage}><span>{ui("Language")}</span><LanguageSwitcher /></div>
                <Link href={destination} className={styles.start} onClick={authNavigate}>{ui(actionLabel)}</Link>
                {!signedIn && <Link href="/auth/sign-in" className={styles.panelSignIn} onClick={authNavigate}>{ui("Sign in")}</Link>}
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}

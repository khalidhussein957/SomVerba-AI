"use client";


import {useUiText} from "@/i18n/use-ui-text";
import { motion } from "motion/react";
import Image from "next/image";
import {Link as Link} from "@/i18n/navigation";
import {usePathname} from "@/i18n/navigation";

import type { ComponentProps, ReactNode } from "react";
import { scrollToTop } from "@/lib/scroll";
import {usePostgresSession} from "@/lib/postgres/session";

interface FooterLink {
  title: string;
  href: string;
  icon?: React.ComponentType<{ className?: string }>;
}

interface FooterSection {
  label: string;
  links: FooterLink[];
}

const footerLinks: FooterSection[] = [
  {
    label: "Product",
    links: [
      { title: "Features", href: "/#product" },
      { title: "Research", href: "/#research" },
      { title: "Extension", href: "/extension" },
      { title: "Pricing", href: "/#pricing" },
      { title: "FAQ", href: "/#faq" },
    ],
  },
  {
    label: "Company",
    links: [
      { title: "About", href: "/about" },
      { title: "Contact", href: "/contact" },
      { title: "Privacy", href: "/privacy" },
      { title: "Terms", href: "/terms" },
    ],
  },
  {
    label: "Resources",
    links: [
      { title: "Sign in", href: "/auth/sign-in" },
      { title: "Create account", href: "/auth/sign-up" },
      { title: "Connect extension", href: "/extension/connect" },
      { title: "Changelog", href: "#" },
    ],
  },
  {
    label: "Follow",
    links: [
      { title: "X", href: "#", icon: XIcon },
      { title: "GitHub", href: "#", icon: GithubIcon },
      { title: "LinkedIn", href: "#", icon: LinkedinIcon },
    ],
  },
];

export function Footer() {
  const ui = useUiText();
  const signedIn = !!usePostgresSession().data?.user;

  const pathname = usePathname();
  const onBrandClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (pathname === "/") {
      event.preventDefault();
      scrollToTop();
    }
  };

  return (
    <footer className="relative mx-auto flex w-full max-w-6xl flex-col items-center justify-center rounded-t-4xl border-t border-border bg-[radial-gradient(35%_128px_at_50%_0%,color-mix(in_oklab,var(--foreground)_6%,transparent),transparent)] px-6 py-12 md:rounded-t-6xl lg:py-16">
      {/* subtle top glow line */}
      <div
        aria-hidden
        className="absolute left-1/2 top-0 h-px w-1/3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/20 blur"
      />

      <div className="grid w-full gap-8 xl:grid-cols-3 xl:gap-8">
        <AnimatedContainer className="space-y-4">
          <Link
            href="/"
            onClick={onBrandClick}
            className="inline-flex items-center gap-3 text-base font-semibold text-foreground"
          >
            <Image
              src="/logo.png"
              alt={ui("SomVerba")}
              width={64}
              height={64}
              className="size-16 rounded-xl object-cover"
            />
            {ui("SomVerba ")}<span className="font-normal text-primary">{ui("AI")}</span>
          </Link>
          <p className="max-w-xs text-sm leading-6 text-muted-foreground">
            {ui("The intelligent writing workspace. Write clearly, research confidently, communicate what matters.")}</p>
          <p className="mt-8 text-sm text-muted-foreground md:mt-0">
            © {new Date().getFullYear()}{ui(" SomVerba AI. All rights reserved.")}</p>
        </AnimatedContainer>

        <div className="mt-10 grid grid-cols-2 gap-8 md:grid-cols-4 xl:col-span-2 xl:mt-0">
          {footerLinks.map((section, index) => (
            <AnimatedContainer key={section.label} delay={0.1 + index * 0.1}>
              <div className="mb-10 md:mb-0">
                <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-foreground">
                  {ui(section.label)}
                </h3>
                <ul className="mt-4 space-y-2 text-sm text-muted-foreground">
                  {section.links.filter(link => !signedIn || link.href !== "/auth/sign-up").map((link): FooterLink =>
                    signedIn && link.href === "/auth/sign-in" ? {title: "Dashboard", href: "/dashboard"} : link
                  ).map((link) => (
                    <li key={ui(link.title)}>
                      <Link
                        href={link.href}
                        className="inline-flex items-center transition-all duration-300 hover:text-foreground"
                      >
                        {link.icon && <link.icon className="me-1.5 size-4" />}
                        {ui(link.title)}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </AnimatedContainer>
          ))}
        </div>
      </div>
    </footer>
  );
}

type ViewAnimationProps = {
  delay?: number;
  className?: ComponentProps<typeof motion.div>["className"];
  children: ReactNode;
};

function AnimatedContainer({
  className,
  delay = 0.1,
  children,
}: ViewAnimationProps) {
  return (
    <motion.div
      initial={{ filter: "blur(4px)", translateY: -8, opacity: 0 }}
      whileInView={{ filter: "blur(0px)", translateY: 0, opacity: 1 }}
      viewport={{ once: true }}
      transition={{ delay, duration: 0.8 }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

// Inline social icons. lucide-react in this project doesn't ship brand
// marks, so we render them ourselves.

function XIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231 5.45-6.231Zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77Z" />
    </svg>
  );
}

function GithubIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 .5A11.5 11.5 0 0 0 .5 12a11.5 11.5 0 0 0 7.86 10.92c.58.11.79-.25.79-.55v-2.14c-3.2.7-3.87-1.36-3.87-1.36-.53-1.34-1.29-1.7-1.29-1.7-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.72-1.55-2.55-.29-5.24-1.27-5.24-5.66 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11 11 0 0 1 5.8 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.24 2.76.12 3.05.74.8 1.18 1.83 1.18 3.08 0 4.4-2.7 5.37-5.27 5.65.42.36.78 1.07.78 2.16v3.2c0 .3.2.66.8.55A11.5 11.5 0 0 0 23.5 12 11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  );
}

function LinkedinIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d="M20.45 20.45h-3.55v-5.57c0-1.33-.02-3.03-1.85-3.03-1.85 0-2.14 1.44-2.14 2.94v5.66H9.36V9h3.41v1.56h.05a3.74 3.74 0 0 1 3.37-1.85c3.6 0 4.26 2.37 4.26 5.45v6.29ZM5.34 7.43a2.06 2.06 0 1 1 0-4.12 2.06 2.06 0 0 1 0 4.12Zm1.78 13.02H3.56V9h3.56v11.45ZM22.22 0H1.77C.79 0 0 .77 0 1.73v20.53C0 23.22.79 24 1.77 24h20.45c.98 0 1.78-.78 1.78-1.74V1.73C24 .77 23.2 0 22.22 0Z" />
    </svg>
  );
}

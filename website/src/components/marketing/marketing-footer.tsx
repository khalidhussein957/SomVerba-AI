import Link from "next/link";

export function MarketingFooter() {
  return <footer className="border-t border-[#d6d3d1] bg-[#f5f5f4] px-5 py-10 dark:border-slate-800 dark:bg-slate-950 sm:px-8"><div className="mx-auto flex max-w-6xl flex-col justify-between gap-4 text-sm text-[#64748b] dark:text-slate-400 sm:flex-row"><Link href="/" className="font-semibold text-[#1e293b] dark:text-white">SomVerba AI</Link><div className="flex gap-5"><Link href="/about">About</Link><Link href="/contact">Contact</Link><Link href="/auth/sign-in">Log in</Link></div><span>© 2026 SomVerba AI</span></div></footer>;
}

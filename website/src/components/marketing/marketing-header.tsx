"use client";

import { Menu, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ThemeToggle } from "@/components/theme-toggle";

const links = [
  ["Product", "/#product"],
  ["Research", "/#research"],
  ["For writers", "/#for-writers"],
  ["Pricing", "/#pricing"],
  ["About", "/about"],
  ["Contact", "/contact"],
];

function Brand() {
  return <Link href="/" className="flex items-center gap-2 text-sm font-semibold tracking-tight text-[#1e293b] dark:text-slate-100"><span className="grid size-7 place-items-center rounded-md bg-[#6366f1] text-xs font-bold text-white">S</span>SomVerba <span className="font-normal text-[#6366f1]">AI</span></Link>;
}

export function MarketingHeader() {
  const [open, setOpen] = useState(false);

  return <header className="marketing-header sticky top-0 z-50 w-full border-b border-[#d6d3d1] bg-[#e7e5e4]/90 backdrop-blur-xl dark:border-slate-800 dark:bg-slate-950/90"><div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-5 sm:gap-6 sm:px-6 lg:px-8"><Brand /><nav className="hidden flex-1 items-center justify-center gap-1 lg:flex">{links.map(([label, href]) => <Link key={label} href={href} className="rounded-md px-2.5 py-1.5 text-[13px] font-medium text-[#64748b] hover:text-[#1e293b] dark:text-slate-400 dark:hover:text-white">{label}</Link>)}</nav><div className="ms-auto hidden items-center gap-3 lg:flex"><Link href="/auth/sign-in" className="text-[13px] font-medium text-[#64748b] hover:text-[#1e293b] dark:text-slate-400 dark:hover:text-white">Log in</Link><ThemeToggle /><Link href="/auth/sign-up" className="rounded-md bg-[#6366f1] px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-[#4f46e5]">Start writing</Link></div><button type="button" aria-label="Open navigation" className="ms-auto rounded-md p-2 text-[#64748b] hover:bg-[#d6d3d1] lg:hidden dark:text-slate-300 dark:hover:bg-slate-800" onClick={() => setOpen(true)}><Menu className="size-5" /></button></div>{open && <div className="fixed inset-0 z-50 bg-[#1e293b]/20 lg:hidden" onClick={() => setOpen(false)}><aside className="absolute right-0 top-0 flex h-dvh w-[85vw] max-w-xs flex-col bg-[#f5f5f4] shadow-2xl dark:bg-slate-900" onClick={(event) => event.stopPropagation()}><div className="flex h-14 items-center justify-between border-b border-[#d6d3d1] px-5 dark:border-slate-800"><Brand /><button type="button" aria-label="Close navigation" className="rounded-md p-2 text-[#64748b] hover:bg-[#e7e5e4] dark:text-slate-300 dark:hover:bg-slate-800" onClick={() => setOpen(false)}><X className="size-5" /></button></div><nav className="flex flex-1 flex-col gap-1 overflow-y-auto p-4">{links.map(([label, href]) => <Link key={label} href={href} onClick={() => setOpen(false)} className="rounded-lg px-3 py-3 text-sm font-medium text-[#475569] hover:bg-[#e7e5e4] dark:text-slate-300 dark:hover:bg-slate-800">{label}</Link>)}</nav><div className="grid gap-2 border-t border-[#d6d3d1] p-4 dark:border-slate-800"><ThemeToggle /><Link href="/auth/sign-up" className="rounded-md bg-[#6366f1] px-4 py-3 text-center text-sm font-semibold text-white" onClick={() => setOpen(false)}>Start writing</Link><Link href="/auth/sign-in" className="rounded-md border border-[#c9c6c3] bg-white px-4 py-3 text-center text-sm font-semibold text-[#475569] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200" onClick={() => setOpen(false)}>Log in</Link></div></aside></div>}</header>;
}

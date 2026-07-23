import { GalleryVerticalEnd, Sparkles } from "lucide-react";
import Link from "next/link";
import { ThemeToggle } from "@/components/theme-toggle";

type AuthShellProps = {
  children: React.ReactNode;
  title: string;
  description: string;
  alternateText: string;
  alternateLabel: string;
  alternateHref: string;
};

export function AuthShell({ children, title, description, alternateText, alternateLabel, alternateHref }: AuthShellProps) {
  return (
    <main className="grid min-h-svh bg-background lg:grid-cols-2">
      <section className="auth-text-panel relative hidden overflow-hidden bg-[#e7e5e4] text-[#1e293b] lg:block">
        <div className="auth-text-gradient absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(99,102,241,0.22),transparent_34%),linear-gradient(145deg,#e7e5e4,#d6d3d1)]" />
        <div className="auth-text-grid absolute inset-0 opacity-40 [background-image:linear-gradient(rgba(30,41,59,0.08)_1px,transparent_1px),linear-gradient(90deg,rgba(30,41,59,0.08)_1px,transparent_1px)] [background-size:48px_48px]" />
        <div className="relative flex h-full flex-col justify-between p-12 xl:p-16">
          <Link href="/" className="flex items-center gap-2 font-medium text-[#1e293b]"><span className="flex size-6 items-center justify-center rounded-md bg-[#6366f1] text-white"><GalleryVerticalEnd className="size-4" /></span>SomVerba AI</Link>
          <div className="max-w-lg">
            <Sparkles className="size-7 text-[#6366f1]" />
            <p className="mt-8 text-sm font-medium text-[#6b7280]">The intelligent writing workspace</p>
            <p className="mt-3 text-5xl font-semibold leading-[1.05] tracking-tight">Write better.<br />Think clearer.<br />Go further.</p>
            <p className="mt-6 max-w-md text-base leading-7 text-[#6b7280]">A calmer space for grammar, rewriting, research, and ideas that deserve to go somewhere.</p>
          </div>
          <p className="text-sm text-[#6b7280]">Your words stay yours.</p>
        </div>
      </section>
      <section className="relative flex flex-col gap-4 border-border p-6 md:p-10 lg:order-2 lg:border-l">
        <div className="absolute right-6 top-6 z-10"><ThemeToggle /></div>
        <div className="flex justify-center gap-2 md:justify-start lg:justify-end">
          <Link href="/" className="flex items-center gap-2 font-medium text-foreground lg:invisible">
            <span className="flex size-6 items-center justify-center rounded-md bg-primary text-primary-foreground"><GalleryVerticalEnd className="size-4" /></span>
            SomVerba AI
          </Link>
        </div>
        <div className="flex flex-1 items-center justify-center py-10">
          <div className="w-full max-w-sm">
            <div className="mb-8 space-y-2 text-center">
              <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
              <p className="text-balance text-sm text-muted-foreground">{description}</p>
            </div>
            {children}
            <p className="mt-6 text-center text-sm text-muted-foreground">{alternateText}{" "}<Link href={alternateHref} className="font-medium text-foreground underline underline-offset-4">{alternateLabel}</Link></p>
          </div>
        </div>
      </section>
    </main>
  );
}

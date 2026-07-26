import type { ReactNode } from "react";
import { AppSidebar } from "@/components/nav/app-sidebar";

type Props = {
  children: ReactNode;
  section: "user" | "admin";
};

export function AppShell({ children, section }: Props) {
  return (
    <div className="min-h-svh bg-background text-foreground lg:grid lg:grid-cols-[18rem_1fr]">
      <AppSidebar section={section} />
      <main className="min-w-0 px-5 py-8 sm:px-8 lg:py-10">{children}</main>
    </div>
  );
}

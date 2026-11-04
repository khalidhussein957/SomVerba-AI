"use client";

import {Link} from "@/i18n/navigation";
import {useUiText} from "@/i18n/use-ui-text";
import {cn} from "@/lib/utils";

export function LibraryNavigation({active}: {active: "library" | "citations"}) {
  const ui = useUiText();
  return (
    <nav aria-label={ui("Research navigation")} className="flex gap-6 border-b border-border text-sm">
      {([{id: "library", label: "Library"}, {id: "citations", label: "Citations"}] as const).map(({id, label}) => (
        <Link key={id} href={`/dashboard/${id}`} aria-current={active === id ? "page" : undefined}
          className={cn("inline-flex min-h-11 items-center border-b-2 px-1 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring", active === id ? "border-primary font-semibold text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
          {ui(label)}
        </Link>
      ))}
    </nav>
  );
}

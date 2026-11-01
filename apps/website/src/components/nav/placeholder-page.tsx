import {useUiText} from "@/i18n/use-ui-text";
import type { ReactNode } from "react";
import { Sparkles } from "lucide-react";

type Props = {
  eyebrow: string;
  title: string;
  description: string;
  children?: ReactNode;
};

export function PlaceholderPage({
  eyebrow,
  title,
  description,
  children,
}: Props) {
  const ui = useUiText();

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          {eyebrow}
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          {title}
        </h1>
        <p className="mt-3 max-w-xl text-sm leading-6 text-muted-foreground sm:text-base sm:leading-7">
          {description}
        </p>
      </header>

      <div className="rounded-2xl border border-dashed border-border bg-muted/40 p-10 text-center">
        <div className="mx-auto grid size-12 place-items-center rounded-full bg-primary/10 text-primary">
          <Sparkles className="size-5" />
        </div>
        <p className="mt-4 font-semibold text-foreground">{ui("Coming soon")}</p>
        <p className="mt-2 text-sm text-muted-foreground">
          {ui("This module is on the roadmap. You'll see it here as soon as it ships.")}</p>
      </div>

      {children}
    </div>
  );
}

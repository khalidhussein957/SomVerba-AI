import {useUiText} from "@/i18n/use-ui-text";
import { Sparkles } from "lucide-react";

export function WorkspacePreview() {
  const ui = useUiText();

  return (
    <div className="relative mx-auto max-w-5xl rounded-2xl border border-border bg-card p-2 shadow-2xl shadow-foreground/10 sm:p-3">
      <div className="flex items-center justify-between rounded-t-xl border-b border-border bg-card px-4 py-3">
        <div className="flex gap-1.5">
          <span className="size-2.5 rounded-full bg-red-300" />
          <span className="size-2.5 rounded-full bg-amber-300" />
          <span className="size-2.5 rounded-full bg-emerald-300" />
        </div>
        <p className="text-xs font-medium text-muted-foreground">{ui("My research paper")}</p>
        <span className="text-xs text-muted-foreground">•••</span>
      </div>
      <div className="grid min-h-[22rem] grid-cols-1 bg-card sm:grid-cols-[0.9fr_1.1fr]">
        <aside className="hidden border-r border-border bg-muted p-5 sm:block">
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
            {ui("Workspace")}</p>
          <div className="mt-6 space-y-2 text-xs">
            <div className="rounded-lg bg-accent px-3 py-2 font-semibold text-accent-foreground">
              {ui("My research paper")}</div>
            <div className="px-3 py-2 text-muted-foreground">{ui("Essay ideas")}</div>
            <div className="px-3 py-2 text-muted-foreground">{ui("Saved sources")}</div>
          </div>
        </aside>
        <div className="p-6 sm:p-8">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-muted-foreground">{ui("Introduction")}</p>
            <span className="rounded-full bg-accent px-2.5 py-1 text-[10px] font-semibold text-accent-foreground">
              {ui("AI is ready")}</span>
          </div>
          <h3 className="mt-5 text-xl font-semibold tracking-tight text-foreground">
            {ui("Climate change and education")}</h3>
          <p className="mt-5 text-sm leading-7 text-secondary-foreground">
            {ui("Climate change is one of the most important challenges facing the world today. Its effects reach every part of society, including how students learn and prepare for the future.")}</p>
          <div className="mt-6 rounded-xl border border-primary/20 bg-accent/50 p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-accent-foreground">
              <Sparkles className="size-3.5" />{ui(" SomVerba suggestion")}</div>
            <p className="mt-2 text-xs leading-5 text-secondary-foreground">
              {ui("This paragraph could more clearly explain the connection between climate change and education.")}</p>
            <div className="mt-3 flex gap-2">
              <button className="rounded-md bg-primary px-2.5 py-1.5 text-[10px] font-semibold text-primary-foreground">
                {ui("Accept suggestion")}</button>
              <button className="rounded-md border border-primary/30 bg-card px-2.5 py-1.5 text-[10px] font-semibold text-primary">
                {ui("Dismiss")}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

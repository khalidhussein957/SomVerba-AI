import { useUiText } from "@/i18n/use-ui-text";
import { Link } from "@/i18n/navigation";

export default function HelpPage() {
  const ui = useUiText();
  const guides = [
    [
      "Write a draft",
      "Use New to create a document or academic project. Documents holds your drafts; Projects keeps research questions, requirements, and chapters together.",
      "/dashboard/documents",
      "Open documents",
    ],
    [
      "Build your library",
      "Upload a text-based PDF or DOCX report, or import RIS/BibTeX references. Check processing status and source details before using them.",
      "/dashboard/library",
      "Open Library",
    ],
    [
      "Find and cite research",
      "Search academic providers in Find papers and save useful results. Library links to Citations, where you can format references and check missing citations.",
      "/dashboard/find-papers",
      "Find papers",
    ],
    [
      "Review with AI and collaborators",
      "Ask AI Chat about your writing, or check grammar in a document. Share a draft and use comments to discuss specific passages. Review suggestions before applying them.",
      "/dashboard/ai-assistant",
      "Open AI Chat",
    ],
  ];
  const shortcuts = [
    ["Ctrl / ⌘ + B", "Toggle the sidebar outside text fields"],
    ["Ctrl / ⌘ + F", "Find and replace when the editor is focused"],
    ["Ctrl / ⌘ + \\", "Toggle the suggestions panel in the editor"],
    ["Ctrl / ⌘ + Shift + F", "Toggle editor focus mode"],
    ["Escape", "Exit editor focus mode"],
  ];
  return (
    <div className="mx-auto max-w-3xl space-y-12">
      <header>
        <h1 className="text-3xl font-semibold">{ui("Help & shortcuts")}</h1>
        <p className="mt-3 text-muted-foreground">
          {ui("A short guide to writing, research, and review in SomVerba.")}
        </p>
      </header>
      <section aria-labelledby="help-start">
        <h2 id="help-start" className="text-xl font-semibold">
          {ui("Getting started")}
        </h2>
        <div className="mt-5 divide-y divide-border">
          {guides.map(([title, body, href, label]) => (
            <article key={title} className="py-6 first:pt-0">
              <h3 className="font-semibold">{ui(title)}</h3>
              <p className="mt-2 text-sm leading-7 text-muted-foreground">
                {ui(body)}
              </p>
              <Link
                href={href}
                className="mt-3 inline-block text-sm text-primary underline underline-offset-4"
              >
                {ui(label)}
              </Link>
            </article>
          ))}
        </div>
      </section>
      <section
        id="ai-usage"
        className="scroll-mt-20 border-t border-border pt-8"
      >
        <h2 className="text-xl font-semibold">
          {ui("AI allowance and credits")}
        </h2>
        <p className="mt-3 text-sm leading-7 text-muted-foreground">
          {ui(
            "The sidebar identifies the plan and remaining actions for the current view. AI Chat uses your personal plan. Document and project tools in Team workspaces use the shared Team allowance. Prepaid credits are used after monthly allowances and are charged by action and tier, not by a fixed token conversion.",
          )}
        </p>
        <Link
          className="mt-3 inline-block text-sm text-primary underline underline-offset-4"
          href="/dashboard/subscription"
        >
          {ui("Plans & billing")}
        </Link>
        <Link href="/dashboard/usage" className="ml-4 inline-flex min-h-11 items-center text-sm text-primary underline underline-offset-4">{ui("Usage")}</Link>
      </section>
      <section
        id="shortcuts"
        className="scroll-mt-20 border-t border-border pt-8"
      >
        <h2 className="text-xl font-semibold">{ui("Keyboard shortcuts")}</h2>
        <dl className="mt-4 divide-y divide-border">
          {shortcuts.map(([keys, description]) => (
            <div
              key={keys}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <dt className="text-sm">{ui(description)}</dt>
              <dd>
                <kbd className="rounded border border-border px-2 py-1 text-xs">
                  {keys}
                </kbd>
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="border-t border-border pt-8">
        <h2 className="text-xl font-semibold">{ui("Need more help?")}</h2>
        <p className="mt-3 text-sm text-muted-foreground">
          {ui(
            "Contact us with a question or feedback. Review your message before sending it from your email app.",
          )}
        </p>
        <Link
          href="/contact"
          className="mt-3 inline-block text-sm text-primary underline underline-offset-4"
        >
          {ui("Contact support")}
        </Link>
      </section>
    </div>
  );
}

"use client";

import {useAccountQuery} from "@/lib/postgres/account-client";
import type {Personalization} from "@somverba/shared/personalization";
import { useUiText } from "@/i18n/use-ui-text";
import { api, useQuery, useMutation } from "@/lib/postgres/editor-api";
import { useResolvedWorkspace } from "@/components/nav/workspace-switcher";
import { useAdminAccess } from "@/lib/postgres/session";
import { FileText, Loader2, Plus, ArrowUpRight, MessageSquare, Search, Upload, Quote } from "lucide-react";
import { Link as Link } from "@/i18n/navigation";
import { useRouter } from "@/i18n/navigation";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {useLocale} from "next-intl";
import styles from "@/components/dashboard/workspace.module.css";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/utils";

export default function DashboardPage() {
  const ui = useUiText();
  const locale = useLocale();
  const preferences = useAccountQuery<Personalization | null>("writing", {throwOnError: false}).data;
  const workHeadings: Record<string, string> = {assignment: "Your assignment workspace", "research-paper": "Your research workspace", thesis: "Your thesis workspace", proposal: "Your proposal workspace"};
  const shortcuts = [
    {key: "writing", label: "Ask AI", href: "/dashboard/ai-assistant", icon: MessageSquare},
    {key: "papers", label: "Find papers", href: "/dashboard/find-papers", icon: Search},
    {key: "sources", label: "Upload a source", href: "/dashboard/library#upload-source", icon: Upload},
    ...(preferences?.helpWith?.includes("citations") ? [{key: "citations", label: "Citations", href: "/dashboard/citations", icon: Quote}] : []),
  ].sort((a, b) => Number(preferences?.helpWith?.includes(b.key as "writing" | "papers" | "citations")) - Number(preferences?.helpWith?.includes(a.key as "writing" | "papers" | "citations")));

  const router = useRouter();
  const searchParams = useSearchParams();
  const isAdmin = useAdminAccess().data?.isAdmin;
  const workspace = useResolvedWorkspace();
  const page = useQuery(
    api.documents.listForWorkspace,
    workspace
      ? {
          workspaceId: workspace._id,
          activeOnly: true,
          paginationOpts: { cursor: null, numItems: 8 },
        }
      : "skip",
  );
  const documents = page?.page;
  const createDoc = useMutation(api.documents.create);
  const activeWorkspaceId = workspace?._id;
  const [creating, setCreating] = useState(false);
  const redirectedRef = useRef(false);

  // Admins arriving here via OAuth (or bookmarks) get pushed to /admin
  // once, matching the password sign-in flow. The `stay=1` param on the
  // "Dashboard" pill in /admin's header suppresses the redirect so admins
  // can look at the writer dashboard without being bounced back.
  useEffect(() => {
    if (
      isAdmin === true &&
      !redirectedRef.current &&
      searchParams.get("stay") !== "1"
    ) {
      redirectedRef.current = true;
      router.replace("/admin");
    }
  }, [isAdmin, router, searchParams]);

  const onCreate = async () => {
    if (!workspace || workspace.role === "viewer" || creating) return;
    setCreating(true);
    try {
      const id = await createDoc(
        activeWorkspaceId ? { workspaceId: activeWorkspaceId } : {},
      );
      router.push(`/dashboard/documents/${id}`);
    } catch (err) {
      toast.error(errorMessage(err, "Could not create."));
      setCreating(false);
    }
  };

  return (
    <div className={styles.home}>
      <header className={styles.welcome}>
        <h1>{ui(workHeadings[preferences?.primaryWork ?? ""] ?? "What are you working on?")}</h1>
        <p>{ui("Start with an idea, or pick up where you left off.")}</p>
      </header>
      <section aria-label={ui("Start working")} className={styles.actions}>
        <Button aria-label={ui("New document")} className={styles.newDocument} onClick={onCreate} disabled={creating || !workspace || workspace.role === "viewer"}>
          {creating ? <Loader2 className="size-5 animate-spin"/> : <Plus className="size-5"/>}
          {ui("New document")}<span>{ui("Turn your idea into a draft")}</span>
        </Button>
        <div className={styles.shortcuts}>
          {shortcuts.map(action => {const viewerLibrary = action.key === "sources" && workspace?.role === "viewer"; const Icon = action.icon; return <Link key={action.key} href={viewerLibrary ? "/dashboard/library" : action.href}><Icon/>{ui(viewerLibrary ? "Open library" : action.label)}<ArrowUpRight/></Link>;})}
        </div>
      </section>
      {workspace?.role === "viewer" && <p className={styles.viewerNote}>{ui("You have view-only access to this workspace. Ask an admin for editing access.")}</p>}
      <section className={styles.recent}>
        <div className={styles.sectionHeading}><h2>{ui("Recent documents")}</h2><Link href="/dashboard/documents">{ui("View all documents")} <ArrowUpRight className="size-4"/></Link></div>
          {documents === undefined && (
            <div className="rounded-2xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
              {ui("Loading documents…")}
            </div>
          )}

          {documents && documents.length === 0 && (
            <div className="rounded-2xl border border-dashed border-border bg-muted/40 p-10 text-center">
              <FileText className="mx-auto size-8 text-muted-foreground" />
              <p className="mt-4 font-semibold">{ui("No documents yet")}</p>
              <p className="mt-2 text-sm text-muted-foreground">
                {ui(
                  workspace?.role === "viewer" ? "Documents shared with this workspace will appear here." : "Create your first draft and SomVerba will help you shape it.",
                )}
              </p>
              {workspace?.role !== "viewer" && <Button
                className="mt-6"
                onClick={onCreate}
                disabled={creating || !workspace}
              >
                <Plus className="size-4" />
                {ui(" Create a document")}
              </Button>}
            </div>
          )}

          {documents && documents.length > 0 && (
            <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
              {documents.map((doc) => (
                <li key={doc._id}>
                  <Link
                    href={`/dashboard/documents/${doc._id}`}
                    className="flex items-center justify-between px-5 py-4 transition hover:bg-muted"
                  >
                    <div className="flex items-center gap-3">
                      <span className="grid size-9 place-items-center rounded-lg bg-accent text-accent-foreground">
                        <FileText className="size-4" />
                      </span>
                      <div>
                        <p className="font-medium text-foreground">
                          {doc.title || ui("Untitled")}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {ui("Updated ")}
                          {new Intl.DateTimeFormat(locale, {month: "short", day: "numeric", year: "numeric"}).format(doc.updatedAt)}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {ui("Open →")}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
      </section>
      <div className={`${styles.planLink} flex flex-wrap gap-4`}><Link href="/dashboard/subscription">{ui("Plans & billing")} <ArrowUpRight className="size-4"/></Link><Link href="/dashboard/usage">{ui("Usage")} <ArrowUpRight className="size-4"/></Link></div>
    </div>
  );
}

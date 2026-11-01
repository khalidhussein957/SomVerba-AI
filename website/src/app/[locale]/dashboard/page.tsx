"use client";

import {useAccountQuery} from "@/lib/postgres/account-client";
import {PERSONALIZATION_HELP, type Personalization} from "@somverba/shared/personalization";
import { useUiText } from "@/i18n/use-ui-text";
import { api, useQuery, useMutation } from "@/lib/postgres/editor-api";
import { useResolvedWorkspace } from "@/components/nav/workspace-switcher";
import { usePostgresSession, useAdminAccess } from "@/lib/postgres/session";
import { FileText, Loader2, Plus } from "lucide-react";
import { Link as Link } from "@/i18n/navigation";
import { useRouter } from "@/i18n/navigation";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { UsageCard } from "@/components/dashboard/usage-card";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/utils";

export default function DashboardPage() {
  const ui = useUiText();
  const preferences = useAccountQuery<Personalization|null>("writing", {throwOnError:false}).data;
  const workHeadings: Record<string,string> = {assignment:"Your assignment workspace", "research-paper":"Your research workspace", thesis:"Your thesis workspace", proposal:"Your proposal workspace"};
  const workHeading = workHeadings[preferences?.primaryWork ?? ""];
  const destinations: Record<string,string> = {papers:"/dashboard/find-papers", outline:"/dashboard/ai-assistant", writing:"/dashboard/ai-assistant", language:"/dashboard/ai-assistant", citations:"/dashboard/citations"};

  const router = useRouter();
  const searchParams = useSearchParams();
  const user = usePostgresSession().data?.user;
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
    <div className="grid gap-8">
      <section>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          {ui("Welcome back")}
        </p>
        <h1 className="mt-3 text-4xl font-semibold tracking-tight sm:text-5xl">
          {workHeading ? ui(workHeading) : user === undefined
            ? ui("Loading your workspace…")
            : user?.name
              ? `Hello, ${user.name}.`
              : ui("Your workspace is ready.")}
        </h1>
        <p className="mt-3 max-w-xl text-base leading-7 text-muted-foreground">
          {ui(
            "Start a new document, pick up a recent draft, or check how much AI you have left this month.",
          )}
        </p>
      </section>

      {!!preferences?.helpWith?.length && <nav aria-label={ui("What would you like help with?")} className="flex flex-wrap gap-3">
        {PERSONALIZATION_HELP.filter(option=>preferences.helpWith?.includes(option.value)).map(option=><Link key={option.value} href={destinations[option.value]} className="inline-flex min-h-11 items-center rounded-lg border border-border bg-card px-4 text-sm font-medium hover:bg-muted">{ui(option.label)}</Link>)}
      </nav>}
      <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        <section>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold">{ui("Documents")}</h2>
            <Button
              onClick={onCreate}
              disabled={creating || !workspace || workspace.role === "viewer"}
            >
              {creating ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Plus className="size-4" />
              )}
              {ui("New document")}
            </Button>
          </div>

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
                  "Create your first draft and SomVerba will help you shape it.",
                )}
              </p>
              <Button
                className="mt-6"
                onClick={onCreate}
                disabled={creating || !workspace || workspace.role === "viewer"}
              >
                <Plus className="size-4" />
                {ui(" Create a document")}
              </Button>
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
                          {doc.title || "Untitled"}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {ui("Updated ")}
                          {relativeTime(doc.updatedAt)}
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

        <aside className="grid gap-4">
          <UsageCard workspaceId={workspace?._id} />
        </aside>
      </div>
    </div>
  );
}

function relativeTime(ts: number): string {
  const diff = Date.now() - ts;
  const mins = Math.round(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  return new Date(ts).toLocaleDateString();
}

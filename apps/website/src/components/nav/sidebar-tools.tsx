"use client";
import { useEffect, useRef, useState } from "react";
import {useSearchParams} from 'next/navigation';
import { useQuery } from "@tanstack/react-query";
import {
  Plus,
  FileText,
  FolderKanban,
  MessageSquare,
  Upload,
  Loader2,
  Search,
  CheckCircle2,
  Circle,
  X,
  HelpCircle,
  Puzzle,
  ChevronDown,
} from "lucide-react";
import { Link, useRouter, usePathname } from "@/i18n/navigation";
import { useUiText } from "@/i18n/use-ui-text";
import { usePostgresSession } from "@/lib/postgres/session";
import { request } from "@/lib/postgres/client";
import { api, useMutation } from "@/lib/postgres/editor-api";
import { useCreateConversation } from "@/lib/postgres/ai-hooks";
import { useResolvedWorkspace } from "./workspace-switcher";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  useSidebar,
} from "@/components/ui/sidebar";
import { toast } from "sonner";

export function SidebarNewMenu() {
  const ui = useUiText(),
    workspace = useResolvedWorkspace(),
    router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();
  const createDocument = useMutation(api.documents.create),
    createChat = useCreateConversation();
  const [pending, setPending] = useState(false);
  const editable = !!workspace && workspace.role !== "viewer";
  const close = () => setOpenMobile(false);
  async function create(kind: "document" | "chat") {
    if (pending || (!editable && kind === "document")) return;
    setPending(true);
    try {
      const id =
        kind === "document"
          ? await createDocument({ workspaceId: workspace!._id })
          : await createChat({});
      close();
      router.push(
        kind === "document"
          ? `/dashboard/documents/${id}`
          : `/dashboard/ai-assistant?conversation=${encodeURIComponent(id)}`,
      );
    } catch {
      toast.error(ui("Could not create. Please try again."));
    } finally {
      setPending(false);
    }
  }
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              className="min-h-10 border border-primary/25 bg-primary/10 font-semibold text-sidebar-foreground hover:bg-primary/15"
              disabled={pending}
              tooltip={ui("New")}
            >
              {pending ? <Loader2 className="animate-spin" /> : <Plus />}
              <span>{ui("New")}</span>
              <ChevronDown className="ms-auto" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            side={isMobile ? "bottom" : "right"}
            sideOffset={8}
            className="w-64"
          >
            <DropdownMenuItem
              disabled={!editable || pending}
              onSelect={() => void create("document")}
            >
              <FileText />
              {ui("New document")}
            </DropdownMenuItem>
            <DropdownMenuItem asChild disabled={!editable}>
              <Link href="/dashboard/projects#new-project" onClick={close}>
                <FolderKanban />
                {ui("New academic project")}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={pending}
              onSelect={() => void create("chat")}
            >
              <MessageSquare />
              {ui("New AI conversation")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild disabled={!editable}>
              <Link href="/dashboard/library#upload-source" onClick={close}>
                <Upload />
                {ui("Upload a source")}
              </Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

type Document = {
  _id: string;
  title: string;
  archived: boolean;
  updatedAt: number;
};
export function SidebarDocuments() {
  const pathname = usePathname();
  const ui = useUiText(),
    workspace = useResolvedWorkspace(),
    user = usePostgresSession().data?.user.id;
  const { setOpenMobile } = useSidebar();
  const [query, setQuery] = useState(""),
    [search, setSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);
  const docs = useQuery({
    queryKey: ["postgres", user, "sidebar-documents", workspace?._id, search],
    enabled: !!user && !!workspace,
    queryFn: ({ signal }) =>
      request<{ page: Document[]; isDone: boolean }>(
        "editor/documents.listForWorkspace",
        {
          workspaceId: workspace!._id,
          search,
          activeOnly: true,
          paginationOpts: { cursor: null, numItems: 6 },
        },
        signal,
      ),
    refetchInterval: 10000,
  });
  return (
    <details
      className="mx-2 border-t border-sidebar-border pt-3 group-data-[collapsible=icon]:hidden"
      open={pathname.startsWith("/dashboard/documents") || !!query}
    >
      <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
        {ui("Recent documents")}
      </summary>
      <div className="mt-3 flex items-center gap-2 rounded-md border border-sidebar-border px-2">
        <Search size={13} className="shrink-0 text-muted-foreground" />
        <input
          className="min-w-0 w-full bg-transparent py-2 text-xs outline-none"
          aria-label={ui("Search documents")}
          placeholder={ui("Search documents")}
          value={query}
          maxLength={200}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {docs.isPending && (
        <p role="status" className="py-3 text-xs text-muted-foreground">
          {ui("Loading documents…")}
        </p>
      )}
      {docs.error && (
        <button
          type="button"
          className="py-3 text-left text-xs text-destructive"
          onClick={() => void docs.refetch()}
        >
          {ui("Could not load documents. Retry")}
        </button>
      )}
      {docs.data && docs.data.page.length === 0 && (
        <p className="py-3 text-xs text-muted-foreground">
          {ui(
            search
              ? "No matching documents."
              : "Your next draft will appear here.",
          )}
        </p>
      )}
      <ul className="my-2 space-y-1">
        {docs.data?.page.map((doc) => (
          <li key={doc._id}>
            <Link
              className="flex min-h-8 items-center gap-2 rounded-md px-1 text-xs hover:bg-sidebar-accent"
              href={`/dashboard/documents/${doc._id}`}
              onClick={() => setOpenMobile(false)}
            >
              <FileText size={13} className="shrink-0" />
              <span className="truncate">{doc.title}</span>
            </Link>
          </li>
        ))}
      </ul>
      <Link
        className="inline-flex py-1 text-xs text-primary hover:underline"
        href="/dashboard/documents"
        onClick={() => setOpenMobile(false)}
      >
        {ui("View all documents")}
      </Link>
    </details>
  );
}

type Setup = {
  document: boolean;
  source: boolean;
  chat: boolean;
  review: boolean;
};
export function SidebarSetup() {
  const ui = useUiText(),
    workspace = useResolvedWorkspace(),
    user = usePostgresSession().data?.user.id;
  const details = useRef<HTMLDetailsElement>(null);
  const setup = useQuery({
    queryKey: ["postgres", user, "onboarding", workspace?._id],
    enabled: !!user && !!workspace && workspace.role !== "viewer",
    queryFn: ({ signal }) =>
      request<Setup>(
        "workspace-ops",
        {
          operation: "onboarding.status",
          args: { workspaceId: workspace!._id },
        },
        signal,
      ),
    refetchInterval: 15000,
  });
  if (!setup.data || workspace?.role === "viewer") return null;
  const steps: [keyof Setup, string, string][] = [
    ["document", "Create a document", "/dashboard/documents"],
    ["source", "Save a research source", "/dashboard/library"],
    ["chat", "Send an AI chat message", "/dashboard/ai-assistant"],
    ["review", "Check grammar or leave a comment", "/dashboard/documents"],
  ];
  const done = steps.filter(([key]) => setup.data![key]).length;
  return (
    <details
      ref={details}
      className="rounded-lg border border-sidebar-border p-3 group-data-[collapsible=icon]:hidden"
    >
      <summary className="cursor-pointer text-xs font-medium">
        {ui(done === 4 ? "Setup complete" : "Finish setting up")}
        <span className="ms-2 font-normal text-muted-foreground">{done}/4</span>
      </summary>
      <p className="mt-3 text-[11px] leading-5 text-muted-foreground">
        {ui("Progress comes from your saved work and completed AI actions.")}
      </p>
      <ul className="mt-2 space-y-1">
        {steps.map(([key, label, href]) => (
          <li key={key}>
            <Link
              href={href}
              className="flex items-start gap-2 rounded px-1 py-2 text-xs hover:bg-sidebar-accent"
            >
              {setup.data![key] ? (
                <CheckCircle2 size={14} className="shrink-0 text-primary" />
              ) : (
                <Circle size={14} className="shrink-0 text-muted-foreground" />
              )}
              {ui(label)}
              <span className="sr-only">
                {setup.data![key] ? ui("Completed") : ui("Not completed")}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
        onClick={() => details.current?.removeAttribute("open")}
      >
        <X size={12} />
        {ui("Hide checklist")}
      </button>
    </details>
  );
}

export function SidebarAllowance() {
  const pathname = usePathname();
  const params=useSearchParams();
  const ui = useUiText(),
    workspace = useResolvedWorkspace(),
    user = usePostgresSession().data?.user.id;
  const billingWorkspace = pathname.startsWith("/dashboard/ai-assistant")
    ? undefined
    : pathname.startsWith('/dashboard/workspace/') && params.get('workspaceId')
      ? params.get('workspaceId')!
      : pathname==='/dashboard/usage'||pathname==='/dashboard/subscription'
        ? undefined : workspace?._id;
  const usage = useQuery({
    queryKey: ["postgres", user, "usage", billingWorkspace],
    enabled: !!user && !!workspace,
    queryFn: ({ signal }) =>
      request<{
        planKey: string;
        planName: string;
        smallCount: number;
        largeCount: number;
        smallQuota: number;
        largeQuota: number;
        credits: number;
      }>(
        `billing/usage${billingWorkspace ? "?workspaceId=" + encodeURIComponent(billingWorkspace) : ""}`,
        undefined,
        signal,
      ),
    refetchInterval: 15000,
  });
  if (usage.error)
    return (
      <Link
        href={billingWorkspace?`/dashboard/workspace/usage?workspaceId=${encodeURIComponent(billingWorkspace)}`:'/dashboard/usage'}
        className="px-2 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden"
      >
        {ui("View usage")}
      </Link>
    );
  if (!usage.data) return null;
  const data = usage.data;
  const href =
    billingWorkspace ? `/dashboard/workspace/usage?workspaceId=${encodeURIComponent(billingWorkspace)}` : '/dashboard/usage';
  return (
    <Link
      href={href}
      className="block rounded-lg border border-sidebar-border px-3 py-2.5 text-xs hover:bg-sidebar-accent group-data-[collapsible=icon]:hidden"
    >
      <div className="flex items-center justify-between gap-2">
        <strong>{data.planName}</strong>
        <span className="text-muted-foreground">{ui("This month")}</span>
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">
        {ui(data.planKey === "team" ? "Workspace plan" : "Personal plan")}
      </p>
      <dl className="mt-2 space-y-1 text-[11px]">
        <div className="flex justify-between">
          <dt>{ui("Standard remaining")}</dt>
          <dd>{Math.max(0, data.smallQuota - data.smallCount)}</dd>
        </div>
        <div className="flex justify-between">
          <dt>{ui("Premium remaining")}</dt>
          <dd>{Math.max(0, data.largeQuota - data.largeCount)}</dd>
        </div>
        <div className="flex justify-between">
          <dt>{ui("Prepaid credits")}</dt>
          <dd>{data.credits}</dd>
        </div>
      </dl>
    </Link>
  );
}

export function SidebarSupport() {
  const pathname = usePathname();
  const ui = useUiText();
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarMenu>
      {[
        {
          icon: HelpCircle,
          label: "Help & shortcuts",
          href: "/dashboard/help",
        },
        {
          icon: Puzzle,
          label: "Browser extension",
          href: "/dashboard/extension",
        },
      ].map(({ icon: Mark, label, href }) => {
        return (
          <SidebarMenuItem key={href}>
            <SidebarMenuButton
              asChild
              tooltip={ui(label)}
              isActive={pathname.startsWith(href)}
            >
              <Link href={href} onClick={() => setOpenMobile(false)}>
                <Mark />
                <span>{ui(label)}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        );
      })}
    </SidebarMenu>
  );
}

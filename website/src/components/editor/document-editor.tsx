"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useAction, useMutation, useQuery } from "convex/react";
import {
  Check,
  Loader2,
  RefreshCw,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedCallback } from "@/lib/debounce";

import Placeholder from "@tiptap/extension-placeholder";
import { EditorContent, useEditor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import StarterKit from "@tiptap/starter-kit";

type SaveStatus = "idle" | "saving" | "saved" | "error";

type RewriteIntent =
  | "improve"
  | "rewrite"
  | "fix"
  | "shorten"
  | "expand"
  | "tone"
  | "ask";

type Suggestion = {
  intent: RewriteIntent;
  original: string;
  rewritten: string;
  from: number;
  to: number;
} | null;

const quickActions: {
  intent: Exclude<RewriteIntent, "ask" | "tone">;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { intent: "improve", label: "Improve", icon: Sparkles },
  { intent: "fix", label: "Fix", icon: Check },
  { intent: "rewrite", label: "Rewrite", icon: RefreshCw },
  { intent: "shorten", label: "Shorten", icon: Wand2 },
];

export function DocumentEditor({ docId }: { docId: Id<"documents"> }) {
  const router = useRouter();
  const doc = useQuery(api.documents.get, { id: docId });
  const updateContent = useMutation(api.documents.updateContent);
  const remove = useMutation(api.documents.remove);
  const rewrite = useAction(api.ai.rewrite.run);

  const [title, setTitle] = useState("");
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [suggestion, setSuggestion] = useState<Suggestion>(null);
  const [aiLoading, setAiLoading] = useState<RewriteIntent | null>(null);
  const initialized = useRef(false);

  const editor = useEditor({
    extensions: [
      StarterKit,
      Placeholder.configure({
        placeholder: "Start writing…",
      }),
    ],
    content: undefined,
    // Tiptap 3 requires this flag for SSR-safe hydration.
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class:
          "prose prose-neutral dark:prose-invert max-w-none min-h-[60vh] focus:outline-none px-8 py-10 text-lg leading-8",
      },
    },
  });

  // Load document content into the editor once.
  useEffect(() => {
    if (!editor || !doc || initialized.current) return;
    initialized.current = true;
    setTitle(doc.title);
    try {
      const content = JSON.parse(doc.contentJson);
      editor.commands.setContent(content, { emitUpdate: false });
    } catch {
      editor.commands.setContent(
        { type: "doc", content: [{ type: "paragraph" }] },
        { emitUpdate: false },
      );
    }
  }, [editor, doc]);

  const persist = useCallback(
    async (patch: { title?: string; contentJson?: string }) => {
      try {
        setSaveStatus("saving");
        await updateContent({ id: docId, ...patch });
        setSaveStatus("saved");
      } catch (err) {
        setSaveStatus("error");
        toast.error(err instanceof Error ? err.message : "Save failed.");
      }
    },
    [docId, updateContent],
  );

  const debouncedSaveContent = useDebouncedCallback(
    (contentJson: string) => void persist({ contentJson }),
    800,
  );
  const debouncedSaveTitle = useDebouncedCallback(
    (nextTitle: string) => void persist({ title: nextTitle }),
    500,
  );

  useEffect(() => {
    if (!editor) return;
    const handler = () => {
      const json = JSON.stringify(editor.getJSON());
      debouncedSaveContent(json);
    };
    editor.on("update", handler);
    return () => {
      editor.off("update", handler);
    };
  }, [editor, debouncedSaveContent]);

  const onDelete = async () => {
    if (!window.confirm("Delete this document? This can't be undone.")) return;
    try {
      await remove({ id: docId });
      router.replace("/dashboard");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed.");
    }
  };

  const runAiOnSelection = async (intent: RewriteIntent) => {
    if (!editor) return;
    const { from, to } = editor.state.selection;
    if (from === to) {
      toast.error("Select some text first.");
      return;
    }
    const text = editor.state.doc.textBetween(from, to, "\n\n");
    if (!text.trim()) {
      toast.error("Select some text first.");
      return;
    }
    setAiLoading(intent);
    try {
      const res = await rewrite({ text, intent });
      setSuggestion({
        intent,
        original: text,
        rewritten: res.text,
        from,
        to,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "AI action failed.");
    } finally {
      setAiLoading(null);
    }
  };

  const acceptSuggestion = () => {
    if (!editor || !suggestion) return;
    editor
      .chain()
      .focus()
      .setTextSelection({ from: suggestion.from, to: suggestion.to })
      .insertContent(suggestion.rewritten)
      .run();
    setSuggestion(null);
  };

  if (doc === undefined) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading document…
      </div>
    );
  }
  if (doc === null) {
    return (
      <div className="rounded-2xl border border-border bg-card p-8 text-center">
        <p className="font-semibold">Document not found</p>
        <p className="mt-2 text-sm text-muted-foreground">
          It may have been deleted, or it belongs to another account.
        </p>
        <Link
          href="/dashboard"
          className="mt-6 inline-flex text-sm font-semibold text-primary hover:underline"
        >
          Back to dashboard
        </Link>
      </div>
    );
  }

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/dashboard"
          className="text-xs font-semibold text-muted-foreground hover:text-foreground"
        >
          ← All documents
        </Link>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <SaveIndicator status={saveStatus} />
          <Button variant="outline" size="sm" onClick={onDelete}>
            Delete
          </Button>
        </div>
      </div>

      <Input
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
          debouncedSaveTitle(e.target.value);
        }}
        placeholder="Untitled"
        className="h-14 rounded-none border-0 bg-transparent px-8 text-3xl font-semibold tracking-tight shadow-none focus-visible:ring-0"
      />

      <div className="relative overflow-hidden rounded-2xl border border-border bg-card">
        {editor && (
          <BubbleMenu
            editor={editor}
            className="flex items-center gap-1 rounded-xl border border-border bg-popover p-1 shadow-lg"
          >
            {quickActions.map(({ intent, label, icon: Icon }) => (
              <button
                key={intent}
                type="button"
                onClick={() => void runAiOnSelection(intent)}
                disabled={aiLoading !== null}
                className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted disabled:opacity-50"
              >
                {aiLoading === intent ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Icon className="size-3.5 text-primary" />
                )}
                {label}
              </button>
            ))}
          </BubbleMenu>
        )}
        <EditorContent editor={editor} />
      </div>

      {suggestion && (
        <SuggestionPanel
          suggestion={suggestion}
          onAccept={acceptSuggestion}
          onReject={() => setSuggestion(null)}
        />
      )}
    </div>
  );
}

function SaveIndicator({ status }: { status: SaveStatus }) {
  const map = {
    idle: { label: "Ready", tone: "text-muted-foreground" },
    saving: { label: "Saving…", tone: "text-muted-foreground" },
    saved: { label: "Saved", tone: "text-primary" },
    error: { label: "Save failed", tone: "text-destructive" },
  }[status];
  return (
    <span className={`font-medium ${map.tone}`}>
      {status === "saving" ? (
        <span className="inline-flex items-center gap-1.5">
          <Loader2 className="size-3 animate-spin" /> Saving…
        </span>
      ) : (
        map.label
      )}
    </span>
  );
}

function SuggestionPanel({
  suggestion,
  onAccept,
  onReject,
}: {
  suggestion: NonNullable<Suggestion>;
  onAccept: () => void;
  onReject: () => void;
}) {
  return (
    <div className="rounded-2xl border border-primary/30 bg-primary/5 p-5">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-primary">
        <Sparkles className="size-3.5" />
        Suggested {suggestion.intent}
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Original
          </p>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-secondary-foreground">
            {suggestion.original}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">
            Rewritten
          </p>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-foreground">
            {suggestion.rewritten}
          </p>
        </div>
      </div>
      <div className="mt-5 flex flex-wrap gap-2">
        <Button size="sm" onClick={onAccept}>
          <Check className="size-4" /> Accept
        </Button>
        <Button size="sm" variant="outline" onClick={onReject}>
          <X className="size-4" /> Reject
        </Button>
      </div>
    </div>
  );
}

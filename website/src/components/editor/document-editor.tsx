"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useAction, useMutation, useQuery } from "convex/react";
import {
  BookOpen,
  Check,
  Loader2,
  RefreshCw,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDebouncedCallback } from "@/lib/debounce";

import Placeholder from "@tiptap/extension-placeholder";
import { EditorContent, useEditor } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import StarterKit from "@tiptap/starter-kit";

type SaveStatus = "idle" | "saving" | "retrying" | "saved" | "error";
type GrammarCategory = "grammar" | "spelling" | "clarity" | "style" | "other";
type GrammarIssue = {
  original: string;
  suggestion: string;
  explanation: string;
  category: GrammarCategory;
};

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
  const checkGrammar = useAction(api.ai.grammar.check);

  const [title, setTitle] = useState("");
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [suggestion, setSuggestion] = useState<Suggestion>(null);
  const [aiLoading, setAiLoading] = useState<RewriteIntent | null>(null);
  const [grammarLoading, setGrammarLoading] = useState(false);
  const [grammarIssues, setGrammarIssues] = useState<GrammarIssue[] | null>(
    null,
  );
  const initialized = useRef(false);
  const lastCheckedTextRef = useRef<string>("");
  const grammarLoadingRef = useRef(false);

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

  const persist = useCallback(
    async (patch: { title?: string; contentJson?: string }) => {
      // 3-attempt retry with 500ms / 1s / 2s backoff. Only surface a
      // toast after all attempts have failed so a flakey network doesn't
      // spam the user.
      const backoffMs = [500, 1000, 2000];
      let lastError: unknown = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          setSaveStatus(attempt === 0 ? "saving" : "retrying");
          await updateContent({ id: docId, ...patch });
          setSaveStatus("saved");
          return;
        } catch (err) {
          lastError = err;
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, backoffMs[attempt]));
          }
        }
      }
      setSaveStatus("error");
      toast.error(
        lastError instanceof Error
          ? `Save failed after 3 attempts: ${lastError.message}`
          : "Save failed after 3 attempts.",
      );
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
      router.replace("/dashboard/documents");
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

  const runGrammarCheck = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      if (!editor) return;
      if (grammarLoadingRef.current) return;
      const text = editor.state.doc.textBetween(
        0,
        editor.state.doc.content.size,
        "\n\n",
      );
      if (text.trim().length < 5) {
        if (!opts.silent) {
          toast.error("Write a bit more before checking grammar.");
        }
        return;
      }
      if (text === lastCheckedTextRef.current) {
        if (!opts.silent) toast.success("Nothing new to check.");
        return;
      }
      grammarLoadingRef.current = true;
      setGrammarLoading(true);
      try {
        const res = await checkGrammar({ text });
        lastCheckedTextRef.current = text;
        setGrammarIssues(res.issues);
        if (!opts.silent) {
          if (res.issues.length === 0) {
            toast.success("Looks clean. No issues found.");
          } else {
            toast.success(
              `Found ${res.issues.length} issue${res.issues.length === 1 ? "" : "s"}.`,
            );
          }
        }
      } catch (err) {
        if (!opts.silent) {
          toast.error(
            err instanceof Error ? err.message : "Grammar check failed.",
          );
        }
      } finally {
        grammarLoadingRef.current = false;
        setGrammarLoading(false);
      }
    },
    [editor, checkGrammar],
  );

  // Real-time suggestions: fires 1.2s after the user stops typing,
  // covers grammar + spelling + clarity + style in a single pass.
  // Identical-text cache means a stalled cursor doesn't re-hit the API.
  const debouncedAutoCheck = useDebouncedCallback(
    () => void runGrammarCheck({ silent: true }),
    1200,
  );

  // Load document content into the editor once, then kick off the
  // first suggestion pass so the panel populates without waiting for
  // the first keystroke.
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
    debouncedAutoCheck();
  }, [editor, doc, debouncedAutoCheck]);
  useEffect(() => {
    if (!editor) return;
    const handler = () => debouncedAutoCheck();
    editor.on("update", handler);
    return () => {
      editor.off("update", handler);
    };
  }, [editor, debouncedAutoCheck]);


  const applyIssue = (issue: GrammarIssue) => {
    if (!editor) return;
    const text = editor.state.doc.textBetween(
      0,
      editor.state.doc.content.size,
      "\n\n",
    );
    const idx = text.indexOf(issue.original);
    if (idx < 0) {
      toast.error("Can't locate that text anymore. It may have been edited.");
      setGrammarIssues((prev) =>
        prev ? prev.filter((i) => i !== issue) : prev,
      );
      return;
    }
    // Text offsets map roughly to ProseMirror positions +1 for the doc
    // node; walk the doc to find the actual node range for accuracy.
    const from = findPositionForTextOffset(editor.state.doc, idx);
    const to = from + issue.original.length;
    editor
      .chain()
      .focus()
      .setTextSelection({ from, to })
      .insertContent(issue.suggestion)
      .run();
    setGrammarIssues((prev) => (prev ? prev.filter((i) => i !== issue) : prev));
  };

  const dismissIssue = (issue: GrammarIssue) => {
    setGrammarIssues((prev) => (prev ? prev.filter((i) => i !== issue) : prev));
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
          href="/dashboard/documents"
          className="mt-6 inline-flex text-sm font-semibold text-primary hover:underline"
        >
          Back to documents
        </Link>
      </div>
    );
  }

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/dashboard/documents"
          className="text-xs font-semibold text-muted-foreground hover:text-foreground"
        >
          ← All documents
        </Link>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <SaveIndicator status={saveStatus} />
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            {grammarLoading ? (
              <>
                <Loader2 className="size-3 animate-spin text-primary" />
                Suggesting…
              </>
            ) : (
              <>
                <BookOpen className="size-3 text-primary" />
                Live suggestions on
              </>
            )}
          </span>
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

      {grammarIssues && (
        <GrammarIssuesPanel
          issues={grammarIssues}
          onApply={applyIssue}
          onDismiss={dismissIssue}
          onClose={() => setGrammarIssues(null)}
        />
      )}
    </div>
  );
}

/**
 * Best-effort mapping from a raw text offset (returned by
 * doc.textBetween) to a ProseMirror position. Walks the doc's text
 * nodes and accumulates length. Not perfect for docs with hard breaks
 * that use "\n\n" as separator, but good enough for the common case.
 */
function findPositionForTextOffset(
  doc: import("@tiptap/pm/model").Node,
  targetOffset: number,
): number {
  let pos = 0;
  let running = 0;
  let found = -1;
  doc.descendants((node, nodePos) => {
    if (found >= 0) return false;
    if (node.isText) {
      const text = node.text ?? "";
      if (running + text.length >= targetOffset) {
        found = nodePos + (targetOffset - running);
        return false;
      }
      running += text.length;
    } else if (node.isBlock && running > 0 && nodePos > pos) {
      // Approximate block separator that textBetween joined with "\n\n"
      running += 2;
    }
    pos = nodePos;
    return true;
  });
  return found >= 0 ? found : 0;
}

function SaveIndicator({ status }: { status: SaveStatus }) {
  const map = {
    idle: { label: "Ready", tone: "text-muted-foreground" },
    saving: { label: "Saving…", tone: "text-muted-foreground" },
    retrying: { label: "Retrying…", tone: "text-muted-foreground" },
    saved: { label: "Saved", tone: "text-primary" },
    error: { label: "Save failed", tone: "text-destructive" },
  }[status];
  const spinning = status === "saving" || status === "retrying";
  return (
    <span className={`font-medium ${map.tone}`}>
      {spinning ? (
        <span className="inline-flex items-center gap-1.5">
          <Loader2 className="size-3 animate-spin" /> {map.label}
        </span>
      ) : (
        map.label
      )}
    </span>
  );
}

function GrammarIssuesPanel({
  issues,
  onApply,
  onDismiss,
  onClose,
}: {
  issues: GrammarIssue[];
  onApply: (i: GrammarIssue) => void;
  onDismiss: (i: GrammarIssue) => void;
  onClose: () => void;
}) {
  const categoryTone: Record<GrammarCategory, string> = useMemo(
    () => ({
      grammar: "text-primary",
      spelling: "text-destructive",
      clarity: "text-primary",
      style: "text-muted-foreground",
      other: "text-muted-foreground",
    }),
    [],
  );

  if (issues.length === 0) {
    return (
      <div className="flex items-center justify-between rounded-2xl border border-primary/20 bg-primary/5 p-4">
        <div className="flex items-center gap-3 text-sm">
          <Check className="size-4 text-primary" />
          Looks clean. Live suggestions will appear here as you write.
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-5 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <BookOpen className="size-4 text-primary" />
          {issues.length} live suggestion{issues.length === 1 ? "" : "s"}
        </div>
        <Button size="sm" variant="outline" onClick={onClose}>
          <X className="size-3.5" /> Hide
        </Button>
      </div>
      <ul className="divide-y divide-border">
        {issues.map((issue, i) => (
          <li key={i} className="grid gap-2 px-5 py-4">
            <div className="flex items-center gap-2">
              <span
                className={`text-[10px] font-semibold uppercase tracking-[0.16em] ${categoryTone[issue.category]}`}
              >
                {issue.category}
              </span>
              <span className="text-xs text-muted-foreground">
                {issue.explanation}
              </span>
            </div>
            <div className="grid gap-1 text-sm sm:grid-cols-2">
              <p className="whitespace-pre-wrap rounded-md bg-muted p-2 text-secondary-foreground line-through">
                {issue.original}
              </p>
              <p className="whitespace-pre-wrap rounded-md bg-primary/10 p-2 font-medium text-foreground">
                {issue.suggestion}
              </p>
            </div>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => onApply(issue)}>
                <Check className="size-3.5" /> Apply
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => onDismiss(issue)}
              >
                Dismiss
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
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

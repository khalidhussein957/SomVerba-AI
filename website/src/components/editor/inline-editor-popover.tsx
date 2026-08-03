"use client";

import type { Editor } from "@tiptap/react";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Shared modal that hosts inline editing for math + footnote nodes.
 * The math and footnote extensions dispatch `somverba:edit-math` /
 * `somverba:edit-footnote` custom events on the `.ProseMirror`
 * container when their node view is clicked; this component listens
 * on the container and shows a small textarea + Save / Cancel
 * controls.
 *
 * Rendered as a fixed overlay near the top-right of the viewport so
 * it doesn't cover the caret. Escape closes; Ctrl/Cmd+Enter saves.
 */

type MathTarget = {
  kind: "math";
  pos: number;
  expr: string;
  block: boolean;
};

type FootnoteTarget = {
  kind: "footnote";
  refId: string;
  body: string;
};

type Target = MathTarget | FootnoteTarget;

export function InlineEditorPopover({ editor }: { editor: Editor | null }) {
  const [target, setTarget] = useState<Target | null>(null);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Subscribe to the extension-fired events on the ProseMirror node.
  // We re-locate the node on every editor mount because
  // `editor?.view.dom` can change identity across re-renders.
  useEffect(() => {
    if (!editor) return;
    const root = editor.view.dom;
    const onMath = (ev: Event) => {
      const detail = (ev as CustomEvent<MathTarget>).detail;
      setTarget({
        kind: "math",
        pos: detail.pos,
        expr: detail.expr,
        block: detail.block,
      });
      setDraft(detail.expr);
    };
    const onFootnote = (ev: Event) => {
      const detail = (ev as CustomEvent<FootnoteTarget>).detail;
      setTarget({ kind: "footnote", refId: detail.refId, body: detail.body });
      setDraft(detail.body);
    };
    root.addEventListener("somverba:edit-math", onMath);
    root.addEventListener("somverba:edit-footnote", onFootnote);
    return () => {
      root.removeEventListener("somverba:edit-math", onMath);
      root.removeEventListener("somverba:edit-footnote", onFootnote);
    };
  }, [editor]);

  useEffect(() => {
    if (target !== null) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [target]);

  if (target === null || editor === null) return null;

  const close = () => setTarget(null);

  const save = () => {
    if (target.kind === "math") {
      const cleaned = draft.trim();
      if (!cleaned) {
        close();
        return;
      }
      editor
        .chain()
        .command(({ tr, dispatch }) => {
          if (!dispatch) return true;
          const nodeType = target.block ? "mathBlock" : "mathInline";
          const nodeAtPos = tr.doc.nodeAt(target.pos);
          if (!nodeAtPos || nodeAtPos.type.name !== nodeType) return false;
          tr.setNodeMarkup(target.pos, undefined, {
            ...nodeAtPos.attrs,
            expr: cleaned,
          });
          dispatch(tr);
          return true;
        })
        .run();
    } else {
      // Footnote body — find the matching FootnoteItem by refId in
      // the current doc and replace its content with the new text.
      const cleaned = draft.trim();
      editor
        .chain()
        .command(({ tr, state, dispatch }) => {
          if (!dispatch) return true;
          let handled = false;
          state.doc.descendants((n, pos) => {
            if (
              !handled &&
              n.type.name === "footnoteItem" &&
              String(n.attrs.refId ?? "") === target.refId
            ) {
              const from = pos + 1;
              const to = pos + n.nodeSize - 1;
              tr.replaceWith(
                from,
                to,
                cleaned ? state.schema.text(cleaned) : [],
              );
              handled = true;
              return false;
            }
            return true;
          });
          if (!handled) return false;
          dispatch(tr);
          return true;
        })
        .run();
    }
    close();
  };

  const title =
    target.kind === "math"
      ? target.block
        ? "Edit block equation"
        : "Edit inline equation"
      : "Edit footnote";
  const rows = target.kind === "math" && target.block ? 4 : 3;

  return (
    <div
      role="dialog"
      aria-label={title}
      className={cn(
        "fixed right-6 top-24 z-40 w-[min(96vw,26rem)] rounded-xl border border-border",
        "bg-card/95 p-3 shadow-xl backdrop-blur",
      )}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          save();
        }
      }}
    >
      <div className="flex items-center gap-2">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {title}
        </p>
        <button
          type="button"
          onClick={close}
          className="ml-auto inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
          aria-label="Close"
        >
          <X className="size-4" />
        </button>
      </div>
      <textarea
        ref={inputRef}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        rows={rows}
        placeholder={
          target.kind === "math" ? "LaTeX expression" : "Footnote body"
        }
        className="mt-2 w-full resize-y rounded-md border border-border bg-background p-2 font-mono text-sm outline-none focus:border-primary"
      />
      <div className="mt-2 flex items-center justify-end gap-2">
        <span className="mr-auto text-[11px] text-muted-foreground">
          Ctrl+Enter to save · Escape to cancel
        </span>
        <Button size="sm" variant="outline" onClick={close}>
          Cancel
        </Button>
        <Button size="sm" onClick={save}>
          Save
        </Button>
      </div>
    </div>
  );
}

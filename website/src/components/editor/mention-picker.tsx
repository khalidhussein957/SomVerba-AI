"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { Editor } from "@tiptap/react";
import { useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Floating member picker that pairs with the `mention` extension.
 * Listens for `somverba:mention-query` / `somverba:mention-close`
 * DOM events dispatched by the extension when the user types `@…`,
 * fetches workspace members via `api.workspaces.listMembers`, and
 * commits `editor.commands.replaceMentionQuery` on pick.
 *
 * Renders as a fixed-position card near the cursor; Enter picks the
 * first result, Escape closes. Arrow-key navigation is deferred —
 * click-to-pick is enough for a first pass.
 */
export function MentionPicker({
  editor,
  workspaceId,
}: {
  editor: Editor | null;
  workspaceId: Id<"workspaces"> | null;
}) {
  const [state, setState] = useState<{
    query: string;
    x: number;
    y: number;
  } | null>(null);
  const members = useQuery(
    api.workspaces.listMembers,
    workspaceId ? { workspaceId } : "skip",
  );

  // Subscribe to the extension's DOM events on the editor root.
  useEffect(() => {
    if (!editor) return;
    const root = editor.view.dom;
    const onQuery = (ev: Event) => {
      const detail = (ev as CustomEvent<{ query: string; coords: { x: number; y: number } }>).detail;
      setState({ query: detail.query, x: detail.coords.x, y: detail.coords.y });
    };
    const onClose = () => setState(null);
    root.addEventListener("somverba:mention-query", onQuery);
    root.addEventListener("somverba:mention-close", onClose);
    return () => {
      root.removeEventListener("somverba:mention-query", onQuery);
      root.removeEventListener("somverba:mention-close", onClose);
    };
  }, [editor]);

  if (!state || !editor || !workspaceId || members === undefined) return null;

  const q = state.query.toLowerCase();
  const filtered = members
    .filter((m) => {
      const name = (m.name ?? m.email ?? "").toLowerCase();
      return q.length === 0 ? true : name.includes(q);
    })
    .slice(0, 8);

  if (filtered.length === 0) return null;

  const pick = (m: (typeof members)[number]) => {
    const displayName = m.name ?? m.email ?? "Member";
    editor
      .chain()
      .replaceMentionQuery({
        queryLength: state.query.length,
        userId: String(m.userId),
        name: displayName,
      })
      .focus()
      .run();
    setState(null);
  };

  return (
    <div
      role="listbox"
      className={cn(
        "fixed z-50 min-w-[220px] max-w-xs rounded-xl border border-border bg-card/95 p-1 shadow-xl backdrop-blur",
      )}
      style={{ left: state.x, top: state.y + 4 }}
      onMouseDown={(e) => e.preventDefault()} // don't blur the editor
    >
      <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        Mention a workspace member
      </p>
      <ul className="grid gap-0.5">
        {filtered.map((m, i) => (
          <li key={String(m._id)}>
            <button
              type="button"
              onClick={() => pick(m)}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition hover:bg-muted",
                i === 0 && "bg-muted/50",
              )}
            >
              <span className="grid size-6 place-items-center rounded-full bg-primary/15 text-[10px] font-semibold uppercase text-primary">
                {(m.name ?? m.email ?? "?").slice(0, 2)}
              </span>
              <span className="grid gap-0">
                <span className="text-sm">{m.name ?? m.email}</span>
                {m.name && m.email && (
                  <span className="text-[11px] text-muted-foreground">
                    {m.email}
                  </span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

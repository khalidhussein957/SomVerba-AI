"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { Editor } from "@tiptap/react";
import { useQuery } from "convex/react";
import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Floating member picker paired with the `mention` extension.
 *
 * The extension owns triggering + keyboard interception; this
 * component owns the visible surface. Wiring:
 *   somverba:mention-query — `{ query, from, to, coords }`
 *     — shows the picker at (x, y) with the filter applied.
 *   somverba:mention-key   — `{ key: Enter|Tab|ArrowUp|ArrowDown }`
 *     — advances the selection cursor / commits.
 *   somverba:mention-close — closes the picker.
 *
 * Picker floats near the caret with viewport-clamped x + auto-flip
 * upward when it would overflow the bottom edge. Members come from
 * `api.workspaces.listMembers`; picking commits via
 * `editor.commands.insertMention({ from, to, userId, name })` so the
 * deletion range is exactly the trigger text captured at event time
 * — not whatever the selection happens to be by commit time.
 */

const PICKER_WIDTH = 260;
const APPROX_ROW_HEIGHT = 44;
const HEADER_ROW_HEIGHT = 28;

export function MentionPicker({
  editor,
  workspaceId,
}: {
  editor: Editor | null;
  workspaceId: Id<"workspaces"> | null;
}) {
  const [state, setState] = useState<{
    query: string;
    from: number;
    to: number;
    x: number;
    y: number;
  } | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const members = useQuery(
    api.workspaces.listMembers,
    workspaceId ? { workspaceId } : "skip",
  );

  // Filtered + capped list, memoised so keystrokes don't re-run
  // the filter for unrelated re-renders.
  const filtered = useMemo(() => {
    if (!members || !state) return [];
    const q = state.query.toLowerCase();
    return members
      .filter((m) => {
        const name = (m.name ?? m.email ?? "").toLowerCase();
        return q.length === 0 ? true : name.includes(q);
      })
      .slice(0, 8);
  }, [members, state]);

  // Subscribe to extension events on the editor's DOM root.
  useEffect(() => {
    if (!editor) return;
    const root = editor.view.dom;
    const onQuery = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          query: string;
          from: number;
          to: number;
          coords: { x: number; y: number };
        }>
      ).detail;
      // Clamp + flip against viewport so the picker never lands
      // off-screen. Height is estimated from the row count; we
      // don't measure the DOM before render (would require a
      // layout effect + two paints).
      const rowCount = Math.min(8, Math.max(1, filtered.length || 1));
      const estimatedHeight =
        HEADER_ROW_HEIGHT + rowCount * APPROX_ROW_HEIGHT + 20;
      let x = detail.coords.x;
      let y = detail.coords.y + 4;
      if (typeof window !== "undefined") {
        x = Math.min(x, window.innerWidth - PICKER_WIDTH - 8);
        x = Math.max(8, x);
        if (y + estimatedHeight > window.innerHeight - 8) {
          y = Math.max(8, detail.coords.y - estimatedHeight - 4);
        }
      }
      setState({
        query: detail.query,
        from: detail.from,
        to: detail.to,
        x,
        y,
      });
      // Reset navigation cursor to the top result on every new
      // query — done here (in the event callback) rather than in a
      // separate `useEffect([filtered])` so we don't trip the
      // React 19 setState-in-effect lint rule.
      setActiveIndex(0);
    };
    const onClose = () => setState(null);
    root.addEventListener("somverba:mention-query", onQuery);
    root.addEventListener("somverba:mention-close", onClose);
    return () => {
      root.removeEventListener("somverba:mention-query", onQuery);
      root.removeEventListener("somverba:mention-close", onClose);
    };
  }, [editor, filtered.length]);

  // Handle nav events from the extension (Enter / Arrow / Tab).
  useEffect(() => {
    if (!editor) return;
    const root = editor.view.dom;
    const onKey = (ev: Event) => {
      const key = (ev as CustomEvent<{ key: string }>).detail.key;
      if (state === null || filtered.length === 0) return;
      if (key === "Enter" || key === "Tab") {
        pick(filtered[activeIndex] ?? filtered[0]);
      } else if (key === "ArrowDown") {
        setActiveIndex((i) => (i + 1) % filtered.length);
      } else if (key === "ArrowUp") {
        setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length);
      }
    };
    root.addEventListener("somverba:mention-key", onKey);
    return () => {
      root.removeEventListener("somverba:mention-key", onKey);
    };
    // `pick` closes over `state`/`filtered`/`activeIndex`; declare
    // them so keyboard nav operates on the current values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, state, filtered, activeIndex]);

  if (!state || !editor || !workspaceId || members === undefined) return null;
  if (filtered.length === 0) return null;

  function pick(m: NonNullable<typeof members>[number]) {
    if (!state) return;
    const displayName = m.name ?? m.email ?? "Member";
    editor?.chain()
      .insertMention({
        from: state.from,
        to: state.to,
        userId: String(m.userId),
        name: displayName,
      })
      .focus()
      .run();
    setState(null);
  }

  return (
    <div
      role="listbox"
      className={cn(
        "fixed z-50 rounded-xl border border-border bg-card/95 p-1 shadow-xl backdrop-blur",
      )}
      style={{ left: state.x, top: state.y, width: PICKER_WIDTH }}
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
              onMouseEnter={() => setActiveIndex(i)}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition",
                i === activeIndex
                  ? "bg-primary/10 text-primary"
                  : "hover:bg-muted",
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

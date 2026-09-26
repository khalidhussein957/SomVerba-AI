import type { Id } from "@convex/_generated/dataModel";
import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";

/**
 * Local UI state that isn't tied to a specific document or user
 * account — Zustand's job in this codebase. Anything server-owned
 * (document contents, versions, plan info) stays in Convex.
 *
 * Two slices:
 *
 *   1. Persistent preferences (localStorage): editor right-panel
 *      open/tab. These follow the user across sessions and doc
 *      navigation so opening a new document doesn't reset their
 *      panel choice.
 *   2. Session state (memory only): focus mode. Intentionally NOT
 *      persisted — refresh should always land back in the normal
 *      layout with the sidebar visible.
 */

export type EditorRightTab =
  | "grammar"
  | "ai"
  | "history"
  | "stats"
  | "outline"
  | "insights"
  | "comments"
  | "claims"
  | "ai-check"
  | "references"
  | "research"
  | "review";

/**
 * User-customised style overrides for the ribbon's Styles gallery.
 * Any key can be blank to fall back to the default rendering.
 */
export type StyleOverride = {
  fontFamily?: string;
  fontSize?: string;
  color?: string;
};

type UIState = {
  editorPanelOpen: boolean;
  editorPanelTab: EditorRightTab;
  focusMode: boolean;
  /** Full Word-style ribbon instead of the compact bottom toolbar. */
  ribbonVisible: boolean;
  activeWorkspaceId: Id<"workspaces"> | null;
  /**
   * Per-style overrides keyed by preset id (`normal`, `h1`, …).
   * Persisted across sessions so a user's picks stick.
   */
  styleOverrides: Record<string, StyleOverride>;
  /**
   * Per-document word-count goals for the Insights tab, keyed by
   * document ID string. Nulling a key removes the goal.
   */
  wordCountGoals: Record<string, number>;
  /**
   * Per-document citation style choice. Missing keys fall back to
   * "apa" — the pre-picker default.
   */
  citationStyles: Record<string, CitationStyle>;

  setEditorPanelOpen: (open: boolean) => void;
  toggleEditorPanel: () => void;
  setEditorPanelTab: (tab: EditorRightTab) => void;
  toggleFocusMode: () => void;
  setFocusMode: (on: boolean) => void;
  setRibbonVisible: (on: boolean) => void;
  setActiveWorkspaceId: (id: Id<"workspaces"> | null) => void;
  setStyleOverride: (key: string, patch: StyleOverride) => void;
  resetStyleOverride: (key: string) => void;
  setWordCountGoal: (docId: string, goal: number | null) => void;
  setCitationStyle: (docId: string, style: CitationStyle) => void;
};

export type CitationStyle = "apa" | "mla" | "ieee" | "chicago";

export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      editorPanelOpen: true,
      editorPanelTab: "grammar",
      focusMode: false,
      ribbonVisible: false,
      activeWorkspaceId: null,
      styleOverrides: {},
      wordCountGoals: {},
      citationStyles: {},

      setEditorPanelOpen: (open) => set({ editorPanelOpen: open }),
      toggleEditorPanel: () =>
        set((s) => ({ editorPanelOpen: !s.editorPanelOpen })),
      setEditorPanelTab: (tab) => set({ editorPanelTab: tab }),
      toggleFocusMode: () => set((s) => ({ focusMode: !s.focusMode })),
      setFocusMode: (on) => set({ focusMode: on }),
      setRibbonVisible: (on) => set({ ribbonVisible: on }),
      setActiveWorkspaceId: (id) => set({ activeWorkspaceId: id }),
      setStyleOverride: (key, patch) =>
        set((s) => ({
          styleOverrides: {
            ...s.styleOverrides,
            [key]: { ...s.styleOverrides[key], ...patch },
          },
        })),
      resetStyleOverride: (key) =>
        set((s) => {
          const next = { ...s.styleOverrides };
          delete next[key];
          return { styleOverrides: next };
        }),
      setWordCountGoal: (docId, goal) =>
        set((s) => {
          const next = { ...s.wordCountGoals };
          if (goal === null || goal <= 0) delete next[docId];
          else next[docId] = goal;
          return { wordCountGoals: next };
        }),
      setCitationStyle: (docId, style) =>
        set((s) => ({
          citationStyles: { ...s.citationStyles, [docId]: style },
        })),
    }),
    {
      name: "somverba:ui",
      storage: createJSONStorage(() => localStorage),
      // Skip persisting session-only slices. focusMode should reset on
      // reload — otherwise a user might be stuck in focus mode with no
      // visible way out after closing the tab.
      partialize: (state) => ({
        editorPanelOpen: state.editorPanelOpen,
        editorPanelTab: state.editorPanelTab,
        ribbonVisible: state.ribbonVisible,
        activeWorkspaceId: state.activeWorkspaceId,
        styleOverrides: state.styleOverrides,
        wordCountGoals: state.wordCountGoals,
        citationStyles: state.citationStyles,
      }),
      // Do not hydrate from storage until we're on the client, or
      // Next.js will render the server default and immediately swap
      // it for the persisted value — a jarring flicker on load.
      skipHydration: true,
    },
  ),
);

/**
 * Call once on the client (from a "use client" root) to hydrate the
 * store from localStorage after mount. This avoids SSR/CSR mismatch
 * for the persisted slices while keeping initial paint fast.
 */
export function hydrateUIStore(): void {
  if (typeof window === "undefined") return;
  useUIStore.persist.rehydrate();
}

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

export type EditorRightTab = "grammar" | "ai" | "history";

type UIState = {
  editorPanelOpen: boolean;
  editorPanelTab: EditorRightTab;
  focusMode: boolean;
  // The workspace the sidebar is currently pointed at. Null means
  // "use personal (auto-resolved on the server)". Persisted so a
  // page reload doesn't drop the user's workspace context.
  activeWorkspaceId: Id<"workspaces"> | null;

  setEditorPanelOpen: (open: boolean) => void;
  toggleEditorPanel: () => void;
  setEditorPanelTab: (tab: EditorRightTab) => void;
  toggleFocusMode: () => void;
  setFocusMode: (on: boolean) => void;
  setActiveWorkspaceId: (id: Id<"workspaces"> | null) => void;
};

export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      editorPanelOpen: true,
      editorPanelTab: "grammar",
      focusMode: false,
      activeWorkspaceId: null,

      setEditorPanelOpen: (open) => set({ editorPanelOpen: open }),
      toggleEditorPanel: () =>
        set((s) => ({ editorPanelOpen: !s.editorPanelOpen })),
      setEditorPanelTab: (tab) => set({ editorPanelTab: tab }),
      toggleFocusMode: () => set((s) => ({ focusMode: !s.focusMode })),
      setFocusMode: (on) => set({ focusMode: on }),
      setActiveWorkspaceId: (id) => set({ activeWorkspaceId: id }),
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
        activeWorkspaceId: state.activeWorkspaceId,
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

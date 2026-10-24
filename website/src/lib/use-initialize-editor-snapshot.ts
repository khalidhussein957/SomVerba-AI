"use client";

import { useEffect } from "react";
import type { JSONContent } from "@tiptap/core";
import { initializeEditorSnapshot } from "./initialize-editor-snapshot";

export function useInitializeEditorSnapshot(
  sync: { isLoading: boolean; create?: (content: JSONContent) => Promise<void> },
  canEdit: boolean,
  contentJson: string | undefined,
) {
  const { isLoading, create } = sync;
  const seedJson = canEdit ? contentJson : undefined;
  useEffect(() => {
    void initializeEditorSnapshot(isLoading, create, seedJson).catch((err) =>
      console.error("Could not start document sync", err),
    );
  }, [isLoading, create, seedJson]);
}

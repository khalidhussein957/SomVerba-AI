import type { JSONContent } from "@tiptap/core";

/** Stored doc JSON, or one empty paragraph if it doesn't parse. */
export function parseDocJson(json: string): JSONContent {
  try {
    return JSON.parse(json) as JSONContent;
  } catch {
    return { type: "doc", content: [{ type: "paragraph" }] };
  }
}

export async function initializeEditorSnapshot(
  isLoading: boolean,
  create: ((content: JSONContent) => Promise<void>) | undefined,
  seedJson: string | undefined,
) {
  // The sync library offers create even while an existing snapshot is loading.
  if (isLoading || !create || seedJson === undefined) return;
  await create(parseDocJson(seedJson));
}

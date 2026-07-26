"use client";

import type { Id } from "@convex/_generated/dataModel";
import { use } from "react";
import { DocumentEditor } from "@/components/editor/document-editor";

export default function DocumentPage({
  params,
}: {
  params: Promise<{ docId: string }>;
}) {
  const { docId } = use(params);
  return <DocumentEditor docId={docId as Id<"documents">} />;
}

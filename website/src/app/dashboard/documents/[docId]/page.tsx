"use client";

import type { Id } from "@/lib/postgres/ids";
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

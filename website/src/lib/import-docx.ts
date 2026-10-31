import type { Id } from "@/lib/postgres/ids";

/**
 * Upload a .docx through the authenticated upload endpoint and convert it server-side
 * (mammoth → Tiptap JSON). Shared by the editor's "Import .docx" and
 * the documents page's "Upload .docx". The caller passes the two
 * PostgreSQL query adapter functions: api.importDocxUpload.generateImportUploadUrl
 * and api.importDocx.run.
 */
export async function convertDocx(
  file: File,
  generateUploadUrl: (args: Record<string, never>) => Promise<string>,
  importDocx: (args: { storageId: Id<"_storage">;documentId?:string }) => Promise<{
    json: string;
    title: string;
    warnings: string[];
  }>,
  documentId?:string,
) {
  const url = await generateUploadUrl({});
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": file.type || "application/octet-stream" },
    body: file,
  });
  if (!res.ok) throw new Error(`Upload failed (${res.status})`);
  const { storageId } = (await res.json()) as { storageId: Id<"_storage"> };
  return await importDocx({ storageId,...(documentId?{documentId}:{}) });
}

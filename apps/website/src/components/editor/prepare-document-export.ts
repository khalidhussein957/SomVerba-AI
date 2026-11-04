type ExportDocument = {title: string; revision: number};

/** Export only after pending local edits have reached the saved document. */
export async function prepareDocumentExport({flush, settleTitle, read}: {
  flush: () => Promise<number>;
  settleTitle: () => Promise<void>;
  read: () => Promise<ExportDocument | null>;
}) {
  await settleTitle();
  await flush();
  const document = await read();
  if (!document) throw new Error("Document is no longer available.");
  const expectedVersion = await flush();
  return {expectedVersion, expectedRevision: document.revision};
}

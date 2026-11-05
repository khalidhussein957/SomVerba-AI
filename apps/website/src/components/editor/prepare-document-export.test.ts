import {expect, test, vi} from "vitest";
import {prepareDocumentExport} from "./prepare-document-export";

test("waits for actual title autosave and content before reading the saved revision", async () => {
  const order: string[] = [];
  const result = await prepareDocumentExport({
    settleTitle:async()=>{order.push("title settled");},
    flush:async()=>{order.push("content saved");return 8;},
    read:async()=>{order.push("read saved document");return {title:"New",revision:3};}});
  expect(order).toEqual(["title settled","content saved","read saved document","content saved"]);
  expect(result).toEqual({expectedVersion:8,expectedRevision:3});
});

test("failed content or title saves prevent export preparation", async()=>{
  const read=vi.fn().mockResolvedValue({title:"Saved",revision:2});
  await expect(prepareDocumentExport({read,settleTitle:async()=>{},flush:async()=>{throw new Error("offline");}})).rejects.toThrow("offline");
  expect(read).not.toHaveBeenCalled();
  await expect(prepareDocumentExport({read,settleTitle:async()=>{throw new Error("title conflict");},flush:async()=>4})).rejects.toThrow("title conflict");
  expect(read).not.toHaveBeenCalled();
});

test("a newer saved title while content flushes is exported without overwriting it with the cached title",async()=>{
  let saved={title:"Original title",revision:2};
  let release!:()=>void;
  const pending=new Promise<void>(resolve=>{release=resolve;});
  const flush=vi.fn().mockImplementationOnce(async()=>{await pending;return 4;}).mockResolvedValue(4);
  const result=prepareDocumentExport({settleTitle:async()=>{},flush,read:async()=>saved});
  saved={title:"Collaborator title",revision:3};release();
  await expect(result).resolves.toEqual({expectedVersion:4,expectedRevision:3});
  expect(saved.title).toBe("Collaborator title");
});

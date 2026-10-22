import { expect, test } from "vitest";
import { proposalStorageKey, readProposalRecovery, resumeProposal, openProposalRecovery, listProposalRecoveries, writeProposalRecovery } from "./proposal-storage";
import { proposalInputKey } from "./proposal-form";
const value = {baseRevision:2, context:"New constraints",studyType:"empirical" as const,pairs:[{objective:"",question:"Question?"}],methodology:"",chapterTitles:["A","B","C","D","E"]};
test("refresh before autosave restores the immediate browser copy, including empty edits",()=> {
  const local=readProposalRecovery(JSON.stringify({version:3,value}));
  const resumed=resumeProposal({version:3,value:{...value,context:"Old"}},local,value);
  expect(resumed.value).toEqual(value); expect(resumed.dirty).toBe(true); expect(resumed.conflict).toBe(false);
});
test("another browser resumes the server draft when no local recovery exists",()=> {
  expect(resumeProposal({version:3,value},null,{...value,context:""})).toMatchObject({value,version:3,dirty:false,conflict:false});
});
test("conflicting browser recovery is preserved and flagged instead of overwriting the server",()=> {
  expect(resumeProposal({version:4,value:{...value,context:"Other editor"}},{version:3,value},value)).toMatchObject({value,version:3,conflict:true});
});
test("recovery keys isolate users and projects and invalid storage falls back safely",()=> {
  expect(proposalStorageKey("a","one")).not.toBe(proposalStorageKey("b","one"));
  expect(proposalStorageKey("a","one")).not.toBe(proposalStorageKey("a","two"));
  for(const raw of [null,"broken","{}",JSON.stringify({version:1,value:{...value,studyType:"fake"}})]) expect(readProposalRecovery(raw)).toBeNull();
});
test("restored suggestions retain their original input identity and become stale after rules change",()=> {
  const draft={objectives:[""],questions:["Question?"],methodology:""};
  const inputKey=proposalInputKey(2,"empirical",value.context,draft);
  const suggestion={revision:2,studyType:"empirical" as const,inputKey,proposal:{objectives:["Objective"],questions:["Question?"],methodology:"Method",assumptions:[],nextSteps:["Review"]}};
  const restored=readProposalRecovery(JSON.stringify({version:1,value:{...value,suggestion}}));
  expect(restored?.value.suggestion).toEqual(suggestion);
  expect(restored?.value.suggestion?.inputKey).not.toBe(proposalInputKey(3,"empirical",value.context,draft));
});


function memoryStorage() {
  const entries = new Map<string, string>();
  return { get length() {return entries.size;}, key:(i:number)=>[...entries.keys()][i] ?? null,
    getItem:(k:string)=>entries.get(k) ?? null, setItem:(k:string,v:string)=>{entries.set(k,v);},
    removeItem:(k:string)=>{entries.delete(k);}, clear:()=>entries.clear() };
}
test("duplicated tabs branch recovery copies and neither write overwrites the other",()=> {
  const storage=memoryStorage(),tabA=memoryStorage(),tabB=memoryStorage();
  const base=proposalStorageKey("user","project");
  const a=openProposalRecovery(storage,tabA,base,"a");
  writeProposalRecovery(storage,tabA,base,a.key,{version:1,value:{...value,context:"A unsaved"}});
  tabB.setItem(base,tabA.getItem(base)!); // Browser Duplicate Tab copies sessionStorage.
  const b=openProposalRecovery(storage,tabB,base,"b");
  expect(b.local?.value.context).toBe("A unsaved");
  writeProposalRecovery(storage,tabB,base,b.key,{version:1,value:{...value,context:"B unsaved"}});
  expect(readProposalRecovery(storage.getItem(a.key))?.value.context).toBe("A unsaved");
  expect(openProposalRecovery(storage,tabA,base,"a-refreshed").local?.value.context).toBe("A unsaved");
  expect(openProposalRecovery(storage,tabB,base,"b-refreshed").local?.value.context).toBe("B unsaved");
  expect(listProposalRecoveries(storage,base).map(c=>c.recovery.value.context)).toContain("A unsaved");
  expect(listProposalRecoveries(storage,proposalStorageKey("other-user","project"))).toEqual([]);
});
test("legacy shared recovery remains discoverable and is copied into an isolated session",()=> {
  const storage=memoryStorage(),tab=memoryStorage(),base=proposalStorageKey("user","project");
  storage.setItem(base,JSON.stringify({version:1,value}));
  const opened=openProposalRecovery(storage,tab,base,"new");
  expect(opened.local?.value).toEqual(value);
  expect(opened.key).not.toBe(base);
  expect(storage.getItem(base)).not.toBeNull();
});
test("identical committed recovery adopts the server version without a false conflict",()=> {
  expect(resumeProposal({version:4,value},{version:3,value},value)).toEqual({value,version:4,dirty:false,conflict:false});
  expect(resumeProposal({version:4,value},{version:3,value:{...value,context:"Different"}},value).conflict).toBe(true);
});

test("server property reordering does not turn identical recovery into a conflict",()=> {
  const reordered = { chapterTitles:value.chapterTitles, methodology:value.methodology, pairs:value.pairs.map(p=>({question:p.question,objective:p.objective})), studyType:value.studyType, context:value.context, baseRevision:value.baseRevision };
  expect(resumeProposal({version:4,value:reordered},{version:3,value},value)).toMatchObject({version:4,dirty:false,conflict:false});
});


test("repeated unsynced refreshes and unchanged edits do not multiply recovery copies",()=> {
  const storage=memoryStorage(),tab=memoryStorage(),base=proposalStorageKey("user","project");
  storage.setItem(base,JSON.stringify({version:1,value}));
  for(let i=0;i<25;i++) {
    const opened=openProposalRecovery(storage,tab,base,`refresh-${i}`);
    expect(opened.local?.value).toEqual(value);
    writeProposalRecovery(storage,tab,base,opened.key,{version:1,value});
  }
  expect(listProposalRecoveries(storage,base)).toHaveLength(1);
});

test("recovery reads remain available when browser storage cannot accept any new writes",()=> {
  const storage=memoryStorage(),tab=memoryStorage(),base=proposalStorageKey("user","project");
  storage.setItem(base,JSON.stringify({version:1,value}));
  storage.setItem=()=>{throw new Error("QuotaExceededError");};
  const opened=openProposalRecovery(storage,tab,base,"new-session");
  expect(opened.local).toEqual({version:1,value});
  expect(readProposalRecovery(storage.getItem(base))?.value).toEqual(value);
});


test.each(["x", "\u0000", "\uFFFF"])("maximum supported draft and suggestion survive recovery with %j text",char=> {
  const items=Array(10).fill(char.repeat(1000));
  const draft={objectives:items,questions:items,methodology:char.repeat(8000)};
  const full={...value,context:char.repeat(4000),pairs:items.map(objective=>({objective,question:objective})),
    methodology:draft.methodology,chapterTitles:Array(7).fill(char.repeat(1000)),
    suggestion:{revision:2,studyType:value.studyType,inputKey:proposalInputKey(2,value.studyType,char.repeat(4000),draft),
      proposal:{...draft,assumptions:items,nextSteps:items}}};
  const raw=JSON.stringify({version:3,value:full});
  expect(raw.length).toBeGreaterThan(100000);
  const recovered=readProposalRecovery(raw);
  expect(recovered).toEqual({version:3,value:full});
  expect(resumeProposal(undefined,recovered,value).value).toEqual(full);
});

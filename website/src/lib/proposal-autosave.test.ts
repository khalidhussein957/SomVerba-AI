import { expect, test, vi, afterEach } from "vitest";
// Deterministic hook lifecycle: drive renders, timers and deferred save responses.
const h=vi.hoisted(()=>({cells:[] as unknown[],index:0,effects:[] as (()=>void)[],save:vi.fn()}));
vi.mock("react",()=>({
 useState:(initial:unknown)=>{const i=h.index++; if(!(i in h.cells)) h.cells[i]=typeof initial==="function"?(initial as ()=>unknown)():initial; return [h.cells[i],(v:unknown)=>{h.cells[i]=typeof v==="function"?(v as (old:unknown)=>unknown)(h.cells[i]):v;}];},
 useRef:(initial:unknown)=>{const i=h.index++; if(!(i in h.cells))h.cells[i]={current:initial}; return h.cells[i];},
 useEffect:(fn:()=>void|(()=>void),deps:unknown[])=>{const i=h.index++;const old=h.cells[i] as {deps:unknown[];cleanup?:()=>void}|undefined;if(!old || deps.some((d,j)=>d!==old.deps[j])) {h.effects.push(()=>{old?.cleanup?.();const cleanup=fn();h.cells[i]={deps,cleanup};});}}
}));
vi.mock("convex/react",()=>({useMutation:()=>h.save}));
vi.mock("@convex/_generated/api",()=>({api:{academicProjects:{saveProposalDraft:{}}}}));
vi.mock("@/lib/utils",()=>({errorMessage:()=>"save error"}));
vi.mock("@/lib/proposal-storage",async()=>await import("./proposal-storage"));
import { useProposalAutosave } from "../app/dashboard/projects/[projectId]/_tabs/use-proposal-autosave";
import { proposalStorageKey } from "./proposal-storage";
const a={baseRevision:0,context:"A",studyType:"empirical" as const,pairs:[{objective:"",question:""}],methodology:"",chapterTitles:["1","2","3","4","5"]};
function storage() { const store=new Map<string,string>();return {get length(){return store.size;},key:(i:number)=>[...store.keys()][i]??null,getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>{store.set(k,v);},removeItem:(k:string)=>{store.delete(k);},clear:()=>store.clear()}; }
function setup(version=1) {
 vi.useFakeTimers();const local=storage(),tab=storage();
 vi.stubGlobal("localStorage",local);vi.stubGlobal("sessionStorage",tab);
 vi.stubGlobal("window",{addEventListener:vi.fn(),removeEventListener:vi.fn(),location:{reload:vi.fn()}});
 const Harness=(server={version,value:a})=>{h.index=0;const result=useProposalAutosave("project" as never,"user",server,a);h.effects.splice(0).forEach(fn=>fn());return result;};
 return {local,tab,render:Harness};
}
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();h.cells=[];h.effects=[];h.save.mockReset();});
test("reverting during an in-flight save flushes the latest value using the acknowledged version",async()=>{
 const {render}=setup();let finish!:(version:number)=>void;
 h.save.mockImplementationOnce(()=>new Promise<number>(r=>{finish=r;})).mockResolvedValueOnce(3);
 let hook=render();hook.update({context:"B"});hook=render();await vi.advanceTimersByTimeAsync(500);
 expect(h.save).toHaveBeenCalledTimes(1);
 hook.update({context:"A"});hook=render();finish(2);await vi.advanceTimersByTimeAsync(10);hook=render();
 expect(h.save).toHaveBeenCalledTimes(2);
 expect(h.save.mock.calls[1][0]).toMatchObject({expectedVersion:2,value:{context:"A"}});
 expect(hook.value.context).toBe("A");expect(hook.message).toBe("Draft saved to project.");
 await vi.advanceTimersByTimeAsync(1000);expect(h.save).toHaveBeenCalledTimes(2);
});
test("refresh after a committed save clears redundant recovery and next edit uses the latest version",async()=>{
 const {local,tab,render}=setup(2);const base=proposalStorageKey("user","project");
 local.setItem(base,JSON.stringify({version:1,value:a}));
 h.save.mockResolvedValue(3);
 let hook=render();expect(local.getItem(tab.getItem(base)!)).toBeNull();
 expect(hook.message).not.toContain("newer draft");
 hook.update({context:"C"});hook=render();await vi.advanceTimersByTimeAsync(500);
 expect(h.save.mock.calls[0][0]).toMatchObject({expectedVersion:2,value:{context:"C"}});
});
test("failed follow-up save preserves the latest recovery and retries it without stale queued writes",async()=>{
 const {local,tab,render}=setup();let finish!:(version:number)=>void;
 h.save.mockImplementationOnce(()=>new Promise<number>(r=>{finish=r;})).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(3);
 let hook=render();hook.update({context:"B"});hook=render();await vi.advanceTimersByTimeAsync(500);
 hook.update({context:"C"});hook=render();finish(2);await vi.advanceTimersByTimeAsync(10);hook=render();
 const recovery=JSON.parse(local.getItem(tab.getItem(proposalStorageKey("user","project"))!)!);
 expect(recovery).toMatchObject({version:2,value:{context:"C"}});
 hook.retrySave();hook=render();await vi.advanceTimersByTimeAsync(500);
 expect(h.save.mock.calls[2][0]).toMatchObject({expectedVersion:2,value:{context:"C"}});
});


test("storage quota exhaustion restores readable edits and warns if newer edits cannot be cached",()=> {
  const {local,render}=setup();
  const base=proposalStorageKey("user","project");
  local.setItem(base,JSON.stringify({version:1,value:{...a,context:"Recovered unsaved work"}}));
  local.setItem=()=>{throw new Error("QuotaExceededError");};
  let hook=render();
  expect(hook.value.context).toBe("Recovered unsaved work");
  hook.update({context:"New edit"});hook=render();
  expect(hook.message).toContain("Browser recovery is unavailable");
  expect(local.getItem(base)).toContain("Recovered unsaved work");
});

test("load saved waits for an in-flight request and never sends discarded edits",async()=> {
  const {local,tab,render}=setup();let finish!:(version:number)=>void;
  h.save.mockImplementationOnce(()=>new Promise<number>(r=>{finish=r;}));
  let hook=render();hook.update({context:"B already sent"});hook=render();await vi.advanceTimersByTimeAsync(500);
  hook.update({context:"C discard"});hook=render();
  const loading=hook.loadSaved();hook=render();
  expect(hook.switching).toBe(true);expect(window.location.reload).not.toHaveBeenCalled();
  hook.update({context:"Late generated result"});hook.retrySave();
  finish(2);await loading;await vi.advanceTimersByTimeAsync(1000);
  expect(h.save).toHaveBeenCalledTimes(1);
  expect(window.location.reload).toHaveBeenCalledTimes(1);
  expect(local.getItem(tab.getItem(proposalStorageKey("user","project"))!)).toBeNull();
});

test("switching recovery waits for in-flight work and keeps the current recovery without flushing it",async()=> {
  const {local,tab,render}=setup();let finish!:(version:number)=>void;
  const base=proposalStorageKey("user","project"),other=proposalStorageKey("user","project","other");
  local.setItem(other,JSON.stringify({version:1,value:{...a,context:"Other recovery"}}));
  h.save.mockImplementationOnce(()=>new Promise<number>(r=>{finish=r;}));
  let hook=render();hook.update({context:"B"});hook=render();await vi.advanceTimersByTimeAsync(500);
  hook.update({context:"C keep locally"});hook=render();const currentKey=tab.getItem(base)!;
  const switching=hook.restoreRecovery(other);
  expect(window.location.reload).not.toHaveBeenCalled();
  finish(2);await switching;await vi.advanceTimersByTimeAsync(1000);
  expect(h.save).toHaveBeenCalledTimes(1);expect(tab.getItem(base)).toBe(other);
  expect(local.getItem(currentKey)).toContain("C keep locally");
  expect(window.location.reload).toHaveBeenCalledTimes(1);
});

test("load saved cancels a pending debounce before any save starts",async()=> {
  const {render}=setup();let hook=render();
  hook.update({context:"Never send"});hook=render();await hook.loadSaved();
  await vi.advanceTimersByTimeAsync(1000);
  expect(h.save).not.toHaveBeenCalled();expect(window.location.reload).toHaveBeenCalledTimes(1);
});


function unmount() {
  for (const cell of h.cells) (cell as {cleanup?:()=>void})?.cleanup?.();
  h.cells=[]; h.effects=[];
}

test.each([false, true])("closed editor cannot change reopened recovery after save settles (failure=%s)",async failure=> {
  const {local,tab,render}=setup();let finish!:(version:number)=>void,fail!:(error:Error)=>void;
  h.save.mockImplementationOnce(()=>new Promise<number>((resolve,reject)=>{finish=resolve;fail=reject;}));
  let old=render();old.update({context:"B sent"});old=render();await vi.advanceTimersByTimeAsync(500);
  old.update({context:"C waiting"});old=render();unmount();
  let hook=render();hook.update({context:"D newest unsaved work"});hook=render();
  const base=proposalStorageKey("user","project"),newestKey=tab.getItem(base)!;
  const before=local.getItem(newestKey);
  old.update({context:"Late AI callback"});old.retrySave();
  if(failure) fail(new Error("offline")); else finish(2);
  await vi.advanceTimersByTimeAsync(10);
  expect(h.save).toHaveBeenCalledTimes(1);
  expect(tab.getItem(base)).toBe(newestKey);
  expect(local.getItem(newestKey)).toBe(before);
  // A refresh before the new debounce must restore the newest edits.
  unmount();hook=render();expect(hook.value.context).toBe("D newest unsaved work");
});

test("closing before debounce prevents a save and preserves recovery",async()=> {
  const {local,tab,render}=setup();let hook=render();
  hook.update({context:"Recover on return"});hook=render();unmount();
  await vi.advanceTimersByTimeAsync(1000);
  expect(h.save).not.toHaveBeenCalled();
  expect(local.getItem(tab.getItem(proposalStorageKey("user","project"))!)).toContain("Recover on return");
  expect(render().value.context).toBe("Recover on return");
});


test("clean editor adopts a newer server draft and saves subsequent edits at its version",async()=> {
  const {render}=setup();render();
  const server={version:2,value:{...a,context:"Remote edit"}};
  render(server);const hook=render(server);
  expect(hook.value.context).toBe("Remote edit");
  h.save.mockResolvedValue(3);hook.update({methodology:"New method"});render(server);
  await vi.advanceTimersByTimeAsync(500);
  expect(h.save.mock.calls[0][0]).toMatchObject({expectedVersion:2,value:{context:"Remote edit",methodology:"New method"}});
});

test("remote updates preserve dirty edits and block stale autosaves including retries",async()=> {
  const {render,local,tab}=setup();let hook=render();
  hook.update({context:"My unsaved work"});render();
  const server={version:2,value:{...a,context:"Remote work"}};
  render(server);hook=render(server);
  expect(hook.value.context).toBe("My unsaved work");expect(hook.message).toContain("newer draft");
  hook.retrySave();render(server);await vi.advanceTimersByTimeAsync(1000);
  expect(h.save).not.toHaveBeenCalled();
  expect(local.getItem(tab.getItem(proposalStorageKey("user","project"))!)).toContain("My unsaved work");
});

test("subscription acknowledgement before save response does not block newer local edits",async()=> {
  const {render}=setup();let finish!:(version:number)=>void;
  h.save.mockImplementationOnce(()=>new Promise<number>(r=>{finish=r;})).mockResolvedValueOnce(3);
  let hook=render();hook.update({context:"B"});render();await vi.advanceTimersByTimeAsync(500);
  const server={version:2,value:{...a,context:"B"}};
  hook=render(server);hook.update({context:"C"});render(server);
  finish(2);await vi.advanceTimersByTimeAsync(10);hook=render(server);
  expect(h.save.mock.calls[1][0]).toMatchObject({expectedVersion:2,value:{context:"C"}});
  expect(hook.message).not.toContain("newer draft");
});

test("remote write during a pending save is reconciled before sending further edits",async()=> {
  const {render}=setup();let finish!:(version:number)=>void;
  h.save.mockImplementationOnce(()=>new Promise<number>(r=>{finish=r;}));
  let hook=render();hook.update({context:"B"});render();await vi.advanceTimersByTimeAsync(500);
  hook.update({context:"C unsaved"});render();
  const server={version:3,value:{...a,context:"Other editor"}};
  render(server);finish(2);await vi.advanceTimersByTimeAsync(10);render(server);hook=render(server);
  await vi.advanceTimersByTimeAsync(1000);
  expect(h.save).toHaveBeenCalledTimes(1);
  expect(hook.value.context).toBe("C unsaved");expect(hook.message).toContain("newer draft");
});

test("reverting before debounce clears saving status without sending a mutation",async()=> {
  const {render}=setup();let hook=render();
  hook.update({context:"B"});hook=render();hook.update({context:"A"});hook=render();
  await vi.advanceTimersByTimeAsync(1000);hook=render();
  expect(h.save).not.toHaveBeenCalled();expect(hook.message).toBe("Draft ready. Changes save automatically.");
});

test("reverting while a request is pending keeps saving status until the revert is acknowledged",async()=> {
  const {render}=setup();let finish!:(version:number)=>void,finishRevert!:(version:number)=>void;
  h.save.mockImplementationOnce(()=>new Promise<number>(r=>{finish=r;}))
    .mockImplementationOnce(()=>new Promise<number>(r=>{finishRevert=r;}));
  let hook=render();hook.update({context:"B"});render();await vi.advanceTimersByTimeAsync(500);
  hook.update({context:"A"});hook=render();expect(hook.message).toBe("Saving draft…");
  finish(2);await vi.advanceTimersByTimeAsync(10);hook=render();expect(hook.message).toBe("Saving draft…");
  finishRevert(3);await vi.advanceTimersByTimeAsync(10);hook=render();expect(hook.message).toBe("Draft saved to project.");
});


test("identical remote content acknowledges unsaved edits without conflict or another write",async()=> {
  const {render}=setup();let hook=render();hook.update({context:"Same work"});render();
  const server={version:2,value:{...a,context:"Same work"}};
  render(server);hook=render(server);await vi.advanceTimersByTimeAsync(1000);
  expect(hook.message).toBe("Draft saved to project.");expect(h.save).not.toHaveBeenCalled();
});

test("clean editor adopts a remote write received while its own save was pending",async()=> {
  const {render}=setup();let finish!:(version:number)=>void;
  h.save.mockImplementationOnce(()=>new Promise<number>(r=>{finish=r;}));
  const hook=render();hook.update({context:"B"});render();await vi.advanceTimersByTimeAsync(500);
  const server={version:3,value:{...a,context:"Newer remote work"}};
  render(server);finish(2);await vi.advanceTimersByTimeAsync(10);render(server);
  expect(render(server).value.context).toBe("Newer remote work");
  expect(h.save).toHaveBeenCalledTimes(1);
});

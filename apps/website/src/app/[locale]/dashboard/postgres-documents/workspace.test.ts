// @vitest-environment jsdom
import {act,createElement,type ReactNode} from "react";
import {createRoot,type Root} from "react-dom/client";
import {afterEach,beforeEach,expect,test,vi} from "vitest";
import {DocumentsWorkspace} from "./workspace";
import {confirmAction,registerAppDialogs,type AppDialogRequest} from "@/lib/app-dialogs";

const boundary=vi.hoisted(()=>({leave:vi.fn(),mutate:vi.fn(),cache:{invalidateQueries:vi.fn(),cancelQueries:vi.fn(),clear:vi.fn()}}));
vi.mock("next/navigation",()=>({useSearchParams:()=>new URLSearchParams(window.location.search)}));
vi.mock("@/lib/postgres/client",()=>({PostgresQueryProvider:({children}:{children:ReactNode})=>children,request:vi.fn(),HttpError:class extends Error{}}));
vi.mock("@tanstack/react-query",()=>({
  useQueryClient:()=>boundary.cache,
  useMutation:()=>({mutate:boundary.mutate}),
  useQuery:({queryKey}:{queryKey:string[]})=>queryKey[0]==="postgres-session"?{data:{user:{id:"student",name:"Student",emailVerified:true}}}:{data:{id:queryKey[3],title:"Saved document",role:"viewer",archived:false}},
  useInfiniteQuery:()=>({data:{pages:[{items:[{id:"one",title:"First document"},{id:"two",title:"Second document"}]}]}}),
}));
vi.mock("../../postgres/workspace",()=>({AuthPanel:()=>null}));
vi.mock("../../postgres/editor",()=>({canLeavePostgresEditor:()=>boundary.leave(),capturePendingEditors:()=>[],PostgresEditor:({project}:{project:{id:string}})=>createElement("div",{"data-document":project.id},project.id)}));
vi.mock("../../postgres/discussions",()=>({DocumentInbox:()=>null}));
vi.mock("../../postgres/document-recovery",()=>({DocumentRecovery:()=>null}));
vi.mock("./history",()=>({DocumentHistory:()=>null}));
vi.mock("./access",()=>({DocumentAccess:()=>null}));

let root:Root,container:HTMLDivElement;
beforeEach(()=>{vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);window.history.replaceState({},"","/dashboard/postgres-documents");container=document.createElement("div");document.body.append(container);root=createRoot(container);boundary.leave.mockReset();boundary.mutate.mockClear();});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.restoreAllMocks();vi.unstubAllGlobals();});
async function render(){await act(async()=>root.render(createElement(DocumentsWorkspace,{google:false,github:false})));}
async function click(label:string){const button=Array.from(container.querySelectorAll("button")).find(value=>value.textContent===label);expect(button).toBeTruthy();await act(async()=>button!.click());}
function deferred(){let resolve!:(value:boolean)=>void;const promise=new Promise<boolean>(done=>{resolve=done;});return{promise,resolve};}

test("document navigation waits for the custom confirmation and cancellation keeps the current page",async()=>{
  const decision=deferred();boundary.leave.mockReturnValue(decision.promise);await render();await click("First document");
  expect(container.querySelector("[data-document]")).toBeNull();expect(window.location.search).toBe("");
  await act(async()=>decision.resolve(false));expect(container.querySelector("[data-document]")).toBeNull();
  boundary.leave.mockResolvedValue(true);await click("First document");expect(container.querySelector("[data-document]")?.getAttribute("data-document")).toBe("one");
});
test("a stale navigation approval cannot replace a more recent document choice",async()=>{
  const first=deferred(),second=deferred();boundary.leave.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);await render();
  await click("First document");await click("Second document");await act(async()=>second.resolve(true));await act(async()=>first.resolve(true));
  expect(container.querySelector("[data-document]")?.getAttribute("data-document")).toBe("two");expect(window.location.search).toBe("?document=two");
});
test("sign-out cannot run while the recovery confirmation is pending or cancelled",async()=>{
  const decision=deferred();boundary.leave.mockReturnValue(decision.promise);await render();await click("Sign out");expect(boundary.mutate).not.toHaveBeenCalled();
  await act(async()=>decision.resolve(false));expect(boundary.mutate).not.toHaveBeenCalled();
  boundary.leave.mockResolvedValue(true);await click("Sign out");expect(boundary.mutate).toHaveBeenCalledOnce();
});
test("browser Back is intercepted before router listeners run and cancellation restores its history position",async()=>{
  boundary.leave.mockResolvedValue(true);await render();await click("First document");
  const decision=deferred();boundary.leave.mockReturnValue(decision.promise);
  const router=vi.fn(),go=vi.spyOn(window.history,"go").mockImplementation(()=>{});
  window.addEventListener("popstate",router);
  try {
    window.history.replaceState({documentIndex:0},"","/dashboard/postgres-documents");
    await act(async()=>window.dispatchEvent(new PopStateEvent("popstate",{state:{documentIndex:0}})));
    expect(router).not.toHaveBeenCalled();expect(container.querySelector("[data-document]")?.getAttribute("data-document")).toBe("one");
    await act(async()=>decision.resolve(false));expect(go).toHaveBeenCalledWith(1);
    expect(container.querySelector("[data-document]")?.getAttribute("data-document")).toBe("one");
  } finally {window.removeEventListener("popstate",router);}
});
test.each(["open","popstate"])("%s cancels an old document mutation dialog only after the navigation guard approves",async kind=>{
  boundary.leave.mockResolvedValue(true);await render();await click("First document");
  const requests:(AppDialogRequest|null)[]=[];
  const unregister=registerAppDialogs(request=>requests.push(request));
  const deleteDocument=vi.fn();
  try {
    const result=confirmAction("Delete the first document?").then(allowed=>{if(allowed)deleteDocument();});
    const stale=requests[0]!;
    const decision=deferred();boundary.leave.mockReturnValue(decision.promise);
    if(kind==="open")await click("All documents");
    else {
      window.history.replaceState({documentIndex:0},"","/dashboard/postgres-documents");
      await act(async()=>window.dispatchEvent(new PopStateEvent("popstate",{state:{documentIndex:0}})));
    }
    expect(requests).toEqual([stale]);
    await act(async()=>decision.resolve(true));
    await result;
    expect(requests.at(-1)).toBeNull();expect(deleteDocument).not.toHaveBeenCalled();
    stale.finish(true);expect(deleteDocument).not.toHaveBeenCalled();
    expect(container.querySelector("[data-document]")).toBeNull();
  } finally {unregister();}
});

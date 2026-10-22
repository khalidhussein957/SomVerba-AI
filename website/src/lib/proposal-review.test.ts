
import {test,expect,vi,afterEach} from "vitest";
const h=vi.hoisted(()=>({cells:[] as unknown[],index:0,revision:0,confirm:vi.fn(),
  value:{baseRevision:0,context:"",studyType:"empirical" as "empirical"|"literature",pairs:[{objective:"Original objective",question:"Question?"}],methodology:"Original method",chapterTitles:["1","2","3","4","5"]}}));
vi.mock("react",()=>({useState:(initial:unknown)=>{const i=h.index++;if(!(i in h.cells))h.cells[i]=initial;return [h.cells[i],(v:unknown)=>{h.cells[i]=v;}];}}));
vi.mock("convex/react",()=>({useQuery:()=>({_id:"user"}),useMutation:()=>h.confirm}));
vi.mock("@convex/_generated/api",()=>({api:{users:{currentUser:{}},academicProjects:{confirmDefencePlan:{}}}}));
vi.mock("@/components/ui/button",()=>({Button:"button"}));
vi.mock("@/lib/utils",()=>({errorMessage:()=>"error"}));
vi.mock("@/lib/proposal-form",async()=>await import("./proposal-form"));
vi.mock("../app/dashboard/projects/[projectId]/_tabs/proposal-builder",()=>({ProposalBuilder:()=>null}));
vi.mock("../app/dashboard/projects/[projectId]/_tabs/use-proposal-autosave",()=>({useProposalAutosave:()=>({value:h.value,
  update:(patch:Partial<typeof h.value>)=>{h.value={...h.value,...patch};},message:"Saved",loadSaved:vi.fn(),retrySave:vi.fn(),recoveries:[],restoreRecovery:vi.fn(),switching:false})}));
import {ProposalPlanEditor} from "../app/dashboard/projects/[projectId]/_tabs/proposal-plan-editor";
// Render component elements without a browser; drive their real event handlers.
type Node={type:unknown;props:Record<string,unknown>};
function nodes(node:unknown):Node[] {
  if(!node || typeof node!=="object")return [];
  if(Array.isArray(node))return node.flatMap(nodes);
  const element=node as Node;
  return [element,...nodes(element.props?.children)];
}
const original=structuredClone(h.value);
afterEach(()=>{h.cells=[];h.index=0;h.revision=0;h.value=structuredClone(original);h.confirm.mockReset();vi.unstubAllGlobals();});
function render(){
  vi.stubGlobal("React",{createElement:(type:unknown,props:object,...children:unknown[])=>({type,props:{...props,children}})});
  h.index=0;
  const element=ProposalPlanEditor({project:{_id:"project",universityGuidelines:"Rules",defence:{revision:h.revision,chapters:5,studyType:"empirical",planConfirmed:false}} as never,chapters:[]} as never);
  const tree=nodes((element.type as (props:unknown)=>unknown)(element.props));
  const checkbox=tree.find(n=>n.props?.type==="checkbox")!;
  const button=tree.find(n=>n.type==="button" && (n.props.children as unknown[])?.[0]==="Confirm plan ")!;
  return {tree,checked:checkbox.props.checked,disabled:button.props.disabled,
    review:()=> (checkbox.props.onChange as (event:unknown)=>void)({target:{checked:true}}),
    confirm:()=> (button.props.onClick as ()=>Promise<void>)()};
}

test.each(["objective","question","methodology","studyType","chapterTitles"] as const)("remote %s changes require renewed review before confirmation",async field=> {
  render().review();expect(render().disabled).toBe(false);
  if(field==="objective" || field==="question")h.value={...h.value,pairs:h.value.pairs.map(p=>({...p,[field]:"Changed remotely"}))};
  else if(field==="methodology")h.value={...h.value,methodology:"Changed remotely"};
  else if(field==="studyType")h.value={...h.value,studyType:"literature"};
  else h.value={...h.value,chapterTitles:["Changed remotely",...h.value.chapterTitles.slice(1)]};
  let form=render();expect(form.checked).toBe(false);expect(form.disabled).toBe(true);
  await form.confirm();expect(h.confirm).not.toHaveBeenCalled();
  form.review();form=render();expect(form.checked).toBe(true);expect(form.disabled).toBe(false);
  h.confirm.mockResolvedValue(null);await form.confirm();
  expect(h.confirm).toHaveBeenCalledWith({projectId:"project",expectedRevision:0,studyType:h.value.studyType,
    objectives:h.value.pairs.map(p=>p.objective),questions:h.value.pairs.map(p=>p.question),methodology:h.value.methodology,chapterTitles:h.value.chapterTitles});
});

test("changed workflow revision requires renewed review of unchanged content",async()=> {
  render().review();h.revision=1;
  let form=render();expect(form.checked).toBe(false);expect(form.disabled).toBe(true);
  form.review();form=render();h.confirm.mockResolvedValue(null);await form.confirm();
  expect(h.confirm.mock.calls[0][0].expectedRevision).toBe(1);
});

test("identical remote plan content retains review despite new object identities",()=> {
  render().review();h.value=structuredClone(h.value);
  expect(render().checked).toBe(true);expect(render().disabled).toBe(false);
});

test("local edits still clear review, including an edit reverted to its original value",()=> {
  render().review();let form=render();
  const change=(text:string)=>{
    const textarea=form.tree.find(n=>n.type==="textarea" && n.props.maxLength===8000)!;
    (textarea.props.onChange as (event:unknown)=>void)({target:{value:text}});form=render();
  };
  change("Local change");expect(form.checked).toBe(false);
  change(original.methodology);expect(form.checked).toBe(false);expect(form.disabled).toBe(true);
});

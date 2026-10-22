/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { beforeEach, expect, test, vi } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import { defenceChapters } from "./defenceWorkflow";
import { parseProposalJson } from "./ai/projectActionsParse";

const model = vi.hoisted(() => ({ text: "", during: null as null | (() => Promise<void>), request: null as null | { system: string; prompt: string } }));
vi.mock("./ai/pipeline", () => ({ startAiRun: vi.fn(async () => ({})) }));
vi.mock("./ai/providers", () => ({ generateAndFinish: vi.fn(async (_run: unknown, request: {system:string;prompt:string}, finish: (text:string)=>Promise<unknown>) => {
  model.request = request;
  await model.during?.();
  return { value: await finish(model.text), result: { model: "test" }, latencyMs: 1 };
}) }));
const proposal = { objectives:["Assess the relationship between water access and attendance"], questions:["How does water access relate to attendance?"],
  methodology:"Subject to access and ethics approval, analyze anonymized records using a documented sampling and analysis plan.",
  assumptions:["Confirm access to records; location and sample size are undecided."], nextSteps:["Discuss feasible access and ethics with the supervisor."] };
beforeEach(() => { model.text=JSON.stringify(proposal); model.during=null; model.request=null; });
const modules = import.meta.glob("./**/*.ts");
async function setup(count:5|7=5) {
  const t=convexTest(schema,modules);
  const ids=await t.run(async ctx=> {
    const owner=await ctx.db.insert("users",{email:"student@test.org"});
    const viewer=await ctx.db.insert("users",{email:"viewer@test.org"});
    const outsider=await ctx.db.insert("users",{email:"outsider@test.org"});
    const workspaceId=await ctx.db.insert("workspaces",{name:"Study",ownerUserId:owner,personal:false});
    await ctx.db.insert("workspaceMembers",{workspaceId,userId:owner,role:"admin"});
    await ctx.db.insert("workspaceMembers",{workspaceId,userId:viewer,role:"viewer"});
    return {owner,viewer,outsider,workspaceId};
  });
  const user=t.withIdentity({subject:ids.owner,issuer:"test"});
  const projectId=await user.mutation(api.academicProjects.create,{workspaceId:ids.workspaceId,title:"Water access and attendance",defence:{chapters:count,rules:"Include objectives, aligned questions, ethics and APA references."}});
  const args={projectId,expectedRevision:0,studyType:"empirical" as const,context:""};
  return {t,user,args,...ids};
}

test.each([5,7] as const)("title and rules produce a reviewable proposal for %i chapters without confirming it", async count=> {
  const x=await setup(count);
  const result=await x.user.action(api.ai.projectActions.buildProposal,x.args);
  expect(result).toEqual({revision:0,proposal});
  expect(model.request?.prompt).toContain("Water access and attendance");
  expect(model.request?.prompt).toContain("ethics and APA");
  expect(model.request?.system).toContain("Never invent completed research");
  const before=await x.user.query(api.academicProjects.get,{projectId:x.args.projectId});
  expect(before?.defence?.planConfirmed).toBe(false);
  expect(before?.researchObjectives).toBeUndefined();
  await x.user.mutation(api.academicProjects.confirmDefencePlan,{projectId:x.args.projectId,expectedRevision:0,studyType:"empirical",
    objectives:proposal.objectives,questions:proposal.questions,methodology:proposal.methodology,chapterTitles:defenceChapters(count)});
  expect((await x.user.query(api.academicProjects.get,{projectId:x.args.projectId}))?.researchObjectives).toEqual(proposal.objectives);
});

test("literature approach and student constraints are sent to the proposal model",async()=> {
  const x=await setup();
  await x.user.action(api.ai.projectActions.buildProposal,{...x.args,studyType:"literature",context:"No access to participants; published evidence only."});
  expect(model.request?.prompt).toContain('"studyType":"literature"');
  expect(model.request?.prompt).toContain("No access to participants");
  expect(model.request?.system).toContain("search, eligibility and synthesis");
});

test("proposal generation requires authentication and editor access",async()=> {
  const x=await setup();
  await expect(x.t.action(api.ai.projectActions.buildProposal,x.args)).rejects.toThrow("authenticated");
  for(const id of [x.viewer,x.outsider]) await expect(x.t.withIdentity({subject:id,issuer:"test"}).action(api.ai.projectActions.buildProposal,x.args)).rejects.toThrow();
  expect(model.request).toBeNull();
});

test("changed rules and revoked access reject delayed proposal suggestions",async()=> {
  const x=await setup();
  model.during=async()=> { await x.user.mutation(api.academicProjects.update,{projectId:x.args.projectId,patch:{universityGuidelines:"New requirements"}}); };
  await expect(x.user.action(api.ai.projectActions.buildProposal,x.args)).rejects.toThrow("changed");
  model.during=async()=> { await x.t.run(async ctx=> {
    const member=await ctx.db.query("workspaceMembers").withIndex("by_workspace_and_user",q=>q.eq("workspaceId",x.workspaceId).eq("userId",x.owner)).unique();
    await ctx.db.patch(member!._id,{role:"viewer"}); await ctx.db.patch(x.workspaceId,{ownerUserId:x.outsider});
  }); };
  await expect(x.user.action(api.ai.projectActions.buildProposal,{...x.args,expectedRevision:1})).rejects.toThrow();
});

test("invalid input, archived projects and malformed responses leave the plan untouched",async()=> {
  const x=await setup();
  await expect(x.user.action(api.ai.projectActions.buildProposal,{...x.args,context:"x".repeat(4001)})).rejects.toThrow("4,000");
  model.text='{"objectives":[]}';
  await expect(x.user.action(api.ai.projectActions.buildProposal,x.args)).rejects.toThrow();
  expect((await x.user.query(api.academicProjects.get,{projectId:x.args.projectId}))?.defence?.revision).toBe(0);
  await x.t.run(ctx=>ctx.db.patch(x.args.projectId,{status:"archived"}));
  await expect(x.user.action(api.ai.projectActions.buildProposal,x.args)).rejects.toThrow("active");
});

test("proposal parser rejects mismatched, empty and oversized fields and accepts fenced JSON",()=> {
  expect(parseProposalJson("```json\n"+JSON.stringify(proposal)+"\n```")).toEqual(proposal);
  for(const value of [null,[],{...proposal,questions:[]},{...proposal,questions:["one","two"]},{...proposal,methodology:" "},{...proposal,methodology:"x".repeat(8001)},{...proposal,objectives:[42]},{...proposal,nextSteps:[]}]) {
    expect(()=>parseProposalJson(JSON.stringify(value))).toThrow();
  }
});


test("refinement includes earlier suggestion and current unsaved edits, including cleared fields", async () => {
  const x = await setup();
  const first = await x.user.action(api.ai.projectActions.buildProposal, x.args);
  const currentDraft = { objectives: ["Student revised objective"], questions: ["Student revised question?"], methodology: "" };
  await x.user.action(api.ai.projectActions.buildProposal, { ...x.args, context: "Replace the earlier survey with interviews", previousProposal: first.proposal, currentDraft });
  const input = JSON.parse(model.request!.prompt);
  expect(input.previousProposal).toEqual(first.proposal);
  expect(input.currentObjectives).toEqual(currentDraft.objectives);
  expect(input.currentQuestions).toEqual(currentDraft.questions);
  expect(input.currentMethodology).toBe("");
  expect((await x.user.query(api.academicProjects.get, { projectId: x.args.projectId }))?.defence?.planConfirmed).toBe(false);
});

test("multiline suggestions normalize to one item and confirmation rejects unpaired or cleared fields", async () => {
  const x = await setup();
  const parsed = parseProposalJson(JSON.stringify({ ...proposal, objectives: ["Assess water\n access"], questions: ["How does water\r\naccess matter?"] }));
  expect(parsed.objectives).toEqual(["Assess water access"]);
  expect(parsed.questions).toEqual(["How does water access matter?"]);
  const args = { projectId:x.args.projectId, expectedRevision:0, studyType:"empirical" as const, objectives:parsed.objectives, questions:parsed.questions, methodology:parsed.methodology, chapterTitles:defenceChapters(5) };
  for (const patch of [{objectives:["one","two"]}, {objectives:["one\ntwo"]}, {questions:[""]}, {methodology:""}]) {
    await expect(x.user.mutation(api.academicProjects.confirmDefencePlan, {...args,...patch})).rejects.toThrow();
  }
  expect((await x.user.query(api.academicProjects.get,{projectId:x.args.projectId}))?.defence?.revision).toBe(0);
  await x.user.mutation(api.academicProjects.confirmDefencePlan,args);
});

test("refinement inputs are bounded before invoking the provider",async()=> {
  const x=await setup();
  await expect(x.user.action(api.ai.projectActions.buildProposal,{...x.args,currentDraft:{objectives:["x".repeat(1001)],questions:[],methodology:""}})).rejects.toThrow("limits");
  await expect(x.user.action(api.ai.projectActions.buildProposal,{...x.args,previousProposal:{...proposal,questions:[]}})).rejects.toThrow();
  expect(model.request).toBeNull();
});

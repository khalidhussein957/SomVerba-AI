/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import { defenceChapters } from "./defenceWorkflow";
import type { Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.ts");
async function setup(count: 5 | 7 = 5) {
  const t = convexTest(schema, modules);
  const ids = await t.run(async ctx => {
    const userId = await ctx.db.insert("users", { email: "student@test.org" });
    const viewer = await ctx.db.insert("users", { email: "viewer@test.org" });
    const outsider = await ctx.db.insert("users", { email: "outsider@test.org" });
    const workspaceId = await ctx.db.insert("workspaces", { name: "Student", ownerUserId: userId, personal: false });
    await ctx.db.insert("workspaceMembers", { workspaceId, userId, role: "admin" });
    await ctx.db.insert("workspaceMembers", { workspaceId, userId: viewer, role: "viewer" });
    return { userId, viewer, outsider, workspaceId };
  });
  const user = t.withIdentity({ subject: ids.userId, issuer: "test" });
  const projectId = await user.mutation(api.academicProjects.create, {
    workspaceId: ids.workspaceId, title: "Water access and student attendance",
    defence: { chapters: count, rules: "Use the approved chapter structure and APA references." },
  });
  const sections = await user.query(api.outlines.list, { projectId });
  const revision = async () => (await user.query(api.academicProjects.get, { projectId }))!.defence!.revision;
  const plan = async (studyType: "empirical" | "literature" = "empirical") => user.mutation(api.academicProjects.confirmDefencePlan, {
    projectId, expectedRevision: await revision(), studyType, objectives: ["Examine water access and attendance"], questions: ["How are they related?"],
    methodology: "Analyze anonymized attendance records with a documented sampling procedure.", chapterTitles: defenceChapters(count),
  });
  const write = async (index: number, text = `Actual draft for chapter ${index + 1}`) => user.mutation(api.outlines.update, {
    sectionId: sections[index]._id, expectedRevision: await revision(), patch: { generatedText: text, status: "drafted" },
  });
  const approve = async (index: number) => user.mutation(api.outlines.approveChapter, {
    sectionId: sections[index]._id, expectedRevision: await revision(), confirmed: true,
  });
  const source = async (uploaded = true) => t.run(async ctx => {
    const storageId = await ctx.storage.store(new Blob(["Anonymized analysis report"]));
    const fileId = uploaded ? await ctx.db.insert("files", { userId: ids.userId, workspaceId: ids.workspaceId,
      storageId, name: "analysis.pdf", contentType: "application/pdf", size: 26, processingStatus: "done", updatedAt: 1 }) : undefined;
    return await ctx.db.insert("researchSources", { workspaceId: ids.workspaceId, userId: ids.userId,
      title: "Analysis report", content: "Observed attendance and limitations", fileId, updatedAt: 1 });
  });
  const evidence = async (sourceId: Id<"researchSources">) => user.mutation(api.academicProjects.recordDefenceData, {
    projectId, expectedRevision: await revision(), sourceId, analysis: "Actual anonymized analysis. Describe findings and missing observations without imputation.", attested: true,
  });
  return { t, user, ...ids, projectId, sections, revision, plan, write, approve, source, evidence };
}

test.each([5, 7] as const)("title and rules start a %i-chapter book, approved chapters export in order", async count => {
  const x = await setup(count);
  expect(x.sections).toHaveLength(count);
  expect(x.sections.map(c => c.title)).toEqual(defenceChapters(count));
  const project = await x.user.query(api.academicProjects.get, { projectId: x.projectId });
  expect(project?.defence?.planConfirmed).toBe(false);
  expect(project?.universityGuidelines).toContain("APA");
  await x.plan();
  await x.evidence(await x.source());
  for (let i = 0; i < count; i++) { await x.write(i); await x.approve(i); }
  const book = await x.user.mutation(api.academicProjects.prepareDefenceBook, { projectId: x.projectId });
  expect(book).toContain(`Chapter ${count}: Conclusions and recommendations`);
  expect(book).toContain(`Actual draft for chapter ${count}`);
  expect(book.indexOf("Chapter 1:")).toBeLessThan(book.indexOf(`Chapter ${count}:`));
  expect((await x.user.query(api.academicProjects.get, { projectId: x.projectId }))?.status).toBe("complete");
});

test("plan and sequential approval gates apply to manual and AI drafting", async () => {
  const x = await setup();
  await expect(x.write(0)).rejects.toThrow("Confirm");
  await expect(x.t.query(internal.academicProjectsInternal.getSectionForAi, { sectionId: x.sections[0]._id, userId: x.userId })).rejects.toThrow("Confirm");
  await x.plan();
  await expect(x.approve(0)).rejects.toThrow("Write");
  await expect(x.write(1)).rejects.toThrow("preceding");
  await x.write(0); await x.approve(0); await x.write(1);
  await expect(x.user.mutation(api.outlines.update, { sectionId: x.sections[1]._id, expectedRevision: await x.revision(), patch: { status: "reviewed" } })).rejects.toThrow("guide");
  await expect(x.user.mutation(api.academicProjects.update, { projectId: x.projectId, patch: { status: "complete" } })).rejects.toThrow("approvals");
});

test("results require genuine uploaded evidence and explicit attestation", async () => {
  const x = await setup(); await x.plan();
  for (let i = 0; i < 3; i++) { await x.write(i); await x.approve(i); }
  await expect(x.write(3)).rejects.toThrow("real research evidence");
  await expect(x.evidence(await x.source(false))).rejects.toThrow("uploaded");
  const sourceId = await x.source();
  await expect(x.user.mutation(api.academicProjects.recordDefenceData, { projectId: x.projectId, expectedRevision: await x.revision(), sourceId, analysis: "Actual results", attested: false })).rejects.toThrow("genuine");
  await x.evidence(sourceId); await x.write(3);
  const bundle = await x.t.query(internal.academicProjectsInternal.getSectionForAi, { sectionId: x.sections[3]._id, userId: x.userId });
  expect(bundle?.project.defence?.data?.analysis).toContain("Actual anonymized analysis");
  await x.t.run(ctx => ctx.db.delete(sourceId));
  await expect(x.approve(3)).rejects.toThrow("missing");
});

test("literature studies require a real saved source but not fabricated empirical data", async () => {
  const x = await setup(); await x.plan("literature");
  await x.evidence(await x.source(false));
  for (let i = 0; i < 4; i++) { await x.write(i); await x.approve(i); }
});

test("foreign evidence and viewers cannot bypass the workflow", async () => {
  const x = await setup(); await x.plan();
  const foreign = await x.t.run(async ctx => {
    const workspaceId = await ctx.db.insert("workspaces", { name: "Other", ownerUserId: x.outsider, personal: true });
    return ctx.db.insert("researchSources", { userId: x.outsider, workspaceId, title: "Private", content: "secret", updatedAt: 1 });
  });
  await expect(x.evidence(foreign)).rejects.toThrow("another document");
  for (const userId of [x.viewer, x.outsider]) {
    const other = x.t.withIdentity({ subject: userId, issuer: "test" });
    await expect(other.mutation(api.outlines.approveChapter, { sectionId: x.sections[0]._id, expectedRevision: await x.revision(), confirmed: true })).rejects.toThrow();
    await expect(other.mutation(api.academicProjects.recordDefenceData, { projectId: x.projectId, expectedRevision: await x.revision(), sourceId: foreign, analysis: "Fake", attested: true })).rejects.toThrow();
    await expect(other.mutation(api.academicProjects.prepareDefenceBook, { projectId: x.projectId })).rejects.toThrow();
  }
  await expect(x.t.query(internal.academicProjectsInternal.getSectionForAi, { sectionId: x.sections[0]._id, userId: x.viewer })).rejects.toThrow();
});

test("editing approved content reopens it and later chapters and rejects stale AI output", async () => {
  const x = await setup(); await x.plan(); await x.evidence(await x.source());
  for (let i = 0; i < 5; i++) { await x.write(i); await x.approve(i); }
  await x.user.mutation(api.academicProjects.prepareDefenceBook, { projectId: x.projectId });
  const oldRevision = await x.revision();
  await x.write(1, "Corrected literature review");
  const chapters = await x.user.query(api.outlines.list, { projectId: x.projectId });
  expect(chapters[0].approvedAt).toBeDefined();
  expect(chapters.slice(1).every(c => c.approvedAt === undefined)).toBe(true);
  await expect(x.user.mutation(api.academicProjects.prepareDefenceBook, { projectId: x.projectId })).rejects.toThrow("every chapter");
  await expect(x.t.mutation(internal.academicProjectsInternal.setSectionDraft, {
    sectionId: chapters[1]._id, text: "Stale model output", userId: x.userId, expectedRevision: oldRevision,
  })).rejects.toThrow("changed");
  expect((await x.user.query(api.outlines.get, { sectionId: chapters[1]._id }))?.generatedText).toBe("Corrected literature review");
});

test("rules changes and project copies reset approvals and data confirmation", async () => {
  const x = await setup(); await x.plan(); await x.evidence(await x.source());
  await x.write(0); await x.approve(0);
  const copy = await x.user.mutation(api.academicProjects.duplicate, { projectId: x.projectId });
  expect((await x.user.query(api.academicProjects.get, { projectId: copy }))?.defence).toMatchObject({ planConfirmed: false });
  expect((await x.user.query(api.academicProjects.get, { projectId: copy }))?.defence?.data).toBeUndefined();
  expect((await x.user.query(api.outlines.list, { projectId: copy })).every(c => c.approvedAt === undefined)).toBe(true);
  await x.user.mutation(api.academicProjects.update, { projectId: x.projectId, patch: { universityGuidelines: "Revised rules" } });
  const project = await x.user.query(api.academicProjects.get, { projectId: x.projectId });
  expect(project?.defence?.planConfirmed).toBe(false);
  expect(project?.defence?.data).toBeUndefined();
  await expect(x.write(0)).rejects.toThrow("Confirm");
});

test("the fixed chapter structure cannot be deleted, reordered, or replaced", async () => {
  const x = await setup();
  await expect(x.user.mutation(api.outlines.create, { projectId: x.projectId, title: "Bypass" })).rejects.toThrow("guide");
  await expect(x.user.mutation(api.outlines.remove, { sectionId: x.sections[0]._id })).rejects.toThrow("cannot be removed");
  await expect(x.user.mutation(api.outlines.reorder, { projectId: x.projectId, orderedIds: x.sections.map(s => s._id).reverse() })).rejects.toThrow("fixed order");
  await expect(x.t.mutation(internal.outlines.replaceAll, { projectId: x.projectId, userId: x.userId, sections: [{ title: "Fake results" }] })).rejects.toThrow("guide");
});

test("stale approvals are rejected and data replacement reopens result chapters", async () => {
  const x = await setup(); await x.plan(); const source = await x.source(); await x.evidence(source);
  for (let i = 0; i < 5; i++) { await x.write(i); await x.approve(i); }
  const revision = await x.revision();
  await x.evidence(source);
  const chapters = await x.user.query(api.outlines.list, { projectId: x.projectId });
  expect(chapters.slice(0, 3).every(c => c.approvedAt !== undefined)).toBe(true);
  expect(chapters.slice(3).every(c => c.approvedAt === undefined)).toBe(true);
  await expect(x.user.mutation(api.outlines.approveChapter, { sectionId: chapters[3]._id, expectedRevision: revision, confirmed: true })).rejects.toThrow("changed");
});

test("current AI drafts persist, but revoked editor access prevents delayed writes", async () => {
  const x = await setup(); await x.plan();
  await x.t.mutation(internal.academicProjectsInternal.setSectionDraft, {
    sectionId: x.sections[0]._id, userId: x.userId, expectedRevision: await x.revision(), text: "Current evidence-based draft",
  });
  expect((await x.user.query(api.outlines.get, { sectionId: x.sections[0]._id }))?.generatedText).toBe("Current evidence-based draft");
  const revision = await x.revision();
  await x.t.run(async ctx => {
    const membership = (await ctx.db.query("workspaceMembers").collect()).find(m => m.userId === x.userId)!;
    await ctx.db.patch(membership._id, { role: "viewer" });
    // Ownership is also a role source; transfer it to model a genuine revocation.
    await ctx.db.patch(x.workspaceId, { ownerUserId: x.outsider });
  });
  await expect(x.t.mutation(internal.academicProjectsInternal.setSectionDraft, {
    sectionId: x.sections[0]._id, userId: x.userId, expectedRevision: revision, text: "Delayed unauthorized draft",
  })).rejects.toThrow();
});

test("rules and complete chapter titles are required when confirming a plan", async () => {
  const x = await setup();
  await expect(x.user.mutation(api.academicProjects.confirmDefencePlan, {
    projectId: x.projectId, expectedRevision: await x.revision(), studyType: "empirical", objectives: ["Objective"], questions: ["Question?"], methodology: "Method",
    chapterTitles: ["Only one chapter"],
  })).rejects.toThrow("every chapter");
  await x.user.mutation(api.academicProjects.update, { projectId: x.projectId, patch: { universityGuidelines: null } });
  await expect(x.plan()).rejects.toThrow("university rules");
});


test("selected evidence reaches drafting with attribution beyond generic source limits", async () => {
  const x = await setup(); await x.plan();
  for (let i = 0; i < 4; i++) await x.source(false);
  const sourceId = await x.source();
  await x.t.run(async ctx => {
    const source = (await ctx.db.get(sourceId))!;
    await ctx.db.patch(sourceId, { title: "Selected attendance report", authors: ["Research team"], year: 2026 });
    await ctx.db.insert("fileChunks", { fileId: source.fileId!, sourceId, workspaceId: x.workspaceId,
      chunkIndex: 0, content: "Observed attendance was 87 percent. UNIQUE_REPORT_FINDING" });
  });
  await x.evidence(sourceId);
  for(let i=0;i<3;i++) { await x.write(i); await x.approve(i); }
  const bundle = await x.t.query(internal.academicProjectsInternal.getSectionForAi, {sectionId:x.sections[3]._id,userId:x.userId});
  expect(bundle?.evidenceContext).toContain("UNIQUE_REPORT_FINDING");
  expect(bundle?.evidenceContext).toContain("Selected attendance report");
  expect(bundle?.evidenceContext).toContain(sourceId);
  expect(bundle?.evidenceContext).toContain("Research team");
  expect(bundle?.evidenceContext).not.toContain("Observed attendance and limitations");
});

test("stale plan and evidence submissions cannot overwrite newer research decisions", async () => {
  const x = await setup(); await x.plan(); const sourceId = await x.source();
  const oldRevision = await x.revision();
  await x.plan("literature");
  const current = await x.user.query(api.academicProjects.get, {projectId:x.projectId});
  await expect(x.user.mutation(api.academicProjects.confirmDefencePlan, {
    projectId:x.projectId, expectedRevision:oldRevision, studyType:"empirical", objectives:["Old"], questions:["Old?"], methodology:"Old",chapterTitles:defenceChapters(5),
  })).rejects.toThrow("changed");
  await expect(x.user.mutation(api.academicProjects.recordDefenceData, {
    projectId:x.projectId, expectedRevision:oldRevision,sourceId,analysis:"Old findings",attested:true,
  })).rejects.toThrow("changed");
  expect(await x.user.query(api.academicProjects.get, {projectId:x.projectId})).toEqual(current);
  await x.evidence(sourceId);
  expect((await x.user.query(api.academicProjects.get, {projectId:x.projectId}))?.defence?.data?.sourceId).toBe(sourceId);
});

test("evidence pagination reaches every source beyond 200 and retrieves a saved selection", async () => {
  const x = await setup();
  const oldest = await x.source();
  await x.t.run(async ctx => { for(let i=0;i<205;i++) await ctx.db.insert("researchSources", {
    workspaceId:x.workspaceId,userId:x.userId,title:`Reference ${i}`,content:"Evidence",updatedAt:1,
  }); });
  const newest = await x.source();
  let page = await x.user.query(api.researchSources.listPageForWorkspace, {workspaceId:x.workspaceId,paginationOpts:{numItems:50,cursor:null}});
  expect(page.page.some(s=>s._id===newest)).toBe(true);
  expect(page.page.some(s=>s._id===oldest)).toBe(false);
  expect((await x.user.query(api.researchSources.get,{sourceId:oldest}))?._id).toBe(oldest);
  const ids = page.page.map(s=>s._id);
  while(!page.isDone) {
    page = await x.user.query(api.researchSources.listPageForWorkspace, {workspaceId:x.workspaceId,paginationOpts:{numItems:50,cursor:page.continueCursor}});
    ids.push(...page.page.map(s=>s._id));
  }
  expect(new Set(ids).size).toBe(207);
  expect(ids).toContain(oldest);
  await expect(x.t.withIdentity({subject:x.outsider,issuer:"test"}).query(api.researchSources.get,{sourceId:oldest})).rejects.toThrow();
});

test("missing evidence blocks approval and completion even for legacy approved drafts", async () => {
  const x = await setup(); await x.plan(); await x.evidence(await x.source());
  await x.write(0,"Introduction [ evidence needed ]");
  await expect(x.approve(0)).rejects.toThrow("Resolve");
  expect((await x.user.query(api.outlines.get,{sectionId:x.sections[0]._id}))?.approvedAt).toBeUndefined();
  for(let i=0;i<5;i++) { await x.write(i); await x.approve(i); }
  await x.t.run(ctx=>ctx.db.patch(x.sections[4]._id,{generatedText:"Conclusion [EVIDENCE NEEDED]"}));
  await expect(x.user.mutation(api.academicProjects.prepareDefenceBook,{projectId:x.projectId})).rejects.toThrow("Resolve");
  expect((await x.user.query(api.academicProjects.get,{projectId:x.projectId}))?.status).not.toBe("complete");
  await x.write(4,"Conclusions supported by the recorded evidence"); await x.approve(4);
  await expect(x.user.mutation(api.academicProjects.prepareDefenceBook,{projectId:x.projectId})).resolves.toContain("Conclusions supported");
});


function unfinishedDraft() {
  return { baseRevision: 0, context: "Only public records are accessible", studyType: "empirical" as const,
    pairs: [{objective: "", question: "What affects attendance?"}], methodology: "", chapterTitles: defenceChapters(5),
    suggestion: { revision: 0, studyType: "empirical" as const, inputKey: "original inputs",
      proposal: { objectives:["Assess attendance"],questions:["What affects attendance?"],methodology:"Proposed analysis",assumptions:["Access needs confirmation"],nextSteps:["Ask supervisor"] } } };
}

test.each([5, 7] as const)("%i-chapter proposal draft restores context, suggestions and empty edits without confirming a plan", async count => {
  const x=await setup(count); const value={...unfinishedDraft(),chapterTitles:defenceChapters(count)};
  expect(await x.user.mutation(api.academicProjects.saveProposalDraft,{projectId:x.projectId,expectedVersion:0,value})).toBe(1);
  const resumed=x.t.withIdentity({subject:x.userId,issuer:"test"});
  const project=await resumed.query(api.academicProjects.get,{projectId:x.projectId});
  expect(project?.proposalDraft).toEqual({version:1,value});
  expect(project?.defence?.planConfirmed).toBe(false);
  expect(project?.defence?.revision).toBe(0);
  expect(project?.researchObjectives).toBeUndefined();
});

test("stale proposal autosaves cannot overwrite a newer draft",async()=> {
  const x=await setup(); const value=unfinishedDraft();
  await x.user.mutation(api.academicProjects.saveProposalDraft,{projectId:x.projectId,expectedVersion:0,value});
  await expect(x.user.mutation(api.academicProjects.saveProposalDraft,{projectId:x.projectId,expectedVersion:0,value:{...value,context:"Stale tab"}})).rejects.toThrow("Another session");
  expect((await x.user.query(api.academicProjects.get,{projectId:x.projectId}))?.proposalDraft?.value.context).toBe(value.context);
  await expect(x.user.mutation(api.academicProjects.saveProposalDraft,{projectId:x.projectId,expectedVersion:1,value:{...value,context:"Latest edit"}})).resolves.toBe(2);
});

test("draft saves preserve approvals, survive rules changes and do not copy into duplicate projects",async()=> {
  const x=await setup(); await x.plan(); await x.write(0); await x.approve(0);
  const revision=await x.revision();
  await x.user.mutation(api.academicProjects.saveProposalDraft,{projectId:x.projectId,expectedVersion:0,value:unfinishedDraft()});
  expect(await x.revision()).toBe(revision);
  expect((await x.user.query(api.outlines.get,{sectionId:x.sections[0]._id}))?.approvedAt).toBeDefined();
  await x.user.mutation(api.academicProjects.update,{projectId:x.projectId,patch:{universityGuidelines:"New requirements"}});
  expect((await x.user.query(api.academicProjects.get,{projectId:x.projectId}))?.proposalDraft?.value).toEqual(unfinishedDraft());
  const copy=await x.user.mutation(api.academicProjects.duplicate,{projectId:x.projectId});
  expect((await x.user.query(api.academicProjects.get,{projectId:copy}))?.proposalDraft).toBeUndefined();
});

test("proposal draft saves reject viewers, outsiders, archived projects and oversized payloads",async()=> {
  const x=await setup(); const args={projectId:x.projectId,expectedVersion:0,value:unfinishedDraft()};
  for(const userId of [x.viewer,x.outsider]) await expect(x.t.withIdentity({subject:userId,issuer:"test"}).mutation(api.academicProjects.saveProposalDraft,args)).rejects.toThrow();
  await expect(x.user.mutation(api.academicProjects.saveProposalDraft,{...args,value:{...args.value,context:"x".repeat(4001)}})).rejects.toThrow("limits");
  await expect(x.user.mutation(api.academicProjects.saveProposalDraft,{...args,value:{...args.value,chapterTitles:["Only one"]}})).rejects.toThrow("every chapter");
  await x.t.run(ctx=>ctx.db.patch(x.projectId,{status:"archived"}));
  await expect(x.user.mutation(api.academicProjects.saveProposalDraft,args)).rejects.toThrow("active");
});


test.each(["x", "\u0000", "\uFFFF"])("maximum supported draft and suggestion save and resume with %j text",async char=> {
  const x=await setup(7),items=Array(10).fill(char.repeat(1000));
  const draft={objectives:items,questions:items,methodology:char.repeat(8000)};
  const value={...unfinishedDraft(),context:char.repeat(4000),pairs:items.map(objective=>({objective,question:objective})),
    methodology:draft.methodology,chapterTitles:Array(7).fill(char.repeat(1000)),
    suggestion:{revision:0,studyType:"empirical" as const,
      inputKey:JSON.stringify({revision:0,studyType:"empirical",context:char.repeat(4000),draft}),
      proposal:{...draft,assumptions:items,nextSteps:items}}};
  expect(JSON.stringify(value).length).toBeGreaterThan(100000);
  expect(await x.user.mutation(api.academicProjects.saveProposalDraft,{projectId:x.projectId,expectedVersion:0,value})).toBe(1);
  expect((await x.user.query(api.academicProjects.get,{projectId:x.projectId}))?.proposalDraft).toEqual({version:1,value});
  await expect(x.user.mutation(api.academicProjects.saveProposalDraft,{projectId:x.projectId,expectedVersion:1,
    value:{...value,suggestion:{...value.suggestion,inputKey:"x".repeat(200001)}}})).rejects.toThrow("Invalid saved suggestion");
});

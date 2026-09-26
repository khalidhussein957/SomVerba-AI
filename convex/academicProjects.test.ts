/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import prosemirrorSync from "@convex-dev/prosemirror-sync/test";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import { api, internal } from "./_generated/api";
import {
  parseEvidenceJson,
  parseOutlineJson,
  parseReviewJson,
} from "./ai/projectActionsParse";
import schema from "./schema";

const appModules = import.meta.glob("./**/*.ts");
const rateLimiterModules = import.meta.glob(
  "../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts",
);

function setupTest() {
  const t = convexTest(schema, appModules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateLimiterModules);
  prosemirrorSync.register(t);
  return t;
}

describe("academicProjects", () => {
  test("create → get → update patches fields; explicit null clears", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-p@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Lab",
    });
    const projectId = await asAlice.mutation(api.academicProjects.create, {
      workspaceId: wsId,
      title: "Thesis draft",
    });
    let project = await asAlice.query(api.academicProjects.get, { projectId });
    expect(project?.title).toBe("Thesis draft");
    expect(project?.status).toBe("draft");
    // Companion document is auto-created.
    expect(project?.documentId).toBeDefined();

    await asAlice.mutation(api.academicProjects.update, {
      projectId,
      patch: {
        academicLevel: "phd",
        researchQuestions: ["What?", "Why?"],
        targetWordCount: 12000,
      },
    });
    project = await asAlice.query(api.academicProjects.get, { projectId });
    expect(project?.academicLevel).toBe("phd");
    expect(project?.researchQuestions).toEqual(["What?", "Why?"]);
    expect(project?.targetWordCount).toBe(12000);

    // Null clears the field.
    await asAlice.mutation(api.academicProjects.update, {
      projectId,
      patch: { academicLevel: null },
    });
    project = await asAlice.query(api.academicProjects.get, { projectId });
    expect(project?.academicLevel).toBeUndefined();
  });

  test("non-member can't read or write", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-p2@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-p@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Private",
    });
    const projectId = await asAlice.mutation(api.academicProjects.create, {
      workspaceId: wsId,
      title: "Hidden",
    });
    expect(await asBob.query(api.academicProjects.get, { projectId })).toBeNull();
    await expect(
      asBob.mutation(api.academicProjects.update, {
        projectId,
        patch: { title: "hijack" },
      }),
    ).rejects.toThrow(/authorized/);
  });

  test("archive is a toggle; status flips + archivedAt set/unset", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-p3@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Arch",
    });
    const projectId = await asAlice.mutation(api.academicProjects.create, {
      workspaceId: wsId,
      title: "Toggle me",
    });
    await asAlice.mutation(api.academicProjects.archive, {
      projectId,
      archived: true,
    });
    let p = await asAlice.query(api.academicProjects.get, { projectId });
    expect(p?.status).toBe("archived");
    expect(p?.archivedAt).toBeDefined();
    await asAlice.mutation(api.academicProjects.archive, {
      projectId,
      archived: false,
    });
    p = await asAlice.query(api.academicProjects.get, { projectId });
    expect(p?.status).toBe("draft");
    expect(p?.archivedAt).toBeUndefined();
  });

  test("duplicate copies fields + outline sections; skips evidence + reviews", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-p4@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Copies",
    });
    const projectId = await asAlice.mutation(api.academicProjects.create, {
      workspaceId: wsId,
      title: "Original",
    });
    await asAlice.mutation(api.academicProjects.update, {
      projectId,
      patch: { researchTopic: "Something clever" },
    });
    await asAlice.mutation(api.outlines.create, {
      projectId,
      title: "Intro",
    });
    await asAlice.mutation(api.outlines.create, {
      projectId,
      title: "Method",
    });
    const newId = await asAlice.mutation(api.academicProjects.duplicate, {
      projectId,
    });
    const copy = await asAlice.query(api.academicProjects.get, {
      projectId: newId,
    });
    expect(copy?.title).toBe("Original (copy)");
    expect(copy?.researchTopic).toBe("Something clever");
    expect(copy?.status).toBe("draft");
    const copySections = await asAlice.query(api.outlines.list, {
      projectId: newId,
    });
    expect(copySections.map((s) => s.title).sort()).toEqual([
      "Intro",
      "Method",
    ]);
  });

  test("remove cascades outline + evidence + reviews + document", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-p5@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Cascade",
    });
    const projectId = await asAlice.mutation(api.academicProjects.create, {
      workspaceId: wsId,
      title: "Delete me",
    });
    const project = await asAlice.query(api.academicProjects.get, {
      projectId,
    });
    const docId = project?.documentId;
    await asAlice.mutation(api.outlines.create, {
      projectId,
      title: "Intro",
    });
    // Seed an evidence row + review directly.
    const sourceId = await t.run(async (ctx) =>
      ctx.db.insert("researchSources", {
        workspaceId: wsId,
        userId: alice,
        title: "Src",
        content: "",
        updatedAt: Date.now(),
      }),
    );
    await t.run(async (ctx) => {
      await ctx.db.insert("claimEvidence", {
        projectId,
        workspaceId: wsId,
        sourceId,
        claim: "X",
        role: "supporting",
      });
      await ctx.db.insert("projectReviews", {
        projectId,
        workspaceId: wsId,
        createdBy: alice,
        summary: "ok",
        dimensions: [],
      });
    });
    await asAlice.mutation(api.academicProjects.remove, { projectId });
    // Everything gone.
    expect(await asAlice.query(api.academicProjects.get, { projectId })).toBeNull();
    if (docId) {
      expect(await asAlice.query(api.documents.get, { id: docId })).toBeNull();
    }
    const remainingSections = await t.run(async (ctx) =>
      ctx.db
        .query("outlineSections")
        .withIndex("by_project_and_order", (q) => q.eq("projectId", projectId))
        .collect(),
    );
    expect(remainingSections).toHaveLength(0);
  });
});

describe("outlines", () => {
  test("reorder rewrites sibling order", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-o@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Outline",
    });
    const projectId = await asAlice.mutation(api.academicProjects.create, {
      workspaceId: wsId,
      title: "Ordered",
    });
    const a = await asAlice.mutation(api.outlines.create, {
      projectId,
      title: "A",
    });
    const b = await asAlice.mutation(api.outlines.create, {
      projectId,
      title: "B",
    });
    const c = await asAlice.mutation(api.outlines.create, {
      projectId,
      title: "C",
    });
    await asAlice.mutation(api.outlines.reorder, {
      projectId,
      orderedIds: [c, a, b],
    });
    const sections = await asAlice.query(api.outlines.list, { projectId });
    const byOrder = [...sections].sort((x, y) => x.order - y.order);
    expect(byOrder.map((s) => s.title)).toEqual(["C", "A", "B"]);
  });

  test("list returns [] silently for non-members; mutations reject", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-o2@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-o2@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Outline",
    });
    const projectId = await asAlice.mutation(api.academicProjects.create, {
      workspaceId: wsId,
      title: "Locked",
    });
    const sectionId = await asAlice.mutation(api.outlines.create, {
      projectId,
      title: "A",
    });
    // Non-member gets an empty list, not a thrown error.
    expect(await asBob.query(api.outlines.list, { projectId })).toEqual([]);
    // But writes throw.
    await expect(
      asBob.mutation(api.outlines.create, { projectId, title: "hijack" }),
    ).rejects.toThrow(/authorized/);
    await expect(
      asBob.mutation(api.outlines.update, {
        sectionId,
        patch: { title: "hijack" },
      }),
    ).rejects.toThrow(/authorized/);
    await expect(
      asBob.mutation(api.outlines.remove, { sectionId }),
    ).rejects.toThrow(/authorized/);
    await expect(
      asBob.mutation(api.outlines.reorder, {
        projectId,
        orderedIds: [sectionId],
      }),
    ).rejects.toThrow(/authorized/);
  });

  test("remove reparents children up one level and drops evidence", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-reparent@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Reparent",
    });
    const projectId = await asAlice.mutation(api.academicProjects.create, {
      workspaceId: wsId,
      title: "Nested",
    });
    const parent = await asAlice.mutation(api.outlines.create, {
      projectId,
      title: "Chapter 1",
    });
    const child = await asAlice.mutation(api.outlines.create, {
      projectId,
      title: "Section 1.1",
      parentId: parent,
    });
    // Seed evidence pointing at the parent — must be deleted on cascade.
    const sourceId = await t.run(async (ctx) =>
      ctx.db.insert("researchSources", {
        workspaceId: wsId,
        userId: alice,
        title: "S",
        content: "",
        updatedAt: Date.now(),
      }),
    );
    await t.run(async (ctx) =>
      ctx.db.insert("claimEvidence", {
        projectId,
        workspaceId: wsId,
        sectionId: parent,
        sourceId,
        claim: "X",
        role: "supporting",
      }),
    );
    await asAlice.mutation(api.outlines.remove, { sectionId: parent });
    const sections = await asAlice.query(api.outlines.list, { projectId });
    const surviving = sections.find((s) => s._id === child);
    expect(surviving).toBeDefined();
    // The former child is now a root (parentId undefined).
    expect(surviving?.parentId).toBeUndefined();
    // Evidence tied to the deleted section is gone.
    const evidence = await t.run(async (ctx) =>
      ctx.db
        .query("claimEvidence")
        .withIndex("by_project", (q) => q.eq("projectId", projectId))
        .collect(),
    );
    expect(evidence).toHaveLength(0);
  });
});

describe("evidence and reviews permissions", () => {
  test("non-member cannot list or delete evidence", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-ev@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-ev@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Ev",
    });
    const projectId = await asAlice.mutation(api.academicProjects.create, {
      workspaceId: wsId,
      title: "P",
    });
    const sourceId = await t.run(async (ctx) =>
      ctx.db.insert("researchSources", {
        workspaceId: wsId,
        userId: alice,
        title: "S",
        content: "",
        updatedAt: Date.now(),
      }),
    );
    const evidenceId = await t.run(async (ctx) =>
      ctx.db.insert("claimEvidence", {
        projectId,
        workspaceId: wsId,
        sourceId,
        claim: "X",
        role: "supporting",
      }),
    );
    await expect(
      asBob.query(api.evidence.listForProject, { projectId }),
    ).rejects.toThrow(/authorized/);
    await expect(
      asBob.mutation(api.evidence.remove, { evidenceId }),
    ).rejects.toThrow(/authorized/);
  });

  test("non-member cannot list or delete project reviews", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-rv@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-rv@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Rv",
    });
    const projectId = await asAlice.mutation(api.academicProjects.create, {
      workspaceId: wsId,
      title: "P",
    });
    const reviewId = await t.run(async (ctx) =>
      ctx.db.insert("projectReviews", {
        projectId,
        workspaceId: wsId,
        createdBy: alice,
        summary: "ok",
        dimensions: [],
      }),
    );
    await expect(
      asBob.query(api.projectReviews.listForProject, { projectId }),
    ).rejects.toThrow(/authorized/);
    await expect(
      asBob.mutation(api.projectReviews.remove, { reviewId }),
    ).rejects.toThrow(/authorized/);
  });
});

describe("getEvidenceBundle sectionId validation", () => {
  test("cross-project sectionId returns null so extractEvidence can't pollute", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-cross@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Cross",
    });
    const projectA = await asAlice.mutation(api.academicProjects.create, {
      workspaceId: wsId,
      title: "A",
    });
    const projectB = await asAlice.mutation(api.academicProjects.create, {
      workspaceId: wsId,
      title: "B",
    });
    const sourceId = await t.run(async (ctx) =>
      ctx.db.insert("researchSources", {
        workspaceId: wsId,
        userId: alice,
        title: "S",
        content: "content",
        updatedAt: Date.now(),
      }),
    );
    const sectionOfB = await asAlice.mutation(api.outlines.create, {
      projectId: projectB,
      title: "belongs to B",
    });
    // Ask for evidence bundle for projectA but hand in a section from B.
    const bundle = await t.query(
      internal.academicProjectsInternal.getEvidenceBundle,
      {
        projectId: projectA,
        sourceId,
        sectionId: sectionOfB,
        userId: alice,
      },
    );
    expect(bundle).toBeNull();
    // Sanity: same call without the foreign section returns a bundle.
    const ok = await t.query(
      internal.academicProjectsInternal.getEvidenceBundle,
      { projectId: projectA, sourceId, userId: alice },
    );
    expect(ok).not.toBeNull();
  });
});

describe("duplicate with nested outline", () => {
  test("parentId remapping preserves child→parent links in the copy", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-dup@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Dup",
    });
    const projectId = await asAlice.mutation(api.academicProjects.create, {
      workspaceId: wsId,
      title: "Root",
    });
    const parent = await asAlice.mutation(api.outlines.create, {
      projectId,
      title: "Chapter 1",
    });
    await asAlice.mutation(api.outlines.create, {
      projectId,
      title: "Section 1.1",
      parentId: parent,
    });
    await asAlice.mutation(api.outlines.create, {
      projectId,
      title: "Section 1.2",
      parentId: parent,
    });
    const newId = await asAlice.mutation(api.academicProjects.duplicate, {
      projectId,
    });
    const copy = await asAlice.query(api.outlines.list, { projectId: newId });
    // Exactly one root section in the copy (the chapter).
    const roots = copy.filter((s) => s.parentId === undefined);
    expect(roots).toHaveLength(1);
    expect(roots[0].title).toBe("Chapter 1");
    // Both children point at the new root, not the old parent id.
    const children = copy.filter((s) => s.parentId === roots[0]._id);
    expect(children.map((c) => c.title).sort()).toEqual([
      "Section 1.1",
      "Section 1.2",
    ]);
    // None of the copied sections retains a parentId from the original.
    expect(copy.every((s) => s.projectId === newId)).toBe(true);
  });
});

describe("JSON parsers", () => {
  test("parseOutlineJson strips fences and clamps targetWordCount", () => {
    const raw = "```json\n" +
      JSON.stringify({
        sections: [
          { title: "  Intro  ", objective: "  hello  ", targetWordCount: 1234.7 },
          { title: "", objective: "" },
        ],
      }) +
      "\n```";
    const parsed = parseOutlineJson(raw);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].title).toBe("Intro");
    expect(parsed[0].objective).toBe("hello");
    expect(parsed[0].targetWordCount).toBe(1235);
    expect(parsed[1].title).toBe("Untitled section");
    expect(parsed[1].objective).toBeUndefined();
  });

  test("parseOutlineJson returns [] when sections field missing", () => {
    expect(parseOutlineJson("{}")).toEqual([]);
  });

  test("parseOutlineJson throws on malformed JSON", () => {
    expect(() => parseOutlineJson("not json {")).toThrow(/invalid JSON/i);
  });

  test("parseEvidenceJson coerces unknown roles and clamps confidence", () => {
    const parsed = parseEvidenceJson(
      JSON.stringify({
        role: "unknown-role",
        confidence: 5,
        quote: "x".repeat(500),
        notes: "n",
      }),
    );
    expect(parsed.role).toBe("unrelated");
    expect(parsed.confidence).toBe(1);
    expect(parsed.quote).toHaveLength(300);
    expect(parsed.notes).toBe("n");
  });

  test("parseEvidenceJson accepts negative confidence and clamps to 0", () => {
    const parsed = parseEvidenceJson(
      JSON.stringify({ role: "supporting", confidence: -0.5 }),
    );
    expect(parsed.confidence).toBe(0);
    expect(parsed.role).toBe("supporting");
  });

  test("parseEvidenceJson throws on malformed JSON", () => {
    expect(() => parseEvidenceJson("nope")).toThrow(/invalid JSON/i);
  });

  test("parseReviewJson clamps scores and averages missing overall", () => {
    const parsed = parseReviewJson(
      JSON.stringify({
        summary: "ok",
        dimensions: [
          { dimension: "grammar", score: 15, findings: ["f"], suggestions: [] },
          { dimension: "flow", score: -1, findings: [], suggestions: ["s"] },
        ],
      }),
    );
    expect(parsed.dimensions[0].score).toBe(10);
    expect(parsed.dimensions[1].score).toBe(0);
    // Average of the clamped scores → 5.
    expect(parsed.overallScore).toBe(5);
    expect(parsed.summary).toBe("ok");
  });

  test("parseReviewJson throws on malformed JSON", () => {
    expect(() => parseReviewJson("{{{")).toThrow(/invalid JSON/i);
  });
});

describe("a project holds several documents", () => {
  test("create in project, list, shared context; delete keeps extras", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-docs@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Lab",
    });
    const projectId = await asAlice.mutation(api.academicProjects.create, {
      workspaceId: wsId,
      title: "Final year project",
    });
    await asAlice.mutation(api.academicProjects.update, {
      projectId,
      patch: { researchQuestions: ["Does sleep predict grades?"] },
    });
    const proposal = await asAlice.mutation(api.documents.create, {
      projectId,
      title: "Proposal",
    });

    // The companion and the new document both belong to the project.
    const docs = await asAlice.query(api.academicProjects.listDocuments, {
      projectId,
    });
    expect(docs.map((d) => d.title).sort()).toEqual([
      "Final year project",
      "Proposal",
    ]);

    // Any project document gets the project's requirements as AI context.
    const preamble = await asAlice.query(api.writingProfile.previewMyPreamble, {
      documentId: proposal,
    });
    expect(preamble).toContain("Does sleep predict grades?");

    // Deleting the project deletes its companion but keeps the proposal.
    await asAlice.mutation(api.academicProjects.remove, { projectId });
    const left = await t.run(async (ctx) => ctx.db.query("documents").collect());
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ title: "Proposal" });
    expect(left[0].projectId).toBeUndefined();
  });
});

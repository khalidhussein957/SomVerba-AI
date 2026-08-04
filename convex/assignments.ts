import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { getOrgMembership, requireOrgRole } from "./organizations";

/**
 * Classroom assignments — Phase 9.3.2. A faculty member creates an
 * assignment inside an org and adds student rosters; each student
 * gets an auto-provisioned child workspace with the (optional)
 * template document cloned into it.
 *
 * Access model (composed by `workspaces.resolveEffectiveWorkspaceRole`):
 *   - student: explicit admin on their own child workspace via
 *     `workspaceMembers`, so they can edit their submission.
 *   - faculty owner of the assignment: `editor` on every child
 *     workspace via org-role composition.
 *   - supervisor + orgAdmin: read across the whole org.
 */

const statusLiteral = v.union(
  v.literal("assigned"),
  v.literal("in-progress"),
  v.literal("submitted"),
  v.literal("graded"),
);

const assignmentShape = v.object({
  _id: v.id("assignments"),
  _creationTime: v.number(),
  organizationId: v.id("organizations"),
  ownerUserId: v.id("users"),
  ownerName: v.union(v.string(), v.null()),
  title: v.string(),
  description: v.optional(v.string()),
  dueDate: v.optional(v.number()),
  templateDocumentId: v.optional(v.id("documents")),
  createdAt: v.number(),
  studentCount: v.number(),
});

const studentAssignmentShape = v.object({
  _id: v.id("studentAssignments"),
  assignmentId: v.id("assignments"),
  studentUserId: v.id("users"),
  studentName: v.union(v.string(), v.null()),
  studentEmail: v.union(v.string(), v.null()),
  workspaceId: v.id("workspaces"),
  documentId: v.optional(v.id("documents")),
  status: statusLiteral,
  submittedAt: v.optional(v.number()),
});

const EMPTY_DOC_JSON = JSON.stringify({
  type: "doc",
  content: [{ type: "paragraph" }],
});

// ─── Queries ───────────────────────────────────────────────────────

export const listForOrganization = query({
  args: { organizationId: v.id("organizations") },
  returns: v.array(assignmentShape),
  handler: async (ctx, { organizationId }) => {
    // Faculty+ browse every assignment; students see just their own
    // via `listMine` below.
    await requireOrgRole(ctx, organizationId, "faculty");
    const rows = await ctx.db
      .query("assignments")
      .withIndex("by_organization_and_created", (q) =>
        q.eq("organizationId", organizationId),
      )
      .order("desc")
      .take(200);
    return await Promise.all(rows.map((r) => hydrate(ctx, r)));
  },
});

export const listMine = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("studentAssignments"),
      assignmentId: v.id("assignments"),
      title: v.string(),
      description: v.optional(v.string()),
      dueDate: v.optional(v.number()),
      workspaceId: v.id("workspaces"),
      documentId: v.optional(v.id("documents")),
      status: statusLiteral,
      submittedAt: v.optional(v.number()),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    const rows = await ctx.db
      .query("studentAssignments")
      .withIndex("by_student", (q) => q.eq("studentUserId", userId))
      .take(200);
    return await Promise.all(
      rows.map(async (r) => {
        const assignment = await ctx.db.get(r.assignmentId);
        return {
          _id: r._id,
          assignmentId: r.assignmentId,
          title: assignment?.title ?? "Untitled",
          description: assignment?.description,
          dueDate: assignment?.dueDate,
          workspaceId: r.workspaceId,
          documentId: r.documentId,
          status: r.status,
          submittedAt: r.submittedAt,
        };
      }),
    );
  },
});

export const listStudentsForAssignment = query({
  args: { assignmentId: v.id("assignments") },
  returns: v.array(studentAssignmentShape),
  handler: async (ctx, { assignmentId }) => {
    const assignment = await ctx.db.get(assignmentId);
    if (assignment === null) return [];
    // Faculty+ scope.
    await requireOrgRole(ctx, assignment.organizationId, "faculty");
    const rows = await ctx.db
      .query("studentAssignments")
      .withIndex("by_assignment", (q) => q.eq("assignmentId", assignmentId))
      .take(500);
    return await Promise.all(
      rows.map(async (r) => {
        const student = await ctx.db.get(r.studentUserId);
        return {
          _id: r._id,
          assignmentId: r.assignmentId,
          studentUserId: r.studentUserId,
          studentName: student?.name ?? null,
          studentEmail: student?.email ?? null,
          workspaceId: r.workspaceId,
          documentId: r.documentId,
          status: r.status,
          submittedAt: r.submittedAt,
        };
      }),
    );
  },
});

// ─── Mutations ─────────────────────────────────────────────────────

export const createAssignment = mutation({
  args: {
    organizationId: v.id("organizations"),
    title: v.string(),
    description: v.optional(v.string()),
    dueDate: v.optional(v.number()),
    templateDocumentId: v.optional(v.id("documents")),
  },
  returns: v.id("assignments"),
  handler: async (
    ctx,
    { organizationId, title, description, dueDate, templateDocumentId },
  ) => {
    const { userId } = await requireOrgRole(
      ctx,
      organizationId,
      "faculty",
    );
    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0 || trimmedTitle.length > 120) {
      throw new Error("Title must be 1–120 characters.");
    }
    if (description !== undefined && description.length > 2000) {
      throw new Error("Description max 2000 characters.");
    }
    if (dueDate !== undefined && dueDate < Date.now() - 365 * 24 * 3600_000) {
      // A wildly-past due date is almost certainly a client bug —
      // refuse rather than silently accept.
      throw new Error("Due date can't be more than a year in the past.");
    }
    if (templateDocumentId !== undefined) {
      const doc = await ctx.db.get(templateDocumentId);
      if (doc === null) throw new Error("Template document not found.");
      // Confirm the template lives in a workspace the caller controls.
      if (doc.userId !== userId) {
        const membership = doc.workspaceId
          ? await ctx.db
              .query("workspaceMembers")
              .withIndex("by_workspace_and_user", (q) =>
                q.eq("workspaceId", doc.workspaceId!).eq("userId", userId),
              )
              .unique()
          : null;
        if (membership === null) {
          throw new Error(
            "You need access to the template document's workspace.",
          );
        }
      }
    }
    return await ctx.db.insert("assignments", {
      organizationId,
      ownerUserId: userId,
      title: trimmedTitle,
      description: description?.trim() || undefined,
      dueDate,
      templateDocumentId,
      createdAt: Date.now(),
    });
  },
});

export const addStudent = mutation({
  args: {
    assignmentId: v.id("assignments"),
    email: v.string(),
  },
  returns: v.object({
    studentAssignmentId: v.id("studentAssignments"),
    workspaceId: v.id("workspaces"),
    documentId: v.optional(v.id("documents")),
    created: v.boolean(),
  }),
  handler: async (ctx, { assignmentId, email }) => {
    const assignment = await ctx.db.get(assignmentId);
    if (assignment === null) throw new Error("Assignment not found");
    // Only the assignment owner OR orgAdmin can add students.
    const { userId: callerId, membership } = await requireOrgRole(
      ctx,
      assignment.organizationId,
      "faculty",
    );
    if (
      membership.role !== "orgAdmin" &&
      assignment.ownerUserId !== callerId
    ) {
      throw new Error(
        "Only the assignment owner or an org admin can add students.",
      );
    }
    const normalized = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      throw new Error("Enter a valid email address.");
    }
    const student = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", normalized))
      .first();
    if (student === null) {
      throw new Error(
        "ERR_NO_ACCOUNT: No account with that email. They need to sign up first.",
      );
    }
    // Idempotent: if the student already has a row on this
    // assignment, return the existing linkage.
    const existing = await ctx.db
      .query("studentAssignments")
      .withIndex("by_assignment_and_student", (q) =>
        q.eq("assignmentId", assignmentId).eq("studentUserId", student._id),
      )
      .unique();
    if (existing !== null) {
      return {
        studentAssignmentId: existing._id,
        workspaceId: existing.workspaceId,
        documentId: existing.documentId,
        created: false,
      };
    }
    // Ensure the student is an org member (auto-add as `student`
    // when they aren't — faculty explicitly assigning a student is
    // sufficient signal of intent).
    const orgMembership = await getOrgMembership(
      ctx,
      assignment.organizationId,
      student._id,
    );
    if (orgMembership === null) {
      await ctx.db.insert("organizationMembers", {
        organizationId: assignment.organizationId,
        userId: student._id,
        role: "student",
        invitedBy: callerId,
      });
      // Keep the denormalized memberCount in sync.
      const org = await ctx.db.get(assignment.organizationId);
      if (org !== null) {
        await ctx.db.patch(assignment.organizationId, {
          memberCount: (org.memberCount ?? 0) + 1,
        });
      }
    }
    // Provision the child workspace + clone the template document.
    const workspaceName = `${assignment.title} — ${student.name ?? student.email ?? "Student"}`;
    const workspaceId = await ctx.db.insert("workspaces", {
      name: workspaceName,
      ownerUserId: student._id,
      personal: false,
      organizationId: assignment.organizationId,
    });
    await ctx.db.insert("workspaceMembers", {
      workspaceId,
      userId: student._id,
      role: "admin",
      invitedBy: callerId,
    });
    const templateContent = await loadTemplateContent(
      ctx,
      assignment.templateDocumentId,
    );
    const documentId = await ctx.db.insert("documents", {
      userId: student._id,
      workspaceId,
      title: assignment.title,
      contentJson: templateContent,
      updatedAt: Date.now(),
    });
    // Attach workspace to org's denormalized count.
    const org = await ctx.db.get(assignment.organizationId);
    if (org !== null) {
      await ctx.db.patch(assignment.organizationId, {
        workspaceCount: (org.workspaceCount ?? 0) + 1,
      });
    }
    const studentAssignmentId = await ctx.db.insert("studentAssignments", {
      assignmentId,
      organizationId: assignment.organizationId,
      studentUserId: student._id,
      workspaceId,
      documentId,
      status: "assigned",
    });
    return {
      studentAssignmentId,
      workspaceId,
      documentId,
      created: true,
    };
  },
});

export const removeStudent = mutation({
  args: { studentAssignmentId: v.id("studentAssignments") },
  returns: v.null(),
  handler: async (ctx, { studentAssignmentId }) => {
    const row = await ctx.db.get(studentAssignmentId);
    if (row === null) return null;
    const assignment = await ctx.db.get(row.assignmentId);
    if (assignment === null) return null;
    // Owner or orgAdmin.
    const { userId: callerId, membership } = await requireOrgRole(
      ctx,
      assignment.organizationId,
      "faculty",
    );
    if (
      membership.role !== "orgAdmin" &&
      assignment.ownerUserId !== callerId
    ) {
      throw new Error(
        "Only the assignment owner or an org admin can remove students.",
      );
    }
    // Delete the linkage only — the student's workspace + document
    // stay so they don't lose their work if they were mid-draft.
    // A follow-up "purge student work" mutation could add that
    // cleanup later.
    await ctx.db.delete(studentAssignmentId);
    return null;
  },
});

export const updateStatus = mutation({
  args: {
    studentAssignmentId: v.id("studentAssignments"),
    status: statusLiteral,
  },
  returns: v.null(),
  handler: async (ctx, { studentAssignmentId, status }) => {
    const row = await ctx.db.get(studentAssignmentId);
    if (row === null) throw new Error("Assignment linkage not found");
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    const assignment = await ctx.db.get(row.assignmentId);
    if (assignment === null) throw new Error("Assignment not found");
    // Students can flip their own status between assigned →
    // in-progress → submitted. Only the assignment owner (or
    // orgAdmin) can move it to `graded`.
    if (status === "graded") {
      const membership = await getOrgMembership(
        ctx,
        assignment.organizationId,
        userId,
      );
      if (
        membership === null ||
        (membership.role !== "orgAdmin" &&
          assignment.ownerUserId !== userId)
      ) {
        throw new Error("Only the assignment owner can grade.");
      }
    } else if (row.studentUserId !== userId) {
      // Non-graded updates must come from the student themselves.
      throw new Error("Only the student can update this status.");
    }
    const patch: Partial<Doc<"studentAssignments">> = { status };
    if (status === "submitted" && row.submittedAt === undefined) {
      patch.submittedAt = Date.now();
    }
    await ctx.db.patch(studentAssignmentId, patch);
    return null;
  },
});

export const deleteAssignment = mutation({
  args: { assignmentId: v.id("assignments") },
  returns: v.null(),
  handler: async (ctx, { assignmentId }) => {
    const assignment = await ctx.db.get(assignmentId);
    if (assignment === null) return null;
    const { userId, membership } = await requireOrgRole(
      ctx,
      assignment.organizationId,
      "faculty",
    );
    if (
      membership.role !== "orgAdmin" &&
      assignment.ownerUserId !== userId
    ) {
      throw new Error(
        "Only the assignment owner or an org admin can delete.",
      );
    }
    // Sweep the (assignment × student) rows. Student workspaces +
    // documents stay behind so students don't lose their work.
    const links = await ctx.db
      .query("studentAssignments")
      .withIndex("by_assignment", (q) => q.eq("assignmentId", assignmentId))
      .take(500);
    for (const link of links) await ctx.db.delete(link._id);
    await ctx.db.delete(assignmentId);
    return null;
  },
});

// ─── Helpers ───────────────────────────────────────────────────────

async function hydrate(ctx: MutationCtx | import("./_generated/server").QueryCtx, row: Doc<"assignments">) {
  const owner = await ctx.db.get(row.ownerUserId);
  const students = await ctx.db
    .query("studentAssignments")
    .withIndex("by_assignment", (q) => q.eq("assignmentId", row._id))
    .take(500);
  return {
    _id: row._id,
    _creationTime: row._creationTime,
    organizationId: row.organizationId,
    ownerUserId: row.ownerUserId,
    ownerName: owner?.name ?? owner?.email ?? null,
    title: row.title,
    description: row.description,
    dueDate: row.dueDate,
    templateDocumentId: row.templateDocumentId,
    createdAt: row.createdAt,
    studentCount: students.length,
  };
}

async function loadTemplateContent(
  ctx: MutationCtx,
  templateDocumentId: Id<"documents"> | undefined,
): Promise<string> {
  if (templateDocumentId === undefined) return EMPTY_DOC_JSON;
  const doc = await ctx.db.get(templateDocumentId);
  return doc?.contentJson ?? EMPTY_DOC_JSON;
}

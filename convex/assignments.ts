import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import {
  getOrgMembership,
  requireOrgRole,
  upsertOrgInvitation,
} from "./organizations";

/**
 * Classroom assignments — Phase 9.3.2. A faculty member creates an
 * assignment inside an org and adds student rosters; each student
 * gets an auto-provisioned child workspace with the (optional)
 * template document cloned into it.
 *
 * Access model (composed by `workspaces.resolveEffectiveWorkspaceRole`):
 *   - student: explicit `editor` on their own child workspace via
 *     `workspaceMembers` (NOT admin — students shouldn't be able to
 *     delete the submission workspace their teacher expects to
 *     grade).
 *   - faculty owner of the assignment: `editor` on every child
 *     workspace via org-role composition.
 *   - supervisor + orgAdmin: read across the whole org.
 *
 * Denormalized `assignments.studentCount` is kept in sync by
 * addStudent / removeStudent so `listForOrganization` doesn't do an
 * N+1 studentAssignments scan per assignment.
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

// Workspaces schema has an 80-char name cap that `createWorkspace`
// enforces; `addStudent` bypasses that path via a direct insert, so
// we clip here to keep the row consistent with the validator.
const WORKSPACE_NAME_MAX = 80;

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
  args: { organizationId: v.optional(v.id("organizations")) },
  returns: v.array(
    v.object({
      _id: v.id("studentAssignments"),
      assignmentId: v.id("assignments"),
      organizationId: v.id("organizations"),
      title: v.string(),
      description: v.optional(v.string()),
      dueDate: v.optional(v.number()),
      workspaceId: v.id("workspaces"),
      documentId: v.optional(v.id("documents")),
      status: statusLiteral,
      submittedAt: v.optional(v.number()),
    }),
  ),
  handler: async (ctx, { organizationId }) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    const rows = await ctx.db
      .query("studentAssignments")
      .withIndex("by_student", (q) => q.eq("studentUserId", userId))
      .take(200);
    const scoped =
      organizationId === undefined
        ? rows
        : rows.filter((r) => r.organizationId === organizationId);
    const hydrated = await Promise.all(
      scoped.map(async (r) => {
        const assignment = await ctx.db.get(r.assignmentId);
        if (assignment === null) return null;
        return {
          _id: r._id,
          assignmentId: r.assignmentId,
          organizationId: r.organizationId,
          title: assignment.title,
          description: assignment.description,
          dueDate: assignment.dueDate,
          workspaceId: r.workspaceId,
          documentId: r.documentId,
          status: r.status,
          submittedAt: r.submittedAt,
        };
      }),
    );
    // Drop orphans (parent assignment was deleted while the sweep
    // was mid-flight — see deleteAssignment's continuation logic).
    return hydrated.filter(
      (r): r is NonNullable<typeof r> => r !== null,
    );
  },
});

export const listStudentsForAssignment = query({
  args: { assignmentId: v.id("assignments") },
  returns: v.array(studentAssignmentShape),
  handler: async (ctx, { assignmentId }) => {
    const assignment = await ctx.db.get(assignmentId);
    if (assignment === null) return [];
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
      throw new ConvexError("Title must be 1–120 characters.");
    }
    if (description !== undefined && description.length > 2000) {
      throw new ConvexError("Description max 2000 characters.");
    }
    if (dueDate !== undefined) {
      if (dueDate < Date.now() - 365 * 24 * 3600_000) {
        throw new ConvexError("Due date can't be more than a year in the past.");
      }
      // Reject wildly-future dates too — 100 years is a safe upper
      // bound for typos.
      if (dueDate > Date.now() + 100 * 365 * 24 * 3600_000) {
        throw new ConvexError("Due date can't be more than a century away.");
      }
    }
    if (templateDocumentId !== undefined) {
      await assertTemplateAccess(ctx, templateDocumentId, userId);
    }
    return await ctx.db.insert("assignments", {
      organizationId,
      ownerUserId: userId,
      title: trimmedTitle,
      description: description?.trim() || undefined,
      dueDate,
      templateDocumentId,
      createdAt: Date.now(),
      studentCount: 0,
    });
  },
});

export const addStudent = mutation({
  args: {
    assignmentId: v.id("assignments"),
    email: v.string(),
  },
  // Students who are already org members are enrolled immediately
  // (they consented when joining the org). Anyone else gets a pending
  // org invitation (`invitationId`); accepting it enrolls them.
  returns: v.object({
    studentAssignmentId: v.optional(v.id("studentAssignments")),
    workspaceId: v.optional(v.id("workspaces")),
    documentId: v.optional(v.id("documents")),
    invitationId: v.optional(v.id("organizationInvitations")),
    created: v.boolean(),
  }),
  handler: async (
    ctx,
    { assignmentId, email },
  ): Promise<{
    studentAssignmentId?: Id<"studentAssignments">;
    workspaceId?: Id<"workspaces">;
    documentId?: Id<"documents">;
    invitationId?: Id<"organizationInvitations">;
    created: boolean;
  }> => {
    const assignment = await ctx.db.get(assignmentId);
    if (assignment === null) throw new ConvexError("Assignment not found");
    const { userId: callerId, membership } = await requireOrgRole(
      ctx,
      assignment.organizationId,
      "faculty",
    );
    if (
      membership.role !== "orgAdmin" &&
      assignment.ownerUserId !== callerId
    ) {
      throw new ConvexError(
        "Only the assignment owner or an org admin can add students.",
      );
    }
    const normalized = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      throw new ConvexError("Enter a valid email address.");
    }
    // Review fix P0 #2: enforce org.emailDomain when set. Any
    // faculty adding an out-of-domain user needs orgAdmin — a
    // faculty at harvard.edu shouldn't be able to conscript
    // student@mit.edu into their org's roster.
    const org = await ctx.db.get(assignment.organizationId);
    if (
      org?.emailDomain !== undefined &&
      org.emailDomain.length > 0 &&
      !normalized.endsWith(`@${org.emailDomain}`) &&
      membership.role !== "orgAdmin"
    ) {
      throw new ConvexError(
        `This org only accepts @${org.emailDomain} addresses — ask an org admin to add out-of-domain students.`,
      );
    }
    const student = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", normalized))
      .first();
    if (
      student !== null &&
      (await getOrgMembership(ctx, assignment.organizationId, student._id)) !==
        null
    ) {
      return await enrollStudent(ctx, assignment, student._id, callerId);
    }
    // Review fix P0 #4: check template access now so a broken
    // template fails for the faculty, not later for the student.
    if (assignment.templateDocumentId !== undefined) {
      await assertTemplateAccess(
        ctx,
        assignment.templateDocumentId,
        callerId,
      );
    }
    const invitationId = await upsertOrgInvitation(ctx, {
      organizationId: assignment.organizationId,
      email: normalized,
      role: "student",
      assignmentId,
      invitedBy: callerId,
    });
    return { invitationId, created: false };
  },
});

/**
 * Provision `studentId`'s submission workspace + cloned template doc
 * for `assignment`. Idempotent per (assignment, student). Callers
 * must already have the student's consent — i.e. the student is an
 * org member (addStudent) or just accepted an invitation
 * (organizations.acceptInvitation).
 */
export async function enrollStudent(
  ctx: MutationCtx,
  assignment: Doc<"assignments">,
  studentId: Id<"users">,
  callerId: Id<"users">,
): Promise<{
  studentAssignmentId: Id<"studentAssignments">;
  workspaceId: Id<"workspaces">;
  documentId?: Id<"documents">;
  created: boolean;
}> {
    const assignmentId = assignment._id;
    const existing = await ctx.db
      .query("studentAssignments")
      .withIndex("by_assignment_and_student", (q) =>
        q.eq("assignmentId", assignmentId).eq("studentUserId", studentId),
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
    // Review fix P0 #4: re-check template access at enrollment time.
    // The faculty could have been removed from the template's
    // workspace between create + enrollment.
    if (assignment.templateDocumentId !== undefined) {
      await assertTemplateAccess(
        ctx,
        assignment.templateDocumentId,
        callerId,
      );
    }
    const student = await ctx.db.get(studentId);
    if (student === null) throw new ConvexError("Student not found");
    // Provision the child workspace + clone the template.
    const workspaceName = truncate(
      `${assignment.title} — ${student.name ?? student.email ?? "Student"}`,
      WORKSPACE_NAME_MAX,
    );
    const workspaceId = await ctx.db.insert("workspaces", {
      name: workspaceName,
      ownerUserId: student._id,
      personal: false,
      organizationId: assignment.organizationId,
    });
    // Review fix P0 #5: student gets `editor`, not `admin`. Editors
    // can create + update the submission document; admin would let
    // them delete the workspace their teacher grades.
    await ctx.db.insert("workspaceMembers", {
      workspaceId,
      userId: student._id,
      role: "editor",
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
    // Review fix P1 #11: copy the template's editorImages rows so
    // the cloned doc's image refs resolve. Both docs point at the
    // same storage ids — that's fine, `editorImages` is a
    // per-document metadata table and multiple rows can reference
    // one blob.
    if (assignment.templateDocumentId !== undefined) {
      const templateImages = await ctx.db
        .query("editorImages")
        .withIndex("by_document", (q) =>
          q.eq("documentId", assignment.templateDocumentId!),
        )
        .take(200);
      for (const img of templateImages) {
        await ctx.db.insert("editorImages", {
          documentId,
          workspaceId,
          userId: student._id,
          storageId: img.storageId,
          contentType: img.contentType,
          size: img.size,
        });
      }
    }
    // Bump denormalized org counters.
    const orgFresh = await ctx.db.get(assignment.organizationId);
    if (orgFresh !== null) {
      await ctx.db.patch(assignment.organizationId, {
        workspaceCount: (orgFresh.workspaceCount ?? 0) + 1,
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
    // Bump denormalized studentCount on the assignment.
    await ctx.db.patch(assignmentId, {
      studentCount: (assignment.studentCount ?? 0) + 1,
    });
    return {
      studentAssignmentId,
      workspaceId,
      documentId,
      created: true,
    };
}

export const removeStudent = mutation({
  args: { studentAssignmentId: v.id("studentAssignments") },
  returns: v.null(),
  handler: async (ctx, { studentAssignmentId }) => {
    const row = await ctx.db.get(studentAssignmentId);
    if (row === null) return null;
    const assignment = await ctx.db.get(row.assignmentId);
    if (assignment === null) return null;
    const { userId: callerId, membership } = await requireOrgRole(
      ctx,
      assignment.organizationId,
      "faculty",
    );
    if (
      membership.role !== "orgAdmin" &&
      assignment.ownerUserId !== callerId
    ) {
      throw new ConvexError(
        "Only the assignment owner or an org admin can remove students.",
      );
    }
    await ctx.db.delete(studentAssignmentId);
    // Review fix P1 #7: keep the denormalized studentCount honest.
    // The student's workspace + document stay preserved (they own
    // them), but the assignment's roster count must drop.
    await ctx.db.patch(row.assignmentId, {
      studentCount: Math.max(0, (assignment.studentCount ?? 1) - 1),
    });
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
    if (row === null) throw new ConvexError("Assignment linkage not found");
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new ConvexError("Not authenticated");
    const assignment = await ctx.db.get(row.assignmentId);
    if (assignment === null) throw new ConvexError("Assignment not found");
    const isOwnerOrAdmin = await callerIsOwnerOrOrgAdmin(
      ctx,
      assignment,
      userId,
    );
    // Review fix P0 #4: transition rules.
    //   - Only the owner (or orgAdmin) can set `graded`.
    //   - Once `graded`, only the owner can move it further —
    //     students can't silently un-grade themselves.
    //   - Otherwise the student can flip their own status
    //     freely (assigned ↔ in-progress ↔ submitted).
    if (status === "graded") {
      if (!isOwnerOrAdmin) {
        throw new ConvexError("Only the assignment owner can grade.");
      }
    } else if (row.status === "graded") {
      if (!isOwnerOrAdmin) {
        throw new ConvexError(
          "This assignment has been graded — ask the owner to reopen it.",
        );
      }
    } else if (row.studentUserId !== userId) {
      throw new ConvexError("Only the student can update this status.");
    }
    const patch: Partial<Doc<"studentAssignments">> = { status };
    if (status === "submitted") {
      if (row.submittedAt === undefined) patch.submittedAt = Date.now();
    } else if (
      row.submittedAt !== undefined &&
      (status === "assigned" || status === "in-progress")
    ) {
      // Clear the submitted timestamp so the roster doesn't
      // display "submitted just now" for an unsubmitted item.
      patch.submittedAt = undefined;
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
      throw new ConvexError(
        "Only the assignment owner or an org admin can delete.",
      );
    }
    // Sweep student linkages. Preserved: the student's own child
    // workspace + document (their work).
    // Review fix P1 #13: if we hit the take-cap, refuse rather than
    // silently drop the tail. A future scheduler-based continuation
    // could chip away at very large classes.
    const links = await ctx.db
      .query("studentAssignments")
      .withIndex("by_assignment", (q) => q.eq("assignmentId", assignmentId))
      .take(500);
    if (links.length === 500) {
      throw new ConvexError(
        "Assignment has ≥500 students — remove some manually before deleting so no linkages are stranded.",
      );
    }
    for (const link of links) await ctx.db.delete(link._id);
    // Pending enrollment invites would otherwise dangle.
    const invites = await ctx.db
      .query("organizationInvitations")
      .withIndex("by_assignment", (q) => q.eq("assignmentId", assignmentId))
      .take(500);
    for (const inv of invites) await ctx.db.delete(inv._id);
    await ctx.db.delete(assignmentId);
    return null;
  },
});

// ─── Helpers ───────────────────────────────────────────────────────

async function hydrate(
  ctx: QueryCtx,
  row: Doc<"assignments">,
): Promise<{
  _id: Id<"assignments">;
  _creationTime: number;
  organizationId: Id<"organizations">;
  ownerUserId: Id<"users">;
  ownerName: string | null;
  title: string;
  description?: string;
  dueDate?: number;
  templateDocumentId?: Id<"documents">;
  createdAt: number;
  studentCount: number;
}> {
  const owner = await ctx.db.get(row.ownerUserId);
  // Denormalized studentCount — fall back to a live take() only
  // when the field is missing (pre-9.3.2-fix rows).
  let studentCount = row.studentCount;
  if (studentCount === undefined) {
    const students = await ctx.db
      .query("studentAssignments")
      .withIndex("by_assignment", (q) => q.eq("assignmentId", row._id))
      .take(500);
    studentCount = students.length;
  }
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
    studentCount,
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

/**
 * Confirm the caller has read access to the template document —
 * either creator or a workspace member. Reused by createAssignment
 * (at write time) and by addStudent (at every roster add, since the
 * caller's access can change between the two).
 */
async function assertTemplateAccess(
  ctx: QueryCtx | MutationCtx,
  templateDocumentId: Id<"documents">,
  userId: Id<"users">,
): Promise<void> {
  const doc = await ctx.db.get(templateDocumentId);
  if (doc === null) throw new ConvexError("Template document not found.");
  if (doc.userId === userId) return;
  if (doc.workspaceId === undefined) {
    throw new ConvexError("You need access to the template document's workspace.");
  }
  const membership = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_workspace_and_user", (q) =>
      q.eq("workspaceId", doc.workspaceId!).eq("userId", userId),
    )
    .unique();
  if (membership === null) {
    throw new ConvexError("You need access to the template document's workspace.");
  }
}

async function callerIsOwnerOrOrgAdmin(
  ctx: QueryCtx | MutationCtx,
  assignment: Doc<"assignments">,
  userId: Id<"users">,
): Promise<boolean> {
  if (assignment.ownerUserId === userId) return true;
  const membership = await getOrgMembership(
    ctx,
    assignment.organizationId,
    userId,
  );
  return membership?.role === "orgAdmin";
}

function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max) : s;
}

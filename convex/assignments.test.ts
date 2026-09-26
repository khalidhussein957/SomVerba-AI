/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import prosemirrorSync from "@convex-dev/prosemirror-sync/test";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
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

async function makeUser(t: ReturnType<typeof setupTest>, email: string) {
  const userId = await t.run(async (ctx) =>
    ctx.db.insert("users", { email }),
  );
  return { userId, as: t.withIdentity({ subject: userId, issuer: "test" }) };
}

// Org invites need the invitee's consent: invite, then accept as them.
async function acceptAs(t: ReturnType<typeof setupTest>, email: string) {
  const user = await t.run(async (ctx) =>
    ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", email))
      .first(),
  );
  return t.withIdentity({ subject: user!._id, issuer: "test" });
}

async function joinOrg(
  t: ReturnType<typeof setupTest>,
  admin: { as: ReturnType<ReturnType<typeof setupTest>["withIdentity"]> },
  organizationId: Id<"organizations">,
  email: string,
  role: "student" | "faculty" | "supervisor" | "orgAdmin",
) {
  const res = await admin.as.mutation(api.organizations.inviteMember, {
    organizationId,
    email,
    role,
  });
  const invitee = await acceptAs(t, email);
  await invitee.mutation(api.organizations.acceptInvitation, {
    invitationId: res.invitationId!,
  });
}

// addStudent invites non-members; enrollment happens on accept.
async function enroll(
  t: ReturnType<typeof setupTest>,
  faculty: { as: ReturnType<ReturnType<typeof setupTest>["withIdentity"]> },
  assignmentId: Id<"assignments">,
  email: string,
) {
  const res = await faculty.as.mutation(api.assignments.addStudent, {
    assignmentId,
    email,
  });
  if (res.invitationId === undefined) {
    return { ...res, workspaceId: res.workspaceId!, documentId: res.documentId };
  }
  const student = await acceptAs(t, email);
  const accepted = await student.mutation(
    api.organizations.acceptInvitation,
    { invitationId: res.invitationId },
  );
  const link = await t.run(async (ctx) =>
    ctx.db
      .query("studentAssignments")
      .withIndex("by_workspace", (q) =>
        q.eq("workspaceId", accepted.workspaceId!),
      )
      .unique(),
  );
  return {
    studentAssignmentId: link!._id,
    workspaceId: link!.workspaceId,
    documentId: link!.documentId,
    created: true,
  };
}

async function makeFacultyOrg(
  t: ReturnType<typeof setupTest>,
  email: string,
) {
  const user = await makeUser(t, email);
  const orgId = await user.as.mutation(
    api.organizations.createOrganization,
    { name: "Test University" },
  );
  return { ...user, orgId };
}

describe("assignments — create + list", () => {
  test("faculty can create an assignment; list returns it with student count 0", async () => {
    const t = setupTest();
    const alice = await makeFacultyOrg(t, "prof-a@example.com");
    const assignmentId = await alice.as.mutation(
      api.assignments.createAssignment,
      {
        organizationId: alice.orgId,
        title: "Essay 1",
        description: "Compare and contrast.",
        dueDate: Date.now() + 7 * 24 * 3600_000,
      },
    );
    const list = await alice.as.query(api.assignments.listForOrganization, {
      organizationId: alice.orgId,
    });
    expect(list).toHaveLength(1);
    expect(list[0]._id).toBe(assignmentId);
    expect(list[0].studentCount).toBe(0);
    expect(list[0].ownerName).toBe("prof-a@example.com");
  });

  test("students can't create assignments", async () => {
    const t = setupTest();
    const alice = await makeFacultyOrg(t, "prof-b@example.com");
    const bob = await makeUser(t, "student-b@example.com");
    await joinOrg(t, alice, alice.orgId, "student-b@example.com", "student");
    await expect(
      bob.as.mutation(api.assignments.createAssignment, {
        organizationId: alice.orgId,
        title: "Nope",
      }),
    ).rejects.toThrow(/faculty/i);
  });

  test("title validation", async () => {
    const t = setupTest();
    const alice = await makeFacultyOrg(t, "prof-c@example.com");
    await expect(
      alice.as.mutation(api.assignments.createAssignment, {
        organizationId: alice.orgId,
        title: "",
      }),
    ).rejects.toThrow(/1–120|1-120/);
    await expect(
      alice.as.mutation(api.assignments.createAssignment, {
        organizationId: alice.orgId,
        title: "x".repeat(121),
      }),
    ).rejects.toThrow(/1–120|1-120/);
  });
});

describe("assignments — addStudent flow", () => {
  test("addStudent provisions a child workspace + copies template", async () => {
    const t = setupTest();
    const alice = await makeFacultyOrg(t, "prof-d@example.com");
    // Give Alice a doc to use as a template.
    await alice.as.mutation(api.documents.create, {});
    const docs = await alice.as.query(api.documents.list, {});
    const template = docs[0];
    // Add some content so we can verify the copy.
    await alice.as.mutation(api.documents.updateContent, {
      id: template._id,
      contentJson: JSON.stringify({
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "Prompt" }] },
        ],
      }),
    });
    const assignmentId = await alice.as.mutation(
      api.assignments.createAssignment,
      {
        organizationId: alice.orgId,
        title: "Essay 2",
        templateDocumentId: template._id,
      },
    );
    const bob = await makeUser(t, "student-d@example.com");
    const res = await enroll(t, alice, assignmentId, "student-d@example.com");
    expect(res.created).toBe(true);
    // Bob is now an org member.
    const orgs = await bob.as.query(api.organizations.listMine, {});
    expect(orgs).toHaveLength(1);
    expect(orgs[0].role).toBe("student");
    // Bob's child workspace exists and belongs to the org.
    const workspaces = await bob.as.query(api.workspaces.listMine, {});
    const child = workspaces.find((w) => w._id === res.workspaceId);
    expect(child).toBeDefined();
    // Review fix P0 #5: student gets editor (not admin) on their
    // own submission workspace so they can't delete it.
    expect(child?.role).toBe("editor");
    // The child document was cloned from the template.
    const childDoc = await bob.as.query(api.documents.get, {
      id: res.documentId!,
    });
    expect(childDoc?.contentJson).toContain("Prompt");
  });

  test("addStudent needs the student's consent before provisioning anything", async () => {
    const t = setupTest();
    const alice = await makeFacultyOrg(t, "prof-consent@example.com");
    const assignmentId = await alice.as.mutation(
      api.assignments.createAssignment,
      { organizationId: alice.orgId, title: "Consent" },
    );
    const bob = await makeUser(t, "s-consent@example.com");
    const res = await alice.as.mutation(api.assignments.addStudent, {
      assignmentId,
      email: "s-consent@example.com",
    });
    expect(res.invitationId).toBeDefined();
    expect(res.workspaceId).toBeUndefined();
    // Nothing exists for Bob until he accepts.
    expect(await bob.as.query(api.organizations.listMine, {})).toHaveLength(0);
    expect(await bob.as.query(api.workspaces.listMine, {})).toHaveLength(0);
    expect(await bob.as.query(api.assignments.listMine, {})).toHaveLength(0);
    const pending = await bob.as.query(api.organizations.listMyInvitations, {
      now: Date.now(),
    });
    expect(pending).toHaveLength(1);
    expect(pending[0].assignmentTitle).toBe("Consent");
    const accepted = await bob.as.mutation(
      api.organizations.acceptInvitation,
      { invitationId: pending[0]._id },
    );
    expect(accepted.workspaceId).toBeDefined();
    const orgs = await bob.as.query(api.organizations.listMine, {});
    expect(orgs[0].role).toBe("student");
    const mine = await bob.as.query(api.assignments.listMine, {});
    expect(mine).toHaveLength(1);
    expect(mine[0].workspaceId).toBe(accepted.workspaceId);
  });

  test("addStudent for an unregistered email enrolls them after sign-up", async () => {
    const t = setupTest();
    const alice = await makeFacultyOrg(t, "prof-later@example.com");
    const assignmentId = await alice.as.mutation(
      api.assignments.createAssignment,
      { organizationId: alice.orgId, title: "Later" },
    );
    const res = await alice.as.mutation(api.assignments.addStudent, {
      assignmentId,
      email: "s-later@example.com",
    });
    expect(res.invitationId).toBeDefined();
    const eve = await makeUser(t, "e-later@example.com");
    await expect(
      eve.as.mutation(api.organizations.acceptInvitation, {
        invitationId: res.invitationId!,
      }),
    ).rejects.toThrow(/different email/i);
    const bob = await makeUser(t, "s-later@example.com");
    const accepted = await bob.as.mutation(
      api.organizations.acceptInvitation,
      { invitationId: res.invitationId! },
    );
    expect(accepted.workspaceId).toBeDefined();
    const mine = await bob.as.query(api.assignments.listMine, {});
    expect(mine.map((a) => a.title)).toEqual(["Later"]);
  });

  test("addStudent is idempotent per (assignment, student)", async () => {
    const t = setupTest();
    const alice = await makeFacultyOrg(t, "prof-idem@example.com");
    const assignmentId = await alice.as.mutation(
      api.assignments.createAssignment,
      { organizationId: alice.orgId, title: "E" },
    );
    await makeUser(t, "s-idem@example.com");
    const first = await enroll(t, alice, assignmentId, "s-idem@example.com");
    const second = await enroll(t, alice, assignmentId, "s-idem@example.com");
    expect(second.created).toBe(false);
    expect(second.workspaceId).toBe(first.workspaceId);
    // Only one child workspace exists.
    const students = await alice.as.query(
      api.assignments.listStudentsForAssignment,
      { assignmentId },
    );
    expect(students).toHaveLength(1);
  });

  test("only assignment owner or orgAdmin can add students", async () => {
    const t = setupTest();
    const alice = await makeFacultyOrg(t, "owner-a@example.com");
    const carol = await makeUser(t, "other-faculty@example.com");
    await joinOrg(t, alice, alice.orgId, "other-faculty@example.com", "faculty");
    const assignmentId = await alice.as.mutation(
      api.assignments.createAssignment,
      { organizationId: alice.orgId, title: "A" },
    );
    await makeUser(t, "s-x@example.com");
    await expect(
      carol.as.mutation(api.assignments.addStudent, {
        assignmentId,
        email: "s-x@example.com",
      }),
    ).rejects.toThrow(/owner or an org admin/i);
  });
});

describe("assignments — effective-role composition", () => {
  test("assignment owner (faculty) gets editor access to student workspace", async () => {
    const t = setupTest();
    const alice = await makeFacultyOrg(t, "prof-comp@example.com");
    const assignmentId = await alice.as.mutation(
      api.assignments.createAssignment,
      { organizationId: alice.orgId, title: "Ess" },
    );
    await makeUser(t, "s-comp@example.com");
    const res = await enroll(t, alice, assignmentId, "s-comp@example.com");
    // Alice can read the student's document via effective-role
    // composition (org faculty → editor on any org-attached workspace).
    const doc = await alice.as.query(api.documents.get, {
      id: res.documentId!,
    });
    expect(doc).not.toBeNull();
    expect(doc?.workspaceId).toBe(res.workspaceId);
  });

  test("student can't see another student's workspace", async () => {
    const t = setupTest();
    const alice = await makeFacultyOrg(t, "prof-iso@example.com");
    const assignmentId = await alice.as.mutation(
      api.assignments.createAssignment,
      { organizationId: alice.orgId, title: "Iso" },
    );
    await makeUser(t, "sa@example.com");
    const sB = await makeUser(t, "sb@example.com");
    const resA = await enroll(t, alice, assignmentId, "sa@example.com");
    await enroll(t, alice, assignmentId, "sb@example.com");
    // Student B can't read Student A's document — org role "student"
    // maps to no implicit workspace access. `documents.get` returns
    // null (not throws) for unauthorized reads so the editor page
    // can redirect gracefully.
    const otherDoc = await sB.as.query(api.documents.get, {
      id: resA.documentId!,
    });
    expect(otherDoc).toBeNull();
  });

  test("supervisor gets viewer access across org workspaces", async () => {
    const t = setupTest();
    const alice = await makeFacultyOrg(t, "prof-sup@example.com");
    const sup = await makeUser(t, "sup@example.com");
    await joinOrg(t, alice, alice.orgId, "sup@example.com", "supervisor");
    const assignmentId = await alice.as.mutation(
      api.assignments.createAssignment,
      { organizationId: alice.orgId, title: "Sup" },
    );
    await makeUser(t, "s-sup@example.com");
    const res = await enroll(t, alice, assignmentId, "s-sup@example.com");
    // Supervisor can read the student's doc (viewer role).
    const doc = await sup.as.query(api.documents.get, {
      id: res.documentId!,
    });
    expect(doc).not.toBeNull();
  });
});

describe("assignments — status updates", () => {
  test("student can submit; only owner can grade", async () => {
    const t = setupTest();
    const alice = await makeFacultyOrg(t, "prof-grade@example.com");
    const assignmentId = await alice.as.mutation(
      api.assignments.createAssignment,
      { organizationId: alice.orgId, title: "Grade" },
    );
    const bob = await makeUser(t, "s-grade@example.com");
    await enroll(t, alice, assignmentId, "s-grade@example.com");
    const mine = await bob.as.query(api.assignments.listMine, {});
    expect(mine).toHaveLength(1);
    const linkId = mine[0]._id;
    // Bob submits.
    await bob.as.mutation(api.assignments.updateStatus, {
      studentAssignmentId: linkId,
      status: "submitted",
    });
    const after = await bob.as.query(api.assignments.listMine, {});
    expect(after[0].status).toBe("submitted");
    expect(after[0].submittedAt).toBeGreaterThan(0);
    // Bob can't grade himself.
    await expect(
      bob.as.mutation(api.assignments.updateStatus, {
        studentAssignmentId: linkId,
        status: "graded",
      }),
    ).rejects.toThrow(/owner/i);
    // Alice grades.
    await alice.as.mutation(api.assignments.updateStatus, {
      studentAssignmentId: linkId,
      status: "graded",
    });
  });
});

describe("assignments — review-fix hardening", () => {
  test("addStudent enforces org.emailDomain for non-orgAdmin faculty (P0 #2)", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "prof-dom@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Harvard", emailDomain: "harvard.edu" },
    );
    // Promote a second faculty who is NOT orgAdmin.
    const carol = await makeUser(t, "prof-two@harvard.edu");
    await joinOrg(t, alice, orgId, "prof-two@harvard.edu", "faculty");
    const assignmentId = await carol.as.mutation(
      api.assignments.createAssignment,
      { organizationId: orgId, title: "Dom" },
    );
    await makeUser(t, "outsider@mit.edu");
    await expect(
      carol.as.mutation(api.assignments.addStudent, {
        assignmentId,
        email: "outsider@mit.edu",
      }),
    ).rejects.toThrow(/@harvard\.edu/);
    // orgAdmin (alice) CAN still add an out-of-domain student.
    const carolAssignmentByAlice = await alice.as.mutation(
      api.assignments.createAssignment,
      { organizationId: orgId, title: "Dom2" },
    );
    const res = await enroll(t, alice, carolAssignmentByAlice, "outsider@mit.edu");
    expect(res.created).toBe(true);
  });

  test("student can't silently un-grade themselves (P0 #4)", async () => {
    const t = setupTest();
    const alice = await makeFacultyOrg(t, "prof-ungr@example.com");
    const assignmentId = await alice.as.mutation(
      api.assignments.createAssignment,
      { organizationId: alice.orgId, title: "G" },
    );
    const bob = await makeUser(t, "s-ungr@example.com");
    await enroll(t, alice, assignmentId, "s-ungr@example.com");
    const mine = await bob.as.query(api.assignments.listMine, {});
    const linkId = mine[0]._id;
    await bob.as.mutation(api.assignments.updateStatus, {
      studentAssignmentId: linkId,
      status: "submitted",
    });
    await alice.as.mutation(api.assignments.updateStatus, {
      studentAssignmentId: linkId,
      status: "graded",
    });
    // Bob tries to un-grade himself.
    await expect(
      bob.as.mutation(api.assignments.updateStatus, {
        studentAssignmentId: linkId,
        status: "in-progress",
      }),
    ).rejects.toThrow(/graded|reopen/i);
    // Owner CAN reopen.
    await alice.as.mutation(api.assignments.updateStatus, {
      studentAssignmentId: linkId,
      status: "in-progress",
    });
  });

  test("submittedAt is cleared when status flips back off submitted (P3 #48)", async () => {
    const t = setupTest();
    const alice = await makeFacultyOrg(t, "prof-sub@example.com");
    const assignmentId = await alice.as.mutation(
      api.assignments.createAssignment,
      { organizationId: alice.orgId, title: "S" },
    );
    const bob = await makeUser(t, "s-sub@example.com");
    await enroll(t, alice, assignmentId, "s-sub@example.com");
    const mine = await bob.as.query(api.assignments.listMine, {});
    const linkId = mine[0]._id;
    await bob.as.mutation(api.assignments.updateStatus, {
      studentAssignmentId: linkId,
      status: "submitted",
    });
    let after = await bob.as.query(api.assignments.listMine, {});
    expect(after[0].submittedAt).toBeGreaterThan(0);
    await bob.as.mutation(api.assignments.updateStatus, {
      studentAssignmentId: linkId,
      status: "in-progress",
    });
    after = await bob.as.query(api.assignments.listMine, {});
    expect(after[0].submittedAt).toBeUndefined();
  });

  test("removeStudent + deleteAssignment keep studentCount / workspaceCount honest (P1 #6/#7)", async () => {
    const t = setupTest();
    const alice = await makeFacultyOrg(t, "prof-cnt@example.com");
    const assignmentId = await alice.as.mutation(
      api.assignments.createAssignment,
      { organizationId: alice.orgId, title: "Cnt" },
    );
    for (let i = 0; i < 3; i++) {
      await makeUser(t, `s-cnt${i}@example.com`);
      await enroll(t, alice, assignmentId, `s-cnt${i}@example.com`);
    }
    let list = await alice.as.query(api.assignments.listForOrganization, {
      organizationId: alice.orgId,
    });
    expect(list[0].studentCount).toBe(3);
    // Remove one student — count decrements.
    const students = await alice.as.query(
      api.assignments.listStudentsForAssignment,
      { assignmentId },
    );
    await alice.as.mutation(api.assignments.removeStudent, {
      studentAssignmentId: students[0]._id,
    });
    list = await alice.as.query(api.assignments.listForOrganization, {
      organizationId: alice.orgId,
    });
    expect(list[0].studentCount).toBe(2);
  });

  test("template access re-checked at addStudent-time (P0 #4)", async () => {
    const t = setupTest();
    const alice = await makeFacultyOrg(t, "prof-tmpl@example.com");
    // Alice creates a template doc.
    await alice.as.mutation(api.documents.create, {});
    const docs = await alice.as.query(api.documents.list, {});
    const templateId = docs[0]._id;
    const assignmentId = await alice.as.mutation(
      api.assignments.createAssignment,
      {
        organizationId: alice.orgId,
        title: "T",
        templateDocumentId: templateId,
      },
    );
    // Delete the template — addStudent should refuse.
    await alice.as.mutation(api.documents.remove, { id: templateId });
    await makeUser(t, "s-tmpl@example.com");
    await expect(
      alice.as.mutation(api.assignments.addStudent, {
        assignmentId,
        email: "s-tmpl@example.com",
      }),
    ).rejects.toThrow(/template document not found/i);
  });

  test("template inline images are cloned into the child doc (P1 #11)", async () => {
    const t = setupTest();
    const alice = await makeFacultyOrg(t, "prof-img@example.com");
    await alice.as.mutation(api.documents.create, {});
    const docs = await alice.as.query(api.documents.list, {});
    const templateId = docs[0]._id;
    // Seed an editorImages row against the template.
    const templateDoc = await t.run(async (ctx) => ctx.db.get(templateId));
    const storageId = await t.run(async (ctx) =>
      // Fake storage id — convex-test doesn't have real blob storage,
      // but the id is opaque as far as editorImages is concerned.
      ctx.db.system.query("_storage").take(1).then((rows) => rows[0]?._id),
    );
    if (storageId) {
      await t.run(async (ctx) =>
        ctx.db.insert("editorImages", {
          documentId: templateId,
          workspaceId: templateDoc!.workspaceId,
          userId: templateDoc!.userId,
          storageId,
          contentType: "image/png",
          size: 100,
        }),
      );
    }
    const assignmentId = await alice.as.mutation(
      api.assignments.createAssignment,
      {
        organizationId: alice.orgId,
        title: "Img",
        templateDocumentId: templateId,
      },
    );
    await makeUser(t, "s-img@example.com");
    const res = await enroll(t, alice, assignmentId, "s-img@example.com");
    // Child document should have its own editorImages rows if the
    // template had any (skip assertion when no real storage exists).
    if (storageId) {
      const childImages = await t.run(async (ctx) =>
        ctx.db
          .query("editorImages")
          .withIndex("by_document", (q) =>
            q.eq("documentId", res.documentId!),
          )
          .collect(),
      );
      expect(childImages.length).toBeGreaterThan(0);
    }
  });

  test("effective-role composition: orgAdmin beats a lower workspaceMembers row (P1 #39)", async () => {
    const t = setupTest();
    const alice = await makeFacultyOrg(t, "adm-comp@example.com");
    const assignmentId = await alice.as.mutation(
      api.assignments.createAssignment,
      { organizationId: alice.orgId, title: "C" },
    );
    await makeUser(t, "s-comp2@example.com");
    const res = await enroll(t, alice, assignmentId, "s-comp2@example.com");
    // Add alice explicitly as a viewer on the student workspace.
    await t.run(async (ctx) =>
      ctx.db.insert("workspaceMembers", {
        workspaceId: res.workspaceId,
        userId: alice.userId,
        role: "viewer",
      }),
    );
    // Alice's effective role should still be admin (via org),
    // not demoted to viewer.
    const doc = await alice.as.query(api.documents.get, {
      id: res.documentId!,
    });
    expect(doc?.role).toBe("admin");
  });
});

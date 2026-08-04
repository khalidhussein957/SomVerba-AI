/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import { api } from "./_generated/api";
import schema from "./schema";

const appModules = import.meta.glob("./**/*.ts");
const rateLimiterModules = import.meta.glob(
  "../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts",
);

function setupTest() {
  const t = convexTest(schema, appModules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateLimiterModules);
  return t;
}

async function makeUser(t: ReturnType<typeof setupTest>, email: string) {
  const userId = await t.run(async (ctx) =>
    ctx.db.insert("users", { email }),
  );
  return { userId, as: t.withIdentity({ subject: userId, issuer: "test" }) };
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
    await alice.as.mutation(api.organizations.inviteMember, {
      organizationId: alice.orgId,
      email: "student-b@example.com",
      role: "student",
    });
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
    const res = await alice.as.mutation(api.assignments.addStudent, {
      assignmentId,
      email: "student-d@example.com",
    });
    expect(res.created).toBe(true);
    // Bob is now an org member.
    const orgs = await bob.as.query(api.organizations.listMine, {});
    expect(orgs).toHaveLength(1);
    expect(orgs[0].role).toBe("student");
    // Bob's child workspace exists and belongs to the org.
    const workspaces = await bob.as.query(api.workspaces.listMine, {});
    const child = workspaces.find((w) => w._id === res.workspaceId);
    expect(child).toBeDefined();
    expect(child?.role).toBe("admin");
    // The child document was cloned from the template.
    const childDoc = await bob.as.query(api.documents.get, {
      id: res.documentId!,
    });
    expect(childDoc?.contentJson).toContain("Prompt");
  });

  test("addStudent is idempotent per (assignment, student)", async () => {
    const t = setupTest();
    const alice = await makeFacultyOrg(t, "prof-idem@example.com");
    const assignmentId = await alice.as.mutation(
      api.assignments.createAssignment,
      { organizationId: alice.orgId, title: "E" },
    );
    await makeUser(t, "s-idem@example.com");
    const first = await alice.as.mutation(api.assignments.addStudent, {
      assignmentId,
      email: "s-idem@example.com",
    });
    const second = await alice.as.mutation(api.assignments.addStudent, {
      assignmentId,
      email: "s-idem@example.com",
    });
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
    await alice.as.mutation(api.organizations.inviteMember, {
      organizationId: alice.orgId,
      email: "other-faculty@example.com",
      role: "faculty",
    });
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
    const res = await alice.as.mutation(api.assignments.addStudent, {
      assignmentId,
      email: "s-comp@example.com",
    });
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
    const resA = await alice.as.mutation(api.assignments.addStudent, {
      assignmentId,
      email: "sa@example.com",
    });
    await alice.as.mutation(api.assignments.addStudent, {
      assignmentId,
      email: "sb@example.com",
    });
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
    await alice.as.mutation(api.organizations.inviteMember, {
      organizationId: alice.orgId,
      email: "sup@example.com",
      role: "supervisor",
    });
    const assignmentId = await alice.as.mutation(
      api.assignments.createAssignment,
      { organizationId: alice.orgId, title: "Sup" },
    );
    await makeUser(t, "s-sup@example.com");
    const res = await alice.as.mutation(api.assignments.addStudent, {
      assignmentId,
      email: "s-sup@example.com",
    });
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
    await alice.as.mutation(api.assignments.addStudent, {
      assignmentId,
      email: "s-grade@example.com",
    });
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

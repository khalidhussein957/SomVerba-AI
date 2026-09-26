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

describe("institutionalAnalytics.forOrganization", () => {
  test("faculty+ gate: students refused", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "prof-a@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Uni" },
    );
    const bob = await makeUser(t, "stu-a@example.com");
    await joinOrg(t, alice, orgId, "stu-a@example.com", "student");
    await expect(
      bob.as.query(api.institutionalAnalytics.forOrganization, {
        organizationId: orgId,
        now: Date.now(),
      }),
    ).rejects.toThrow(/faculty/i);
  });

  test("returns aggregate totals across student workspaces + assignment overview", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "prof-b@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Uni" },
    );
    const assignmentId = await alice.as.mutation(
      api.assignments.createAssignment,
      { organizationId: orgId, title: "E1" },
    );
    // Add a student — that provisions a workspace + document.
    await makeUser(t, "s-agg-1@example.com");
    const res = await enroll(t, alice, assignmentId, "s-agg-1@example.com");
    // Student submits.
    const link = await t.run(async (ctx) =>
      ctx.db
        .query("studentAssignments")
        .withIndex("by_workspace", (q) =>
          q.eq("workspaceId", res.workspaceId),
        )
        .unique(),
    );
    const studentIdentity = t.withIdentity({
      subject: link!.studentUserId,
      issuer: "test",
    });
    await studentIdentity.mutation(api.assignments.updateStatus, {
      studentAssignmentId: link!._id,
      status: "submitted",
    });
    const data = await alice.as.query(
      api.institutionalAnalytics.forOrganization,
      { organizationId: orgId, now: Date.now() },
    );
    expect(data.workspaceCount).toBe(1);
    expect(data.assignments).toHaveLength(1);
    expect(data.assignments[0].studentCount).toBe(1);
    expect(data.assignments[0].submittedCount).toBe(1);
    expect(data.assignments[0].gradedCount).toBe(0);
    // Docs authored by the student on their child workspace count
    // toward the totals.
    expect(data.totals.docsAuthored).toBeGreaterThanOrEqual(1);
  });

  test("overdue flag reflects dueDate < now", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "prof-c@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Uni" },
    );
    await alice.as.mutation(api.assignments.createAssignment, {
      organizationId: orgId,
      title: "Late",
      dueDate: Date.now() - 24 * 3600_000,
    });
    const data = await alice.as.query(
      api.institutionalAnalytics.forOrganization,
      { organizationId: orgId, now: Date.now() },
    );
    expect(data.assignments[0].overdue).toBe(true);
  });
});

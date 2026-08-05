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

describe("institutionalAnalytics.forOrganization", () => {
  test("faculty+ gate: students refused", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "prof-a@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Uni" },
    );
    const bob = await makeUser(t, "stu-a@example.com");
    await alice.as.mutation(api.organizations.inviteMember, {
      organizationId: orgId,
      email: "stu-a@example.com",
      role: "student",
    });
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
    const res = await alice.as.mutation(api.assignments.addStudent, {
      assignmentId,
      email: "s-agg-1@example.com",
    });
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

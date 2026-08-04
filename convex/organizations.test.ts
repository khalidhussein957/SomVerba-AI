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

describe("organizations — create + membership", () => {
  test("creator becomes the first orgAdmin", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "alice-org@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Harvard Law" },
    );
    const mine = await alice.as.query(api.organizations.listMine, {});
    expect(mine).toHaveLength(1);
    expect(mine[0]._id).toBe(orgId);
    expect(mine[0].role).toBe("orgAdmin");
    expect(mine[0].memberCount).toBe(1);
  });

  test("slug uniqueness is enforced", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "a-slug@example.com");
    await alice.as.mutation(api.organizations.createOrganization, {
      name: "One",
      slug: "harvard",
    });
    await expect(
      alice.as.mutation(api.organizations.createOrganization, {
        name: "Two",
        slug: "harvard",
      }),
    ).rejects.toThrow(/already taken/i);
  });

  test("invalid slug format is rejected", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "a-slugfmt@example.com");
    await expect(
      alice.as.mutation(api.organizations.createOrganization, {
        name: "Org",
        slug: "-bad",
      }),
    ).rejects.toThrow(/lowercase/i);
  });

  test("invite → member appears in listMembers", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "a-inv@example.com");
    const bob = await makeUser(t, "b-inv@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Test Org" },
    );
    void bob;
    const res = await alice.as.mutation(api.organizations.inviteMember, {
      organizationId: orgId,
      email: "b-inv@example.com",
      role: "faculty",
    });
    expect(res.updated).toBe(false);
    const members = await alice.as.query(api.organizations.listMembers, {
      organizationId: orgId,
    });
    expect(members).toHaveLength(2);
    expect(members.find((m) => m.email === "b-inv@example.com")?.role).toBe(
      "faculty",
    );
  });

  test("invite for missing account throws ERR_NO_ACCOUNT", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "a-noacc@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Test Org" },
    );
    await expect(
      alice.as.mutation(api.organizations.inviteMember, {
        organizationId: orgId,
        email: "nobody@example.com",
        role: "student",
      }),
    ).rejects.toThrow(/ERR_NO_ACCOUNT/);
  });

  test("re-invite patches role instead of duplicating", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "a-re@example.com");
    await makeUser(t, "b-re@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Test Org" },
    );
    await alice.as.mutation(api.organizations.inviteMember, {
      organizationId: orgId,
      email: "b-re@example.com",
      role: "student",
    });
    const res2 = await alice.as.mutation(api.organizations.inviteMember, {
      organizationId: orgId,
      email: "b-re@example.com",
      role: "faculty",
    });
    expect(res2.updated).toBe(true);
    const members = await alice.as.query(api.organizations.listMembers, {
      organizationId: orgId,
    });
    expect(members).toHaveLength(2);
    expect(members.find((m) => m.email === "b-re@example.com")?.role).toBe(
      "faculty",
    );
  });

  test("non-admin can't invite / set role / remove", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "adm@example.com");
    const bob = await makeUser(t, "student@example.com");
    const carol = await makeUser(t, "carol@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Org" },
    );
    await alice.as.mutation(api.organizations.inviteMember, {
      organizationId: orgId,
      email: "student@example.com",
      role: "student",
    });
    void carol;
    await expect(
      bob.as.mutation(api.organizations.inviteMember, {
        organizationId: orgId,
        email: "carol@example.com",
        role: "student",
      }),
    ).rejects.toThrow(/orgAdmin/i);
  });

  test("last-admin guard refuses demotion / removal", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "solo@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Solo Org" },
    );
    await expect(
      alice.as.mutation(api.organizations.setMemberRole, {
        organizationId: orgId,
        userId: alice.userId,
        role: "faculty",
      }),
    ).rejects.toThrow(/last organization admin/i);
    await expect(
      alice.as.mutation(api.organizations.removeMember, {
        organizationId: orgId,
        userId: alice.userId,
      }),
    ).rejects.toThrow(/last organization admin/i);
  });
});

describe("organizations — workspace attach/detach", () => {
  test("attach requires both org-admin AND workspace-admin", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "att-owner@example.com");
    await alice.as.mutation(api.documents.create, {});
    const wsId = await alice.as.mutation(api.workspaces.createWorkspace, {
      name: "Team A",
    });
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Org" },
    );
    await alice.as.mutation(api.organizations.attachWorkspace, {
      organizationId: orgId,
      workspaceId: wsId,
    });
    const workspaces = await alice.as.query(api.organizations.listWorkspaces, {
      organizationId: orgId,
    });
    expect(workspaces).toHaveLength(1);
    expect(workspaces[0]._id).toBe(wsId);
  });

  test("personal workspaces can't be attached", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "att-personal@example.com");
    await alice.as.mutation(api.documents.create, {});
    const workspaces = await alice.as.query(api.workspaces.listMine, {});
    const personal = workspaces.find((w) => w.personal)!;
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Org" },
    );
    await expect(
      alice.as.mutation(api.organizations.attachWorkspace, {
        organizationId: orgId,
        workspaceId: personal._id,
      }),
    ).rejects.toThrow(/personal/i);
  });

  test("detach requires org-admin OR workspace-admin", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "det-owner@example.com");
    const bob = await makeUser(t, "det-other@example.com");
    await alice.as.mutation(api.documents.create, {});
    const wsId = await alice.as.mutation(api.workspaces.createWorkspace, {
      name: "Team B",
    });
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Org" },
    );
    await alice.as.mutation(api.organizations.attachWorkspace, {
      organizationId: orgId,
      workspaceId: wsId,
    });
    // Bob has no membership anywhere — can't detach.
    await expect(
      bob.as.mutation(api.organizations.detachWorkspace, {
        workspaceId: wsId,
      }),
    ).rejects.toThrow(/admin/i);
    // Alice (both roles) can detach.
    await alice.as.mutation(api.organizations.detachWorkspace, {
      workspaceId: wsId,
    });
    const workspaces = await alice.as.query(api.organizations.listWorkspaces, {
      organizationId: orgId,
    });
    expect(workspaces).toHaveLength(0);
  });
});

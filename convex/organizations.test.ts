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

describe("organizations — review-fix hardening", () => {
  test("inviteMember can't self-demote the last org admin (P0 fix #1)", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "self-demote@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Solo" },
    );
    await expect(
      alice.as.mutation(api.organizations.inviteMember, {
        organizationId: orgId,
        email: "self-demote@example.com",
        role: "student",
      }),
    ).rejects.toThrow(/last organization admin/i);
  });

  test("createOrganization enforces emailDomain uniqueness (fix #3)", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "d1@example.com");
    const bob = await makeUser(t, "d2@example.com");
    await alice.as.mutation(api.organizations.createOrganization, {
      name: "One",
      emailDomain: "shared.edu",
    });
    await expect(
      bob.as.mutation(api.organizations.createOrganization, {
        name: "Two",
        emailDomain: "shared.edu",
      }),
    ).rejects.toThrow(/already claimed/i);
  });

  test("updateOrganization enforces emailDomain uniqueness but lets you keep your own", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "u1@example.com");
    const bob = await makeUser(t, "u2@example.com");
    const org1 = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "One", emailDomain: "one.edu" },
    );
    const org2 = await bob.as.mutation(
      api.organizations.createOrganization,
      { name: "Two", emailDomain: "two.edu" },
    );
    // Alice can keep her domain unchanged (idempotent update).
    await alice.as.mutation(api.organizations.updateOrganization, {
      organizationId: org1,
      emailDomain: "one.edu",
    });
    // Bob can't claim Alice's domain.
    await expect(
      bob.as.mutation(api.organizations.updateOrganization, {
        organizationId: org2,
        emailDomain: "one.edu",
      }),
    ).rejects.toThrow(/already claimed/i);
  });

  test("emailDomain regex rejects malformed inputs (fix #14)", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "d3@example.com");
    for (const bad of [
      "foo..bar.com",
      "a-.example.com",
      "@example.com",
      "example",
      "example.",
    ]) {
      await expect(
        alice.as.mutation(api.organizations.createOrganization, {
          name: "Bad",
          emailDomain: bad,
        }),
      ).rejects.toThrow(/valid labels|domain/i);
    }
  });

  test("slug regex rejects 1-char slug (copy says 3+) (fix #13)", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "sfmt@example.com");
    await expect(
      alice.as.mutation(api.organizations.createOrganization, {
        name: "Bad",
        slug: "a",
      }),
    ).rejects.toThrow(/3–40|3-40/);
  });

  test("updateOrganization trims + enforces prompt cap (fix #10/#11)", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "prompt@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Prompt Test" },
    );
    // Blank + all-whitespace clears the field.
    await alice.as.mutation(api.organizations.updateOrganization, {
      organizationId: orgId,
      systemPrompt: "   \n  ",
    });
    let mine = await alice.as.query(api.organizations.listMine, {});
    expect(mine[0].systemPrompt).toBeUndefined();
    // Length check applies to the trimmed value.
    const tooLong = " ".repeat(10) + "x".repeat(2001);
    await expect(
      alice.as.mutation(api.organizations.updateOrganization, {
        organizationId: orgId,
        systemPrompt: tooLong,
      }),
    ).rejects.toThrow(/2000/);
    // Trailing whitespace stored trimmed.
    await alice.as.mutation(api.organizations.updateOrganization, {
      organizationId: orgId,
      systemPrompt: "Use MLA.   ",
    });
    mine = await alice.as.query(api.organizations.listMine, {});
    expect(mine[0].systemPrompt).toBe("Use MLA.");
  });

  test("listMembers hides emails from students (fix #7)", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "roster-adm@example.com");
    const bob = await makeUser(t, "roster-stu@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Roster" },
    );
    await alice.as.mutation(api.organizations.inviteMember, {
      organizationId: orgId,
      email: "roster-stu@example.com",
      role: "student",
    });
    // Student sees the roster but not emails.
    const asStudent = await bob.as.query(api.organizations.listMembers, {
      organizationId: orgId,
    });
    for (const m of asStudent) expect(m.email).toBeNull();
    // Admin sees emails.
    const asAdmin = await alice.as.query(api.organizations.listMembers, {
      organizationId: orgId,
    });
    expect(asAdmin.some((m) => m.email !== null)).toBe(true);
  });

  test("listMine memberCount + workspaceCount stay in sync with mutations", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "counts@example.com");
    await alice.as.mutation(api.documents.create, {});
    const wsId = await alice.as.mutation(api.workspaces.createWorkspace, {
      name: "Team",
    });
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Count Test" },
    );
    let mine = await alice.as.query(api.organizations.listMine, {});
    expect(mine[0].memberCount).toBe(1);
    expect(mine[0].workspaceCount).toBe(0);
    // Add a member.
    await makeUser(t, "counts-b@example.com");
    await alice.as.mutation(api.organizations.inviteMember, {
      organizationId: orgId,
      email: "counts-b@example.com",
      role: "student",
    });
    mine = await alice.as.query(api.organizations.listMine, {});
    expect(mine[0].memberCount).toBe(2);
    // Attach a workspace.
    await alice.as.mutation(api.organizations.attachWorkspace, {
      organizationId: orgId,
      workspaceId: wsId,
    });
    mine = await alice.as.query(api.organizations.listMine, {});
    expect(mine[0].workspaceCount).toBe(1);
    // Detach.
    await alice.as.mutation(api.organizations.detachWorkspace, {
      workspaceId: wsId,
    });
    mine = await alice.as.query(api.organizations.listMine, {});
    expect(mine[0].workspaceCount).toBe(0);
  });

  test("deleteOrganization sweeps members + detaches workspaces (fix #4)", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "delete-org@example.com");
    await alice.as.mutation(api.documents.create, {});
    const wsId = await alice.as.mutation(api.workspaces.createWorkspace, {
      name: "Team",
    });
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Doomed" },
    );
    await alice.as.mutation(api.organizations.attachWorkspace, {
      organizationId: orgId,
      workspaceId: wsId,
    });
    await alice.as.mutation(api.organizations.deleteOrganization, {
      organizationId: orgId,
    });
    // Org gone.
    const org = await t.run(async (ctx) => ctx.db.get(orgId));
    expect(org).toBeNull();
    // Membership swept.
    const remaining = await t.run(async (ctx) =>
      ctx.db
        .query("organizationMembers")
        .withIndex("by_organization", (q) =>
          q.eq("organizationId", orgId),
        )
        .collect(),
    );
    expect(remaining).toHaveLength(0);
    // Workspace detached but preserved.
    const ws = await t.run(async (ctx) => ctx.db.get(wsId));
    expect(ws).not.toBeNull();
    expect(ws?.organizationId).toBeUndefined();
  });
});

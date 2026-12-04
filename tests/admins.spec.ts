import { describe, expect, it } from "vitest";

import type { AdminUserDto } from "@shared/admins";
import { inviteAdminSchema, updateAdminSchema } from "@shared/admins";

import {
  adminByEmailStatement,
  adminByIdStatement,
  adminInviteStatement,
  adminListStatement,
  inviteAdmin,
  inviteDisplayName,
  rowToAdminUser,
  type InviteStore,
} from "../functions/server/d1-admins";

/** Collapses the builder's readable multi-line SQL to one line. */
function normalize(sql: string): string {
  return sql.replace(/\s+/g, " ").trim();
}

const NOW = "2026-12-04T12:00:00.000Z";

describe("adminListStatement", () => {
  it("joins the newest session and counts unexpired ones", () => {
    const statement = adminListStatement(NOW);
    const sql = normalize(statement.sql);

    expect(sql).toContain('FROM "user" u');
    expect(sql).toContain("LEFT JOIN session s");
    expect(sql).toContain('ORDER BY s2."createdAt" DESC');
    expect(sql).toContain('c."expiresAt" > ?');
    expect(sql).toContain('ORDER BY u."createdAt" ASC');
    expect(statement.params).toEqual([NOW]);
  });

  it("binds the id or email after the active-session timestamp", () => {
    expect(adminByIdStatement("user_1", NOW).params).toEqual([NOW, "user_1"]);
    expect(adminByEmailStatement("admin@example.com", NOW).params).toEqual([
      NOW,
      "admin@example.com",
    ]);
  });
});

describe("rowToAdminUser", () => {
  it("maps columns and normalizes a missing role", () => {
    const admin = rowToAdminUser({
      id: "user_1",
      name: "Ada",
      email: "ada@example.com",
      role: null,
      banned: 1,
      banReason: "spam",
      createdAt: NOW,
      lastSignInAt: "2026-12-03T09:00:00.000Z",
      lastIp: "203.0.113.9",
      activeSessionCount: 2,
    });

    expect(admin).toEqual({
      id: "user_1",
      name: "Ada",
      email: "ada@example.com",
      role: "user",
      banned: true,
      banReason: "spam",
      createdAt: NOW,
      lastSignInAt: "2026-12-03T09:00:00.000Z",
      lastIp: "203.0.113.9",
      activeSessionCount: 2,
    });
  });

  it("defaults session fields to null and zero", () => {
    const admin = rowToAdminUser({
      id: "user_2",
      name: "Grace",
      email: "grace@example.com",
      role: "admin",
      banned: 0,
      banReason: null,
      createdAt: NOW,
      lastSignInAt: null,
      lastIp: null,
      activeSessionCount: null,
    });

    expect(admin.banned).toBe(false);
    expect(admin.lastSignInAt).toBeNull();
    expect(admin.lastIp).toBeNull();
    expect(admin.activeSessionCount).toBe(0);
  });
});

describe("adminInviteStatement", () => {
  it("inserts a verified row and ignores a duplicate email", () => {
    const statement = adminInviteStatement(
      { email: "new@example.com", role: "admin" },
      NOW,
      "user_9",
    );
    const sql = normalize(statement.sql);

    expect(sql).toContain('INSERT INTO "user"');
    expect(sql).toContain('"emailVerified"');
    expect(sql).toContain("VALUES (?, ?, ?, 1, ?, 0, ?, ?)");
    expect(sql).toContain("ON CONFLICT(email) DO NOTHING");
    expect(statement.params).toEqual([
      "user_9",
      "new",
      "new@example.com",
      "admin",
      NOW,
      NOW,
    ]);
  });

  it("uses the supplied name and lowercases the email", () => {
    const statement = adminInviteStatement(
      { email: "  Mixed@Example.COM ", name: "  Ada  ", role: "user" },
      NOW,
      "user_10",
    );

    expect(statement.params[1]).toBe("Ada");
    expect(statement.params[2]).toBe("mixed@example.com");
  });
});

describe("inviteDisplayName", () => {
  it("derives a name from the local part when absent", () => {
    expect(inviteDisplayName(undefined, "ada@example.com")).toBe("ada");
    expect(inviteDisplayName("   ", "ada@example.com")).toBe("ada");
    expect(inviteDisplayName("Ada", "ada@example.com")).toBe("Ada");
  });
});

describe("inviteAdmin", () => {
  it("reports created only for the first insert (idempotent retry)", async () => {
    const existing: AdminUserDto = {
      id: "user_1",
      name: "Ada",
      email: "ada@example.com",
      role: "admin",
      banned: false,
      banReason: null,
      createdAt: NOW,
      lastSignInAt: null,
      lastIp: null,
      activeSessionCount: 0,
    };
    let calls = 0;
    const store: InviteStore = {
      insertInvite: async () => {
        calls += 1;
        return calls === 1 ? 1 : 0;
      },
      findByEmail: async () => existing,
    };

    const input = { email: "ada@example.com", role: "admin" } as const;
    const first = await inviteAdmin(store, input, NOW);
    const second = await inviteAdmin(store, input, NOW);

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(first.admin).toBe(existing);
    expect(second.admin).toBe(existing);
  });

  it("fails loudly when the row cannot be read back", async () => {
    const store: InviteStore = {
      insertInvite: async () => 1,
      findByEmail: async () => null,
    };

    await expect(
      inviteAdmin(store, { email: "x@example.com", role: "admin" }, NOW),
    ).rejects.toThrow(/could not be read back/);
  });
});

describe("inviteAdminSchema", () => {
  it("trims and lowercases the email and defaults the role", () => {
    const parsed = inviteAdminSchema.parse({
      email: "  Ada@Example.COM ",
      name: "  Ada  ",
    });

    expect(parsed.email).toBe("ada@example.com");
    expect(parsed.name).toBe("Ada");
    expect(parsed.role).toBe("admin");
  });

  it("rejects an invalid email or role", () => {
    expect(inviteAdminSchema.safeParse({ email: "not-an-email" }).success).toBe(
      false,
    );
    expect(
      inviteAdminSchema.safeParse({
        email: "ada@example.com",
        role: "owner",
      }).success,
    ).toBe(false);
  });
});

describe("updateAdminSchema", () => {
  it("accepts a role change or a ban and rejects an empty body", () => {
    expect(updateAdminSchema.safeParse({ role: "user" }).success).toBe(true);
    expect(updateAdminSchema.safeParse({ banned: true }).success).toBe(true);
    expect(updateAdminSchema.safeParse({}).success).toBe(false);
    expect(updateAdminSchema.safeParse({ role: "owner" }).success).toBe(false);
  });
});

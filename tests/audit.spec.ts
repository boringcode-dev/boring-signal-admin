import { describe, expect, it } from "vitest";

import {
  AUDIT_ACTIONS,
  auditLikePattern,
  auditListStatement,
  auditStatement,
  parseAuditJson,
  rowToAuditEntry,
} from "../functions/server/audit";

/** Collapses the builder's readable multi-line SQL to one line. */
function normalize(sql: string): string {
  return sql.replace(/\s+/g, " ").trim();
}

describe("auditStatement", () => {
  it("binds the documented column order", () => {
    const statement = auditStatement(
      {
        actorUserId: "user_1",
        actorEmail: "admin@example.com",
        action: "feed.add",
        target: "feed:7",
        after: { id: 7, url: "https://example.com/feed.xml" },
        ip: "203.0.113.9",
        userAgent: "vitest",
        createdAt: "2026-12-04T12:00:00.000Z",
      },
      "2026-12-04T23:59:59.000Z",
    );

    expect(normalize(statement.sql)).toBe(
      "INSERT INTO audit_log ( actor_user_id, actor_email, action, target, before_json, after_json, ip, user_agent, created_at ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    expect(statement.params).toEqual([
      "user_1",
      "admin@example.com",
      "feed.add",
      "feed:7",
      null,
      '{"id":7,"url":"https://example.com/feed.xml"}',
      "203.0.113.9",
      "vitest",
      "2026-12-04T12:00:00.000Z",
    ]);
  });

  it("serializes before and after documents independently", () => {
    const statement = auditStatement(
      {
        actorUserId: "user_1",
        actorEmail: "admin@example.com",
        action: "feed.toggle",
        target: "feed:7",
        before: { enabled: true },
        after: { enabled: false },
      },
      "2026-12-04T00:00:00.000Z",
    );

    expect(statement.params[4]).toBe('{"enabled":true}');
    expect(statement.params[5]).toBe('{"enabled":false}');
  });

  it("defaults missing metadata to null and stamps the insert time", () => {
    const statement = auditStatement(
      {
        actorUserId: "user_1",
        actorEmail: "admin@example.com",
        action: "refresh",
        target: "all",
      },
      "2026-12-04T00:00:00.000Z",
    );

    expect(statement.params.slice(4, 8)).toEqual([null, null, null, null]);
    expect(statement.params.at(-1)).toBe("2026-12-04T00:00:00.000Z");
  });

  it("records a null target for events without one", () => {
    const statement = auditStatement(
      {
        actorUserId: "user_1",
        actorEmail: "admin@example.com",
        action: "refresh",
        target: null,
      },
      "2026-12-04T00:00:00.000Z",
    );

    expect(statement.params[3]).toBeNull();
  });
});

describe("auditListStatement", () => {
  it("filters by action when one is supplied", () => {
    const statement = auditListStatement({ limit: 25, action: "feed.add" });

    expect(normalize(statement.sql)).toContain("WHERE action = ?");
    expect(normalize(statement.sql)).toContain(
      "ORDER BY created_at DESC, id DESC",
    );
    expect(statement.params).toEqual(["feed.add", 25]);
  });

  it("lists every action when no filter is supplied", () => {
    const statement = auditListStatement({ limit: 10 });

    expect(normalize(statement.sql)).not.toContain("WHERE");
    expect(statement.params).toEqual([10]);
  });

  it("combines actor, search, action, and time-range filters", () => {
    const statement = auditListStatement({
      limit: 25,
      action: "feed.add",
      actor: "Admin@Example.com",
      q: "feed:7",
      from: "2026-12-01T00:00:00.000Z",
      to: "2026-12-02T00:00:00.000Z",
      toExclusive: true,
    });
    const sql = normalize(statement.sql);

    expect(sql).toContain("action = ?");
    expect(sql).toContain("lower(actor_email) LIKE ? ESCAPE '\\'");
    expect(sql).toContain("lower(coalesce(target, '')) LIKE ? ESCAPE '\\'");
    expect(sql).toContain("created_at >= ?");
    expect(sql).toContain("created_at < ?");
    expect(statement.params).toEqual([
      "feed.add",
      "%admin@example.com%",
      "%feed:7%",
      "%feed:7%",
      "%feed:7%",
      "2026-12-01T00:00:00.000Z",
      "2026-12-02T00:00:00.000Z",
      25,
    ]);
  });

  it("keeps timestamp upper bounds inclusive", () => {
    const statement = auditListStatement({
      limit: 5,
      to: "2026-12-02T00:00:00.000Z",
    });

    expect(normalize(statement.sql)).toContain("created_at <= ?");
    expect(statement.params).toEqual(["2026-12-02T00:00:00.000Z", 5]);
  });
});

describe("auditLikePattern", () => {
  it("lowercases and escapes wildcards so input matches literally", () => {
    expect(auditLikePattern("50%_off\\x")).toBe("%50\\%\\_off\\\\x%");
  });
});

describe("parseAuditJson", () => {
  it("decodes stored documents", () => {
    expect(parseAuditJson('{"added":2}')).toEqual({ added: 2 });
    expect(parseAuditJson('"value"')).toBe("value");
  });

  it("returns null for missing or unreadable documents", () => {
    expect(parseAuditJson(null)).toBeNull();
    expect(parseAuditJson("   ")).toBeNull();
    expect(parseAuditJson("{not json")).toBeNull();
  });
});

describe("rowToAuditEntry", () => {
  it("maps snake_case columns to the shared DTO", () => {
    const entry = rowToAuditEntry({
      id: 3,
      actor_user_id: "user_1",
      actor_email: "admin@example.com",
      action: "feed.remove",
      target: "feed:7",
      before_json: '{"id":7}',
      after_json: null,
      ip: "203.0.113.9",
      user_agent: "vitest",
      created_at: "2026-12-04T12:00:00.000Z",
    });

    expect(entry).toEqual({
      id: 3,
      actorUserId: "user_1",
      actorEmail: "admin@example.com",
      action: "feed.remove",
      target: "feed:7",
      before: { id: 7 },
      after: null,
      ip: "203.0.113.9",
      userAgent: "vitest",
      createdAt: "2026-12-04T12:00:00.000Z",
    });
  });

  it("keeps unreadable documents as null", () => {
    const entry = rowToAuditEntry({
      id: 4,
      actor_user_id: "user_1",
      actor_email: "admin@example.com",
      action: "refresh",
      target: "all",
      before_json: "{broken",
      after_json: "{broken",
      ip: null,
      user_agent: null,
      created_at: "2026-12-04T12:00:00.000Z",
    });

    expect(entry.before).toBeNull();
    expect(entry.after).toBeNull();
  });
});

describe("AUDIT_ACTIONS", () => {
  it("covers every mutation the admin API records", () => {
    expect(AUDIT_ACTIONS).toEqual([
      "feed.add",
      "feed.remove",
      "feed.toggle",
      "feed.update",
      "feed.reorder",
      "feed.opml_import",
      "category.create",
      "category.rename",
      "category.reorder",
      "category.remove",
      "category.assign",
      "refresh",
      "saved.purge",
      "saved.retention_run",
      "system.budget_alert",
      "admin.invite",
      "admin.role",
      "admin.ban",
      "admin.unban",
      "admin.session_revoke",
      "admin.session_revoke_all",
    ]);
  });
});

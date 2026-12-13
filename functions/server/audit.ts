// Append-only audit trail for admin mutations.
//
// Rows live in DB_ADMIN and are never updated or deleted by the app; the
// migration adds triggers that abort either statement. The pure statement
// builders keep the persisted event shape reviewable and testable without a
// D1 binding, and the prepared-statement variant can be added to an existing
// DB.batch alongside the mutation it describes.

import type { Context } from "hono";

import type { AuditLogEntry } from "@shared/audit";

import type { AppEnv } from "./env";

/** Every mutation the admin API records. */
export const AUDIT_ACTIONS = [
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
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export interface AuditEvent {
  actorUserId: string;
  actorEmail: string;
  action: AuditAction;
  target: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  userAgent?: string | null;
  /** Defaults to the insert time. */
  createdAt?: string;
}

/** One prepared-statement description, kept pure so the stored event shape
 * can be asserted without a D1 binding. */
export interface AuditStatement {
  sql: string;
  params: Array<string | number | null>;
}

export const AUDIT_INSERT_SQL = `
  INSERT INTO audit_log (
    actor_user_id, actor_email, action, target,
    before_json, after_json, ip, user_agent, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`;

function serialize(value: unknown): string | null {
  return value === undefined || value === null ? null : JSON.stringify(value);
}

/** Builds the insert statement for one event, binding the documented column
 * order. `now` supplies created_at when the event does not. */
export function auditStatement(
  event: AuditEvent,
  now: string = new Date().toISOString(),
): AuditStatement {
  return {
    sql: AUDIT_INSERT_SQL,
    params: [
      event.actorUserId,
      event.actorEmail,
      event.action,
      event.target,
      serialize(event.before),
      serialize(event.after),
      event.ip ?? null,
      event.userAgent ?? null,
      event.createdAt ?? now,
    ],
  };
}

/** A prepared statement for batching the audit row with other writes. */
export function auditPreparedStatement(
  db: D1Database,
  event: AuditEvent,
): D1PreparedStatement {
  const statement = auditStatement(event);
  return db.prepare(statement.sql).bind(...statement.params);
}

/** Appends one audit row. Call it only after the mutation it describes
 * succeeded. */
export async function recordAudit(
  db: D1Database,
  event: AuditEvent,
): Promise<void> {
  await auditPreparedStatement(db, event).run();
}

/** Session and request metadata for an audit event. Routes using it sit
 * behind requireAdmin, so a missing session is a programming error. */
export function auditActor(c: Context<AppEnv>): {
  actorUserId: string;
  actorEmail: string;
  ip: string | null;
  userAgent: string | null;
} {
  const session = c.get("session");
  if (!session) {
    throw new Error("audit events require an authenticated session");
  }
  return {
    actorUserId: session.id,
    actorEmail: session.email,
    ip: c.req.header("cf-connecting-ip") ?? null,
    userAgent: c.req.header("user-agent") ?? null,
  };
}

/** Parses a stored before/after document; unreadable JSON becomes null. */
export function parseAuditJson(raw: string | null): unknown {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

interface AuditRow {
  id: number;
  actor_user_id: string;
  actor_email: string;
  action: string;
  target: string | null;
  before_json: string | null;
  after_json: string | null;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
}

export interface AuditListParams {
  limit: number;
  /** Exact action name. */
  action?: string;
  /** Case-insensitive substring of the actor email. */
  actor?: string;
  /** Case-insensitive substring of target, action, or actor email. */
  q?: string;
  /** Inclusive lower bound on created_at, ISO 8601. */
  from?: string;
  /** Upper bound on created_at, ISO 8601. */
  to?: string;
  /** Date-only upper bounds exclude the midnight after the selected day. */
  toExclusive?: boolean;
}

/** A bound LIKE pattern for a case-insensitive "contains" match. Backslashes,
 * percent signs, and underscores in user input match literally. */
export function auditLikePattern(value: string): string {
  return `%${value.toLowerCase().replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

/** SQL for one page of the trail, newest first. Every filter is bound, never
 * interpolated. */
export function auditListStatement({
  limit,
  action,
  actor,
  q,
  from,
  to,
  toExclusive = false,
}: AuditListParams): AuditStatement {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (action) {
    conditions.push("action = ?");
    params.push(action);
  }
  if (actor) {
    conditions.push(`lower(actor_email) LIKE ? ESCAPE '\\'`);
    params.push(auditLikePattern(actor));
  }
  if (q) {
    const pattern = auditLikePattern(q);
    conditions.push(
      `(lower(coalesce(target, '')) LIKE ? ESCAPE '\\'
        OR lower(action) LIKE ? ESCAPE '\\'
        OR lower(actor_email) LIKE ? ESCAPE '\\')`,
    );
    params.push(pattern, pattern, pattern);
  }
  if (from) {
    conditions.push("created_at >= ?");
    params.push(from);
  }
  if (to) {
    conditions.push(toExclusive ? "created_at < ?" : "created_at <= ?");
    params.push(to);
  }

  params.push(limit);
  return {
    sql: `
      SELECT id, actor_user_id, actor_email, action, target,
             before_json, after_json, ip, user_agent, created_at
      FROM audit_log
      ${conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : ""}
      ORDER BY created_at DESC, id DESC
      LIMIT ?
    `,
    params,
  };
}

export function rowToAuditEntry(row: AuditRow): AuditLogEntry {
  return {
    id: row.id,
    actorUserId: row.actor_user_id,
    actorEmail: row.actor_email,
    action: row.action,
    target: row.target,
    before: parseAuditJson(row.before_json),
    after: parseAuditJson(row.after_json),
    ip: row.ip,
    userAgent: row.user_agent,
    createdAt: row.created_at,
  };
}

export async function listAuditEntries(
  db: D1Database,
  params: AuditListParams,
): Promise<AuditLogEntry[]> {
  const statement = auditListStatement(params);
  const { results } = await db
    .prepare(statement.sql)
    .bind(...statement.params)
    .all<AuditRow>();
  return results.map(rowToAuditEntry);
}

// Audit-trail DTOs shared by the SPA and the Pages Function.
//
// Types only: importing a type costs nothing at runtime, so the client bundle
// never pulls server code. The shapes mirror functions/server/audit.ts and the
// audit_log table in db/migrations/0003_audit_log.sql.

/** One append-only audit row, newest first in the list response. */
export interface AuditLogEntry {
  id: number;
  actorUserId: string;
  actorEmail: string;
  /** Dotted action name, e.g. "feed.add" or "refresh". */
  action: string;
  target: string | null;
  /** Decoded before_json; null when absent or unreadable. */
  before: unknown;
  /** Decoded after_json; null when absent or unreadable. */
  after: unknown;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
}

/** Filters the trail supports; null fields were not applied. */
export interface AuditLogFilters {
  action: string | null;
  actor: string | null;
  q: string | null;
  /** Inclusive lower bound, ISO 8601. */
  from: string | null;
  /** Upper bound: exclusive for date-only values, inclusive for timestamps. */
  to: string | null;
}

export interface AuditLogResponse {
  entries: AuditLogEntry[];
  limit: number;
  filters: AuditLogFilters;
}

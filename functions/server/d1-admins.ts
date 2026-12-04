// D1 access for admin-user management. Reads join the Better Auth user table
// with its newest session and an active-session count. The SQL builders stay
// pure so tests can assert the exact query shape without a D1 binding.
//
// The invite inserts directly: Better Auth's admin-plugin create-user rejects
// a duplicate email and does not guarantee an emailVerified row, while this
// page needs an idempotent invite that the operator can retry safely. Role,
// ban, and session mutations go through the plugin's own API in the route.

import type { AdminUserDto, InviteAdminInput } from "@shared/admins";

/** One prepared-statement description, kept pure so tests can assert the
 * bound values without a D1 binding. */
export interface StatementDescription {
  sql: string;
  params: Array<string | number | null>;
}

interface AdminRow {
  id: string;
  name: string;
  email: string;
  role: string | null;
  banned: number | null;
  banReason: string | null;
  createdAt: string;
  lastSignInAt: string | null;
  lastIp: string | null;
  activeSessionCount: number | null;
}

/** Shared projection: user columns plus the newest session and the count of
 * unexpired sessions. The first bound parameter is always `now`. */
const ADMIN_SELECT = `
  SELECT
    u.id,
    u.name,
    u.email,
    u.role,
    u.banned,
    u."banReason" AS banReason,
    u."createdAt" AS createdAt,
    s."createdAt" AS lastSignInAt,
    s."ipAddress" AS lastIp,
    (
      SELECT COUNT(*) FROM session c
      WHERE c."userId" = u.id AND c."expiresAt" > ?
    ) AS activeSessionCount
  FROM "user" u
  LEFT JOIN session s ON s.id = (
    SELECT s2.id FROM session s2
    WHERE s2."userId" = u.id
    ORDER BY s2."createdAt" DESC, s2.id DESC
    LIMIT 1
  )
`;

export const ADMIN_LIST_SQL = `${ADMIN_SELECT}
  ORDER BY u."createdAt" ASC, u.id ASC`;

const ADMIN_BY_ID_SQL = `${ADMIN_SELECT} WHERE u.id = ?`;
const ADMIN_BY_EMAIL_SQL = `${ADMIN_SELECT} WHERE u.email = ?`;

/** Newest-first list of every admin user, with session metadata. */
export function adminListStatement(now: string): StatementDescription {
  return { sql: ADMIN_LIST_SQL, params: [now] };
}

export function adminByIdStatement(
  id: string,
  now: string,
): StatementDescription {
  return { sql: ADMIN_BY_ID_SQL, params: [now, id] };
}

export function adminByEmailStatement(
  email: string,
  now: string,
): StatementDescription {
  return { sql: ADMIN_BY_EMAIL_SQL, params: [now, email] };
}

export function rowToAdminUser(row: AdminRow): AdminUserDto {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role && row.role.length > 0 ? row.role : "user",
    banned: (row.banned ?? 0) !== 0,
    banReason: row.banReason ?? null,
    createdAt: row.createdAt,
    lastSignInAt: row.lastSignInAt ?? null,
    lastIp: row.lastIp ?? null,
    activeSessionCount: Number(row.activeSessionCount ?? 0),
  };
}

export async function listAdmins(
  db: D1Database,
  now: string,
): Promise<AdminUserDto[]> {
  const statement = adminListStatement(now);
  const { results } = await db
    .prepare(statement.sql)
    .bind(...statement.params)
    .all<AdminRow>();
  return results.map(rowToAdminUser);
}

export async function getAdminById(
  db: D1Database,
  id: string,
  now: string,
): Promise<AdminUserDto | null> {
  const statement = adminByIdStatement(id, now);
  const row = await db
    .prepare(statement.sql)
    .bind(...statement.params)
    .first<AdminRow>();
  return row ? rowToAdminUser(row) : null;
}

export async function getAdminByEmail(
  db: D1Database,
  email: string,
  now: string,
): Promise<AdminUserDto | null> {
  const statement = adminByEmailStatement(email, now);
  const row = await db
    .prepare(statement.sql)
    .bind(...statement.params)
    .first<AdminRow>();
  return row ? rowToAdminUser(row) : null;
}

/** Derives the display name from the local part when the operator leaves it
 * blank; the user table requires a non-empty name. */
export function inviteDisplayName(name: string | undefined, email: string) {
  const trimmed = name?.trim();
  if (trimmed) return trimmed;
  const local = email.split("@")[0] ?? email;
  return local.slice(0, 120) || email;
}

/**
 * Idempotent invite: `ON CONFLICT(email) DO NOTHING` makes a retry a no-op
 * instead of an error, and `emailVerified = 1` lets the seeded address sign
 * in through the magic-link plugin, which disables sign-up.
 */
export function adminInviteStatement(
  input: InviteAdminInput,
  now: string,
  id: string = crypto.randomUUID(),
): StatementDescription {
  const email = input.email.trim().toLowerCase();
  return {
    sql: `
      INSERT INTO "user" (
        id, name, email, "emailVerified", role, banned, "createdAt", "updatedAt"
      ) VALUES (?, ?, ?, 1, ?, 0, ?, ?)
      ON CONFLICT(email) DO NOTHING
    `,
    params: [
      id,
      inviteDisplayName(input.name, email),
      email,
      input.role,
      now,
      now,
    ],
  };
}

export interface InviteStore {
  /** Returns the number of rows inserted (0 when the email already exists). */
  insertInvite(statement: StatementDescription): Promise<number>;
  findByEmail(email: string, now: string): Promise<AdminUserDto | null>;
}

export function d1InviteStore(db: D1Database): InviteStore {
  return {
    async insertInvite(statement) {
      const { meta } = await db
        .prepare(statement.sql)
        .bind(...statement.params)
        .run();
      return meta.changes ?? 0;
    },
    findByEmail: (email, now) => getAdminByEmail(db, email, now),
  };
}

export interface InviteOutcome {
  admin: AdminUserDto;
  created: boolean;
}

/** Inserts the invite and reads the resulting row back. `created` is false on
 * an idempotent retry, so the caller knows whether to write an audit row. */
export async function inviteAdmin(
  store: InviteStore,
  input: InviteAdminInput,
  now: string = new Date().toISOString(),
): Promise<InviteOutcome> {
  const changes = await store.insertInvite(adminInviteStatement(input, now));
  const admin = await store.findByEmail(input.email, now);
  if (!admin) {
    throw new Error("invited user could not be read back");
  }
  return { admin, created: changes > 0 };
}

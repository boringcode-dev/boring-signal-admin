// Drizzle description of the admin-owned D1 database. Better Auth talks to the
// raw D1 binding directly; this schema exists so the tables have one typed,
// reviewable definition and so future admin tables join it. Migrations stay
// plain SQL under db/migrations and are applied with wrangler.

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** Better Auth core table, plus the admin plugin's role/ban columns. */
export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("emailVerified", { mode: "boolean" })
    .notNull()
    .default(false),
  image: text("image"),
  createdAt: text("createdAt").notNull(),
  updatedAt: text("updatedAt").notNull(),
  role: text("role"),
  banned: integer("banned", { mode: "boolean" }).default(false),
  banReason: text("banReason"),
  banExpires: text("banExpires"),
});

export const session = sqliteTable("session", {
  id: text("id").primaryKey(),
  expiresAt: text("expiresAt").notNull(),
  token: text("token").notNull().unique(),
  createdAt: text("createdAt").notNull(),
  updatedAt: text("updatedAt").notNull(),
  ipAddress: text("ipAddress"),
  userAgent: text("userAgent"),
  userId: text("userId")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  impersonatedBy: text("impersonatedBy"),
});

/** Present for a future OAuth provider; magic link stores no account row. */
export const account = sqliteTable("account", {
  id: text("id").primaryKey(),
  accountId: text("accountId").notNull(),
  providerId: text("providerId").notNull(),
  userId: text("userId")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("accessToken"),
  refreshToken: text("refreshToken"),
  idToken: text("idToken"),
  accessTokenExpiresAt: text("accessTokenExpiresAt"),
  refreshTokenExpiresAt: text("refreshTokenExpiresAt"),
  scope: text("scope"),
  password: text("password"),
  createdAt: text("createdAt").notNull(),
  updatedAt: text("updatedAt").notNull(),
});

/** Holds hashed magic-link tokens (storeToken: "hashed"). */
export const verification = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: text("expiresAt").notNull(),
  createdAt: text("createdAt").notNull(),
  updatedAt: text("updatedAt").notNull(),
});

/**
 * Append-only receipt for one manual refresh action. `sources` and
 * `failedSources` are JSON arrays of boring-signal source keys; `triggeredBy`
 * is the admin's email. Rows are never updated or deleted.
 */
export const refreshRuns = sqliteTable("refresh_runs", {
  id: text("id").primaryKey(),
  triggeredBy: text("triggered_by").notNull(),
  createdAt: text("created_at").notNull(),
  sources: text("sources").notNull(),
  publishedCount: integer("published_count").notNull(),
  failedSources: text("failed_sources").notNull(),
});

/** Append-only audit trail for admin mutations (see audit.ts). The migration
 * adds triggers that reject UPDATE and DELETE. */
export const auditLog = sqliteTable("audit_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  actorUserId: text("actor_user_id").notNull(),
  actorEmail: text("actor_email").notNull(),
  action: text("action").notNull(),
  target: text("target"),
  beforeJson: text("before_json"),
  afterJson: text("after_json"),
  ip: text("ip"),
  userAgent: text("user_agent"),
  createdAt: text("created_at").notNull(),
});

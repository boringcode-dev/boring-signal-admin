// Admin-user management contracts shared by the SPA and the Pages Function.
// The Zod schemas validate request bodies at the API boundary and infer the
// input types the UI reuses, so the two sides cannot drift.

import { z } from "zod";

/** Roles the admin console can assign. Better Auth stores the role name as a
 * string; this list is the allowlist for every write path. */
export const ADMIN_ROLES = ["admin", "user"] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export const inviteAdminSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  name: z.string().trim().min(1).max(120).optional(),
  role: z.enum(ADMIN_ROLES).default("admin"),
});

/** A PATCH applies a role change, a ban, or an unban. At least one field is
 * required so an empty body cannot produce a no-op audit row. */
export const updateAdminSchema = z
  .object({
    role: z.enum(ADMIN_ROLES).optional(),
    banned: z.boolean().optional(),
    banReason: z.string().trim().min(1).max(200).optional(),
  })
  .refine((value) => value.role !== undefined || value.banned !== undefined, {
    message: "provide role or banned",
  });

export type InviteAdminInput = z.infer<typeof inviteAdminSchema>;
export type UpdateAdminInput = z.infer<typeof updateAdminSchema>;

/** One admin row: the Better Auth user joined with its newest session and an
 * active-session count. Never carries a session token. */
export interface AdminUserDto {
  id: string;
  email: string;
  name: string;
  role: string;
  banned: boolean;
  banReason: string | null;
  createdAt: string;
  /** Newest session's creation time, the closest thing to a last sign-in. */
  lastSignInAt: string | null;
  /** Newest session's IP address. */
  lastIp: string | null;
  activeSessionCount: number;
}

export interface AdminListResponse {
  admins: AdminUserDto[];
}

export interface InviteAdminResponse {
  admin: AdminUserDto;
  /** False when the address already had a user row (the invite is idempotent
   * on email). */
  created: boolean;
}

export interface UpdateAdminResponse {
  admin: AdminUserDto;
}

/** Session metadata exposed to the SPA. The token is deliberately absent. */
export interface AdminSessionDto {
  id: string;
  createdAt: string;
  expiresAt: string;
  ipAddress: string | null;
  userAgent: string | null;
  active: boolean;
}

export interface AdminSessionListResponse {
  sessions: AdminSessionDto[];
}

export interface RevokeAllSessionsResponse {
  ok: true;
}

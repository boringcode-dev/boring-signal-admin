// Saved-article retention contracts shared by the SPA and the Pages Function.
//
// Types plus the two request schemas: the server validates with them and the
// UI imports the inferred shapes, so the two can never drift.

import { z } from "zod";

/**
 * saved_articles.key_hash is the SHA-256 hex of the client's sync key,
 * lowercase (boring-signal core/sync.ts hashSyncKey). This is the only form
 * the admin accepts for a purge, so a display mask can never be mistaken for
 * an address.
 */
export const KEY_HASH_PATTERN = /^[a-f0-9]{64}$/;

/** Setting key inside DB_ADMIN.admin_settings. */
export const SAVED_RETENTION_KEY = "saved_retention_days";

/** One day to ten years; a window outside this range is a configuration
 * mistake, not a retention policy. */
export const MIN_RETENTION_DAYS = 1;
export const MAX_RETENTION_DAYS = 3650;

export const savedRetentionSchema = z.object({
  days: z.number().int().min(MIN_RETENTION_DAYS).max(MAX_RETENTION_DAYS),
});

export const savedPurgeSchema = z.object({
  keyHash: z
    .string()
    .regex(KEY_HASH_PATTERN, "must be a lowercase hex SHA-256 digest"),
});

/** Current retention setting; `days` is null until an admin sets one. */
export interface SavedRetentionSetting {
  days: number | null;
}

export interface SavedPurgeResult {
  keyHash: string;
  deleted: number;
  totalBytes: number;
}

export interface SavedRetentionRunResult {
  deleted: number;
  retentionDays: number;
  /** ISO cutoff used; rows strictly before it were deleted. */
  cutoff: string;
}

export type SavedRetentionInput = z.infer<typeof savedRetentionSchema>;
export type SavedPurgeInput = z.infer<typeof savedPurgeSchema>;

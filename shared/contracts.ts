// Cross-boundary contracts shared by the SPA and the Pages Function.
// Zod schemas are the single source of truth for request validation and the
// inferred types the UI imports, so the two can never drift.

import { z } from "zod";

/** RFC 7807-shaped error body. */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: string;
}

export interface SessionResponse {
  user: SessionUser;
  expiresAt: string;
}

/**
 * Refresh queue message consumed by boring-signal. The shape is a pinned
 * cross-repo contract (boring-signal platforms/cloudflare/src/refreshQueue.ts,
 * REFRESH_MESSAGE_VERSION = 1). Changing it breaks the consumer.
 */
export const REFRESH_MESSAGE_VERSION = 1 as const;

export interface RefreshQueueMessage {
  version: typeof REFRESH_MESSAGE_VERSION;
  source: string;
  /** Epoch milliseconds of the admin action; the consumer uses it as the run id. */
  runId: number;
  weekly: boolean;
}

/** boring-signal enforces a 20-feed cap at its own write path. */
export const MAX_FEEDS_PER_INSTANCE = 20;

export const feedUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" || url.protocol === "http:";
    } catch {
      return false;
    }
  }, "must be an http(s) URL");

export const addFeedSchema = z.object({
  url: feedUrlSchema,
  title: z.string().trim().max(160).optional(),
});

export const opmlImportSchema = z.object({
  xml: z
    .string()
    .min(1)
    .max(512 * 1024),
});

export const toggleFeedSchema = z.object({
  enabled: z.boolean(),
});

/** Server-side preview of a feed URL before it is added. Never writes. */
export const testFeedSchema = z.object({
  url: feedUrlSchema,
});

/**
 * Partial update of a feed. At least one field is required; the route
 * normalizes and dedupes a changed URL before writing.
 */
export const updateFeedSchema = z
  .object({
    enabled: z.boolean().optional(),
    title: z.string().trim().max(160).optional(),
    url: feedUrlSchema.optional(),
  })
  .refine(
    (value) =>
      value.enabled !== undefined ||
      value.title !== undefined ||
      value.url !== undefined,
    { message: "provide at least one of enabled, title, or url" },
  );

export const feedMoveDirectionSchema = z.enum(["up", "down"]);

/** Moves one feed one position in the configured display order. */
export const moveFeedSchema = z.object({
  direction: feedMoveDirectionSchema,
});

/** Free-text category label; uniqueness is case-insensitive in D1. */
export const categoryNameSchema = z.string().trim().min(1).max(40);

export const createCategorySchema = z.object({
  name: categoryNameSchema,
});

export const renameCategorySchema = z.object({
  name: categoryNameSchema,
});

/** Moves one category one position in the display order. */
export const moveCategorySchema = z.object({
  direction: feedMoveDirectionSchema,
});

/**
 * Replaces one source's category links. `source` is validated by the route
 * against the built-in keys and the `feed:<id>` shape.
 */
export const setSourceCategoriesSchema = z.object({
  source: z.string().trim().min(1).max(120),
  categoryIds: z.array(z.number().int().positive()).max(100),
});

export const bulkFeedActionSchema = z.enum(["enable", "pause", "delete"]);

/**
 * Bulk mutation over a set of feed ids. Duplicate ids are harmless; the
 * route dedupes them and reports one outcome per feed.
 */
export const bulkFeedSchema = z.object({
  action: bulkFeedActionSchema,
  ids: z.array(z.number().int().positive()).min(1).max(100),
});

export const refreshRequestSchema = z.object({
  /** Omit to refresh every configured source. */
  source: z.string().trim().min(1).max(120).optional(),
});

export const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

export type AddFeedInput = z.infer<typeof addFeedSchema>;
export type OpmlImportInput = z.infer<typeof opmlImportSchema>;
export type ToggleFeedInput = z.infer<typeof toggleFeedSchema>;
export type TestFeedInput = z.infer<typeof testFeedSchema>;
export type UpdateFeedInput = z.infer<typeof updateFeedSchema>;
export type FeedMoveDirection = z.infer<typeof feedMoveDirectionSchema>;
export type MoveFeedInput = z.infer<typeof moveFeedSchema>;
export type CategoryName = z.infer<typeof categoryNameSchema>;
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type RenameCategoryInput = z.infer<typeof renameCategorySchema>;
export type MoveCategoryInput = z.infer<typeof moveCategorySchema>;
export type SetSourceCategoriesInput = z.infer<
  typeof setSourceCategoriesSchema
>;
export type BulkFeedInput = z.infer<typeof bulkFeedSchema>;
export type BulkFeedAction = z.infer<typeof bulkFeedActionSchema>;
export type RefreshRequest = z.infer<typeof refreshRequestSchema>;
export type PaginationInput = z.infer<typeof paginationSchema>;

export function problem(
  status: number,
  title: string,
  detail?: string,
): ProblemDetails {
  return {
    type: "about:blank",
    title,
    status,
    ...(detail ? { detail } : {}),
  };
}

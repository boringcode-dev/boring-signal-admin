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

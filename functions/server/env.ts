import type { SessionUser } from "@shared/contracts";

export interface Bindings {
  /** Admin-owned D1: auth tables. */
  DB_ADMIN: D1Database;
  /** boring-signal D1, bound read/write. Writes are scoped to feed management. */
  DB_SIGNAL: D1Database;
  /** boring-signal refresh queue, producer-only. */
  REFRESH_QUEUE: Queue<unknown>;
  /** Account id and token for the Email Sending REST API. */
  CLOUDFLARE_ACCOUNT_ID: string;
  EMAIL_API_TOKEN?: string;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  ADMIN_SEED_EMAIL: string;
  TURNSTILE_SECRET_KEY?: string;
  ENVIRONMENT?: string;
  /** Set by Pages on preview deployments. */
  CF_PAGES_URL?: string;
}

export interface Variables {
  session: SessionUser | null;
}

export type AppEnv = {
  Bindings: Bindings;
  Variables: Variables;
};

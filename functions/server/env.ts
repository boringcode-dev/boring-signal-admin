import type { SessionUser } from "@shared/contracts";

export interface Bindings {
  /** Admin-owned D1: auth tables. */
  DB_ADMIN: D1Database;
  /** boring-signal D1, bound read/write. Writes are scoped to feed and
   * category management. */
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
  /** Deployed build metadata; absent outside a Pages deployment. */
  CF_PAGES_COMMIT_SHA?: string;
  CF_PAGES_BRANCH?: string;
  CF_PAGES_COMMIT_TIME?: string;
  /** Optional read-scoped (Account Analytics: Read) token for the GraphQL
   * analytics API. The System page degrades cleanly when it is absent. */
  CF_ANALYTICS_API_TOKEN?: string;
  /** boring-signal origin for the explicit preview-fetch proxy. Cache hits
   * never reach it; only a user-triggered fetch does. */
  SIGNAL_ORIGIN?: string;
}

export interface Variables {
  session: SessionUser | null;
}

export type AppEnv = {
  Bindings: Bindings;
  Variables: Variables;
};

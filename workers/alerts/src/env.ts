export interface Env {
  /** boring-signal D1: read-only `sync_state` lookups. */
  DB_SIGNAL: D1Database;
  /** Admin D1: `user` recipients and the `source_alert_state` dedupe table. */
  DB_ADMIN: D1Database;
  /** Account id for the Email Sending REST API. */
  CLOUDFLARE_ACCOUNT_ID: string;
  /** Scoped API token with Email Sending permission. */
  EMAIL_API_TOKEN?: string;
  /** Read-scoped token (Account Analytics: Read) for the budget check. */
  CF_ANALYTICS_API_TOKEN?: string;
}

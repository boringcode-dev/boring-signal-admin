-- Minimal sandbox for boring-signal's D1 (DB_SIGNAL) during E2E runs.
--
-- The dashboard read path queries these tables; without them the local
-- database created by `wrangler pages dev` is empty and /api/dashboard 500s.
-- Only the columns the dashboard actually reads are defined. The real service
-- owns the full schema; this file is a test fixture, never applied remotely.
CREATE TABLE IF NOT EXISTS item_counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS feeds (
  id INTEGER PRIMARY KEY,
  url TEXT NOT NULL,
  title TEXT,
  title_override TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS digests (
  id INTEGER PRIMARY KEY,
  window_start TEXT NOT NULL,
  window_end TEXT NOT NULL,
  body_json TEXT NOT NULL,
  model TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_state (
  source TEXT PRIMARY KEY,
  last_attempt_at TEXT,
  last_success_at TEXT,
  last_error TEXT,
  last_error_kind TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  health_state TEXT,
  item_count INTEGER NOT NULL DEFAULT 0
);

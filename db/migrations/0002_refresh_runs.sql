-- Append-only receipts for manual refresh actions. One row is written per
-- "Refresh" / "Refresh all" request so the operator can confirm the queued
-- run reached the queue (and, later, whether each source advanced).
--
-- sources / failed_sources are JSON arrays of boring-signal source keys
-- (built-in keys such as `hackernews`, or `feed:<id>`). triggered_by is the
-- admin's email, the actor the dashboard shows. created_at is ISO-8601 TEXT.

CREATE TABLE IF NOT EXISTS refresh_runs (
  id TEXT PRIMARY KEY NOT NULL,
  triggered_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  sources TEXT NOT NULL,
  published_count INTEGER NOT NULL,
  failed_sources TEXT NOT NULL
);

-- The list endpoint and dashboard always read newest first.
CREATE INDEX IF NOT EXISTS idx_refresh_runs_created_at
  ON refresh_runs(created_at DESC);

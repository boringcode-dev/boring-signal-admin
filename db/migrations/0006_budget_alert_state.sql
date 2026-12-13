-- Per-metric dedupe for free-tier budget alerts (workers/alerts). A row means
-- the metric is above the admin's threshold and an email has been delivered,
-- so the hourly check stays quiet until usage falls back below the threshold
-- (which deletes the row and re-arms the alert). Lives in the admin database
-- so the Worker never writes to boring-signal's D1.

CREATE TABLE IF NOT EXISTS budget_alert_state (
  metric TEXT PRIMARY KEY NOT NULL,
  notified_at TEXT NOT NULL
);

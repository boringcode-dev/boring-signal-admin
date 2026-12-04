-- Per-source alert dedupe for the scheduled alerting Worker (workers/alerts).
-- One row per source remembers the last observed health state and when an
-- alert email was last sent, so a persistent incident sends one email and a
-- recovery sends one follow-up. Lives in the admin database so the Worker
-- never writes to boring-signal's D1.

CREATE TABLE IF NOT EXISTS source_alert_state (
  source TEXT PRIMARY KEY,
  last_state TEXT,
  notified_at TEXT
);

-- Key/value settings owned by the admin app (DB_ADMIN).
--
-- A single narrow table keeps operational knobs out of the auth schema and
-- lets a setting be added without a new table. The first consumer is
-- `saved_retention_days`; the value is stored as text and validated by the
-- application on read, so a hand-edited row can never become a surprising
-- retention window. (`key` is quoted because it is a SQLite keyword.)

CREATE TABLE IF NOT EXISTS admin_settings (
  "key" TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);

// Free-tier alert threshold storage. The setting lives in DB_ADMIN's
// admin_settings table, like saved_retention_days; the value is validated on
// read so a hand-edited row can never produce a surprising alert.

import {
  BUDGET_ALERT_THRESHOLD_KEY,
  parseBudgetAlertThreshold,
} from "@shared/budget";

/** Reads the current setting; the key is bound, never interpolated. */
export const BUDGET_ALERT_SELECT_SQL = `SELECT value FROM admin_settings WHERE "key" = ?`;

/** Inserts or replaces the setting. */
export const BUDGET_ALERT_UPSERT_SQL = `
  INSERT INTO admin_settings ("key", value) VALUES (?, ?)
  ON CONFLICT("key") DO UPDATE SET value = excluded.value
`;

/** Effective threshold; the documented default until an admin saves one. */
export async function getBudgetAlertThreshold(db: D1Database): Promise<number> {
  const row = await db
    .prepare(BUDGET_ALERT_SELECT_SQL)
    .bind(BUDGET_ALERT_THRESHOLD_KEY)
    .first<{ value: string }>();
  return parseBudgetAlertThreshold(row?.value);
}

/** Stores the threshold. The route schema validates it before this runs. */
export async function setBudgetAlertThreshold(
  db: D1Database,
  thresholdPct: number,
): Promise<void> {
  await db
    .prepare(BUDGET_ALERT_UPSERT_SQL)
    .bind(BUDGET_ALERT_THRESHOLD_KEY, String(thresholdPct))
    .run();
}

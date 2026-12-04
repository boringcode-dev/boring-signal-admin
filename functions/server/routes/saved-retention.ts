// Saved-article retention and purge endpoints. Mounted behind requireAdmin,
// so every handler runs with an authenticated admin session. Setting reads
// and writes go to DB_ADMIN; deletions are confined to DB_SIGNAL's
// saved_articles table.

import { Hono } from "hono";

import type {
  SavedRetentionSetting,
  SavedRetentionRunResult,
} from "@shared/saved";
import { savedPurgeSchema, savedRetentionSchema } from "@shared/saved";

import { auditActor, recordAudit } from "../audit";
import type { AppEnv } from "../env";
import { parseBody, problemResponse } from "../http";
import {
  getRetentionDays,
  purgeSavedKey,
  retentionCutoff,
  runSavedRetention,
  setRetentionDays,
} from "../saved-retention";

export const savedRetentionRoutes = new Hono<AppEnv>();

savedRetentionRoutes.get("/saved/retention", async (c) => {
  const body: SavedRetentionSetting = {
    days: await getRetentionDays(c.env.DB_ADMIN),
  };
  return c.json(body);
});

savedRetentionRoutes.put("/saved/retention", async (c) => {
  const { days } = await parseBody(c, savedRetentionSchema);
  await setRetentionDays(c.env.DB_ADMIN, days);
  const body: SavedRetentionSetting = { days };
  return c.json(body);
});

/**
 * Runs retention now. The cron Worker is not involved: this is the manual
 * path called by the admin UI, and the Worker can call the same service
 * later. A run with no configured window is rejected rather than deleting
 * based on an implicit default.
 */
savedRetentionRoutes.post("/saved/retention/run", async (c) => {
  const days = await getRetentionDays(c.env.DB_ADMIN);
  if (days === null) {
    return problemResponse(
      c,
      400,
      "Bad Request",
      "saved retention is not configured",
    );
  }

  const cutoff = retentionCutoff(days, Date.now());
  const deleted = await runSavedRetention(c.env.DB_SIGNAL, cutoff);

  const body: SavedRetentionRunResult = {
    deleted,
    retentionDays: days,
    cutoff,
  };
  await recordAudit(c.env.DB_ADMIN, {
    ...auditActor(c),
    action: "saved.retention_run",
    target: "saved_articles",
    after: body,
  });
  return c.json(body);
});

/**
 * Purges one key's archives. The key is the full SHA-256 hex hash shown only
 * in the admin-only usage response; the display mask is never accepted. An
 * unknown key is a 404, not a successful no-op.
 */
savedRetentionRoutes.post("/saved/purge", async (c) => {
  const { keyHash } = await parseBody(c, savedPurgeSchema);

  const result = await purgeSavedKey(c.env.DB_SIGNAL, keyHash);
  if (!result) {
    return problemResponse(c, 404, "Not Found", "unknown saved key");
  }

  await recordAudit(c.env.DB_ADMIN, {
    ...auditActor(c),
    action: "saved.purge",
    target: keyHash,
    before: { articleCount: result.deleted, totalBytes: result.totalBytes },
  });
  return c.json(result);
});

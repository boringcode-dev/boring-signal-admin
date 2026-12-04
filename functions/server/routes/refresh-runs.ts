// Refresh receipt history. Mounted behind requireAdmin like every other read
// route; receipts are append-only and never touched by the UI.

import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import type { AppEnv } from "../env";
import { listRefreshRuns } from "../refresh-runs";

const refreshRunsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(5),
});

export const refreshRunsRoutes = new Hono<AppEnv>();

refreshRunsRoutes.get("/refresh-runs", async (c) => {
  const parsed = refreshRunsQuerySchema.safeParse(c.req.query());
  if (!parsed.success) {
    throw new HTTPException(400, {
      message: parsed.error.issues
        .map((issue) =>
          issue.path.length > 0
            ? `${issue.path.join(".")}: ${issue.message}`
            : issue.message,
        )
        .join("; "),
    });
  }
  return c.json(
    await listRefreshRuns(
      c.env.DB_ADMIN,
      c.env.DB_SIGNAL,
      parsed.data.limit,
      Date.now(),
    ),
  );
});

// Read-only trend API. Mounted behind requireAdmin like the other routes, so
// every handler runs with an authenticated admin session.

import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import { getTrends, DEFAULT_TREND_DAYS, MAX_TREND_DAYS } from "../d1-read";
import type { AppEnv } from "../env";

const trendsQuerySchema = z.object({
  days: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TREND_DAYS)
    .default(DEFAULT_TREND_DAYS),
});

export const trendsRoutes = new Hono<AppEnv>();

trendsRoutes.get("/trends", async (c) => {
  const parsed = trendsQuerySchema.safeParse(c.req.query());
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
  return c.json(await getTrends(c.env.DB_SIGNAL, { days: parsed.data.days }));
});

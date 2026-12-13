// Read-only System API. Mounted behind requireAdmin with every other admin
// route; it exposes no write path.

import { Hono } from "hono";

import type { SystemOverviewDto } from "@shared/system";

import { loadAnalytics } from "../analytics";
import { checkBindings, getSummaryStats, getTableUsage } from "../d1-system";
import type { AppEnv } from "../env";
import { buildBuildInfo, buildSystemConfig } from "../system";

export const systemRoutes = new Hono<AppEnv>();

systemRoutes.get("/system", async (c) => {
  const nowMs = Date.now();
  const [tables, summaries, bindings, analytics] = await Promise.all([
    getTableUsage(c.env.DB_SIGNAL),
    getSummaryStats(c.env.DB_SIGNAL, nowMs),
    checkBindings(c.env.DB_ADMIN, c.env.DB_SIGNAL),
    loadAnalytics(c.env, nowMs),
  ]);

  const overview: SystemOverviewDto = {
    config: buildSystemConfig(c.env),
    tables,
    summaries,
    bindings,
    build: buildBuildInfo(c.env),
    analytics,
  };
  return c.json(overview);
});

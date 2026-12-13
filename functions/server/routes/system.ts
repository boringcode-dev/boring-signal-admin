// System API. Mounted behind requireAdmin with every other admin route. Reads
// deployment, storage, and free-tier status; the only write is the email
// alert threshold, and the only side effect is the sample alert email.

import { Hono } from "hono";

import { loadAnalytics } from "@shared/analytics";
import {
  budgetAlertThresholdSchema,
  buildBudgetAlertEmail,
  sampleBudgetAlertItems,
  type BudgetAlertTestDto,
} from "@shared/budget";
import type { BudgetAlertDto, SystemOverviewDto } from "@shared/system";

import { auditActor, recordAudit } from "../audit";
import { getBudgetAlertThreshold, setBudgetAlertThreshold } from "../budget";
import { checkBindings, getSummaryStats, getTableUsage } from "../d1-system";
import { sendTransactionalEmail } from "../email";
import type { AppEnv } from "../env";
import { parseBody, problemResponse } from "../http";
import { buildBuildInfo, buildSystemConfig } from "../system";

export const systemRoutes = new Hono<AppEnv>();

systemRoutes.get("/system", async (c) => {
  const nowMs = Date.now();
  const [tables, summaries, bindings, analytics, thresholdPct] =
    await Promise.all([
      getTableUsage(c.env.DB_SIGNAL),
      getSummaryStats(c.env.DB_SIGNAL, nowMs),
      checkBindings(c.env.DB_ADMIN, c.env.DB_SIGNAL),
      loadAnalytics(c.env, nowMs),
      getBudgetAlertThreshold(c.env.DB_ADMIN),
    ]);

  const budgetAlert: BudgetAlertDto = { thresholdPct };
  const overview: SystemOverviewDto = {
    config: buildSystemConfig(c.env),
    tables,
    summaries,
    bindings,
    build: buildBuildInfo(c.env),
    analytics,
    budgetAlert,
  };
  return c.json(overview);
});

systemRoutes.put("/system/budget-alert", async (c) => {
  const { thresholdPct } = await parseBody(c, budgetAlertThresholdSchema);
  const before = await getBudgetAlertThreshold(c.env.DB_ADMIN);
  await setBudgetAlertThreshold(c.env.DB_ADMIN, thresholdPct);

  await recordAudit(c.env.DB_ADMIN, {
    ...auditActor(c),
    action: "system.budget_alert",
    target: "free_tier_budget",
    before: { thresholdPct: before },
    after: { thresholdPct },
  });

  const body: BudgetAlertDto = { thresholdPct };
  return c.json(body);
});

/**
 * Sends the sample alert to the signed-in admin. Values are examples so the
 * email can be reviewed without waiting for a real threshold crossing; the
 * hourly Worker sends the live alerts.
 */
systemRoutes.post("/system/budget-alert/test", async (c) => {
  if (!c.env.EMAIL_API_TOKEN) {
    return problemResponse(
      c,
      503,
      "Service Unavailable",
      "email delivery is not configured",
    );
  }
  const session = c.get("session");
  if (!session) {
    return problemResponse(c, 401, "Unauthorized");
  }

  const thresholdPct = await getBudgetAlertThreshold(c.env.DB_ADMIN);
  const email = buildBudgetAlertEmail(
    sampleBudgetAlertItems(thresholdPct),
    thresholdPct,
    { sample: true },
  );

  try {
    await sendTransactionalEmail(c.env, {
      to: session.email,
      subject: email.subject,
      text: email.text,
      html: email.html,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "budget_alert_test_failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return problemResponse(
      c,
      502,
      "Bad Gateway",
      "the sample email could not be sent",
    );
  }

  const body: BudgetAlertTestDto = { sentTo: session.email, thresholdPct };
  return c.json(body);
});

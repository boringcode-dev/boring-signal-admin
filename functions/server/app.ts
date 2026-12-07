import { Hono } from "hono";

import { problem } from "@shared/contracts";

import type { AppEnv } from "./env";
import { requireAdmin } from "./middleware";
import { adminsRoutes } from "./routes/admins";
import { auditRoutes } from "./routes/audit";
import { authRoutes } from "./routes/auth";
import { categoriesRoutes } from "./routes/categories";
import { exportRoutes } from "./routes/export";
import { feedsRoutes } from "./routes/feeds";
import { readsRoutes } from "./routes/reads";
import { refreshRunsRoutes } from "./routes/refresh-runs";
import { savedRetentionRoutes } from "./routes/saved-retention";
import { systemRoutes } from "./routes/system";
import { trendsRoutes } from "./routes/trends";

export const app = new Hono<AppEnv>().basePath("/api");

// Authentication endpoints first: they must not sit behind the session gate.
app.route("/", authRoutes);

// Everything else is admin-only.
app.use("*", requireAdmin);

app.get("/health", async (c) => {
  const check = async (db: D1Database) => {
    try {
      await db.prepare("SELECT 1").first();
      return "ok" as const;
    } catch {
      return "error" as const;
    }
  };
  const [admin, signal] = await Promise.all([
    check(c.env.DB_ADMIN),
    check(c.env.DB_SIGNAL),
  ]);
  const healthy = admin === "ok" && signal === "ok";
  return c.json(
    {
      ok: healthy,
      bindings: { dbAdmin: admin, dbSignal: signal },
    },
    healthy ? 200 : 503,
  );
});

app.get("/session", (c) => c.json({ user: c.get("session") }));

app.route("/", readsRoutes);
app.route("/", refreshRunsRoutes);
app.route("/", feedsRoutes);
app.route("/", categoriesRoutes);
app.route("/", exportRoutes);
app.route("/", auditRoutes);
app.route("/", savedRetentionRoutes);
app.route("/", adminsRoutes);
app.route("/", trendsRoutes);
app.route("/", systemRoutes);

app.notFound((c) => c.json(problem(404, "Not Found"), 404));

app.onError((error, c) => {
  if (error instanceof Error && "status" in error) {
    const status = Number((error as { status: unknown }).status);
    if (Number.isInteger(status) && status >= 400 && status < 500) {
      return c.json(
        problem(status, "Bad Request", error.message),
        status as 400,
      );
    }
  }
  console.error(
    JSON.stringify({
      event: "unhandled_api_error",
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  return c.json(problem(500, "Internal Server Error"), 500);
});

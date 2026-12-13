import { afterEach, describe, expect, it, vi } from "vitest";

import {
  BUDGET_ALERT_THRESHOLD_KEY,
  DEFAULT_BUDGET_ALERT_THRESHOLD_PCT,
  budgetAlertItems,
  budgetAlertThresholdSchema,
  buildBudgetAlertEmail,
  parseBudgetAlertThreshold,
  sampleBudgetAlertItems,
} from "../shared/budget";
import { FREE_TIER_LIMITS, type AnalyticsUsageDto } from "../shared/system";
import { runBudgetAlerts } from "../workers/alerts/src/budget";
import type { Env } from "../workers/alerts/src/env";

const NOW = Date.parse("2026-12-13T12:00:00.000Z");
const ROWS_READ_LIMIT = FREE_TIER_LIMITS.d1RowsReadPerDay;

function usage(overrides: Partial<AnalyticsUsageDto> = {}): AnalyticsUsageDto {
  return {
    rowsRead: 0,
    rowsWritten: 0,
    storageBytes: 0,
    queueOperations: 0,
    workerRequests: 0,
    aiNeurons: 0,
    ...overrides,
  };
}

describe("parseBudgetAlertThreshold", () => {
  it("falls back to the default when unset or malformed", () => {
    for (const raw of [
      null,
      undefined,
      "",
      "   ",
      "abc",
      "7.5",
      "-5",
      "105",
      "37",
    ]) {
      expect(parseBudgetAlertThreshold(raw)).toBe(
        DEFAULT_BUDGET_ALERT_THRESHOLD_PCT,
      );
    }
  });

  it("accepts stored values on the five-point step", () => {
    expect(parseBudgetAlertThreshold("0")).toBe(0);
    expect(parseBudgetAlertThreshold(" 75 ")).toBe(75);
    expect(parseBudgetAlertThreshold("100")).toBe(100);
  });
});

describe("budgetAlertThresholdSchema", () => {
  it("accepts 0 through 100 in steps of five", () => {
    for (const thresholdPct of [0, 5, 75, 100]) {
      expect(
        budgetAlertThresholdSchema.safeParse({ thresholdPct }).success,
      ).toBe(true);
    }
  });

  it("rejects off-step, out-of-range, and non-numeric values", () => {
    for (const thresholdPct of [1, 37, -5, 105, 5.5, "75", null]) {
      expect(
        budgetAlertThresholdSchema.safeParse({ thresholdPct }).success,
      ).toBe(false);
    }
  });
});

describe("budgetAlertItems", () => {
  it("includes a resource exactly at the threshold", () => {
    const items = budgetAlertItems(
      usage({ rowsRead: ROWS_READ_LIMIT * 0.75 }),
      75,
    );

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      metric: "rowsRead",
      label: "D1 rows read",
      limit: ROWS_READ_LIMIT,
    });
    expect(items[0]?.percent).toBeCloseTo(75);
  });

  it("excludes a resource below the threshold", () => {
    expect(
      budgetAlertItems(usage({ rowsRead: ROWS_READ_LIMIT * 0.749 }), 75),
    ).toEqual([]);
  });

  it("treats a zero threshold as any usage, not zero usage", () => {
    expect(budgetAlertItems(usage(), 0)).toEqual([]);
    expect(budgetAlertItems(usage({ rowsRead: 1 }), 0)).toHaveLength(1);
  });

  it("skips metrics the analytics API could not measure", () => {
    const items = budgetAlertItems(
      usage({ rowsRead: null, workerRequests: 90_000 }),
      75,
    );
    expect(items.map((item) => item.metric)).toEqual(["workerRequests"]);
  });

  it("handles a missing usage snapshot", () => {
    expect(budgetAlertItems(null, 75)).toEqual([]);
  });

  it("checks storage against the byte limit", () => {
    const items = budgetAlertItems(
      usage({ storageBytes: FREE_TIER_LIMITS.d1StorageBytes * 0.8 }),
      75,
    );
    expect(items[0]).toMatchObject({
      metric: "storageBytes",
      limit: FREE_TIER_LIMITS.d1StorageBytes,
      format: "bytes",
    });
  });
});

describe("sampleBudgetAlertItems", () => {
  it("produces example values at or above the threshold", () => {
    for (const thresholdPct of [0, 5, 75, 90, 95, 100]) {
      const items = sampleBudgetAlertItems(thresholdPct);
      expect(items.length).toBeGreaterThan(0);
      for (const item of items) {
        expect(item.percent).toBeGreaterThanOrEqual(thresholdPct);
      }
    }
  });

  it("caps examples at the limit for a 100% threshold", () => {
    for (const item of sampleBudgetAlertItems(100)) {
      expect(item.percent).toBe(100);
    }
  });
});

describe("buildBudgetAlertEmail", () => {
  it("names the resource and its percentage", () => {
    const items = budgetAlertItems(
      usage({ rowsRead: ROWS_READ_LIMIT * 0.85 }),
      75,
    );
    const email = buildBudgetAlertEmail(items, 75);

    expect(email.subject).toBe(
      "signal. Admin - Free-tier budget at 85%: D1 rows read",
    );
    expect(email.text).toContain(
      "Usage crossed the 75% free-tier alert threshold.",
    );
    expect(email.text).toContain("D1 rows read: 4,250,000 of 5,000,000 (85%)");
    expect(email.html).toContain("Threshold reached");
    expect(email.html).toContain("#f97316");
    expect(email.html).toContain("https://admin.signal.boringcode.dev/system");
  });

  it("switches to the limit theme at 100%", () => {
    const items = budgetAlertItems(usage({ rowsRead: ROWS_READ_LIMIT }), 75);
    const email = buildBudgetAlertEmail(items, 75);

    expect(email.html).toContain("Free-tier limit exceeded");
    expect(email.html).toContain("#dc2626");
    expect(email.text).toContain("100%");
  });

  it("summarizes multiple crossed resources in one email", () => {
    const items = budgetAlertItems(
      usage({ rowsRead: ROWS_READ_LIMIT * 0.9, workerRequests: 95_000 }),
      75,
    );
    const email = buildBudgetAlertEmail(items, 75);

    expect(email.subject).toBe(
      "signal. Admin - Free-tier budget alert: 2 resources",
    );
    expect(email.text).toContain("D1 rows read");
    expect(email.text).toContain("Worker requests");
  });

  it("marks the test email as a sample with example values", () => {
    const email = buildBudgetAlertEmail(sampleBudgetAlertItems(75), 75, {
      sample: true,
    });

    expect(email.subject).toBe("signal. Admin - Sample free-tier budget alert");
    expect(email.text).toContain("This is a sample");
    expect(email.html).toContain("example values");
  });
});

interface FakeBudgetState {
  threshold: string | null;
  active: Set<string>;
  admins: string[];
  notified: { metric: string; notifiedAt: string }[];
  deleted: string[];
}

function fakeBudgetState(
  overrides: Partial<FakeBudgetState> = {},
): FakeBudgetState {
  return {
    threshold: null,
    active: new Set<string>(),
    admins: ["admin@example.com"],
    notified: [],
    deleted: [],
    ...overrides,
  };
}

/** D1 stand-in for every statement runBudgetAlerts prepares. */
function fakeBudgetDb(state: FakeBudgetState): D1Database {
  const db = {
    prepare(sql: string) {
      const normalized = sql.replace(/\s+/g, " ").trim();

      if (normalized.includes("FROM admin_settings")) {
        return {
          bind: (key: string) => {
            expect(key).toBe(BUDGET_ALERT_THRESHOLD_KEY);
            return {
              first: async () =>
                state.threshold === null ? null : { value: state.threshold },
            };
          },
        };
      }
      if (normalized === "SELECT metric FROM budget_alert_state") {
        return {
          all: async () => ({
            results: [...state.active].map((metric) => ({ metric })),
          }),
        };
      }
      if (normalized.startsWith("INSERT INTO budget_alert_state")) {
        return {
          bind: (metric: string, notifiedAt: string) => ({
            run: async () => {
              state.active.add(metric);
              state.notified.push({ metric, notifiedAt });
              return {};
            },
          }),
        };
      }
      if (normalized === "DELETE FROM budget_alert_state WHERE metric = ?") {
        return {
          bind: (metric: string) => ({
            run: async () => {
              state.active.delete(metric);
              state.deleted.push(metric);
              return {};
            },
          }),
        };
      }
      if (normalized.includes('FROM "user"')) {
        return {
          all: async () => ({
            results: state.admins.map((email) => ({ email })),
          }),
        };
      }
      throw new Error(`unexpected SQL: ${normalized}`);
    },
  };
  return db as unknown as D1Database;
}

function fakeEnv(db: D1Database, overrides: Partial<Env> = {}): Env {
  return {
    DB_SIGNAL: db,
    DB_ADMIN: db,
    CLOUDFLARE_ACCOUNT_ID: "account-id",
    EMAIL_API_TOKEN: "email-token",
    CF_ANALYTICS_API_TOKEN: "analytics-token",
    ...overrides,
  };
}

function account(fields: Record<string, unknown>) {
  return { data: { viewer: { accounts: [fields] } } };
}

function analyticsPayloads(rowsRead: number) {
  return {
    d1AnalyticsAdaptiveGroups: account({
      d1AnalyticsAdaptiveGroups: [{ sum: { rowsRead, rowsWritten: 1 } }],
    }),
    d1StorageAdaptiveGroups: account({
      d1StorageAdaptiveGroups: [{ max: { databaseSizeBytes: 1024 } }],
    }),
    queueMessageOperationsAdaptiveGroups: account({
      queueMessageOperationsAdaptiveGroups: [
        { sum: { billableOperations: 1 } },
      ],
    }),
    workersInvocationsAdaptive: account({
      workersInvocationsAdaptive: [{ sum: { requests: 1 } }],
    }),
    aiInferenceAdaptiveGroups: account({
      aiInferenceAdaptiveGroups: [{ sum: { totalNeurons: 1 } }],
    }),
  };
}

interface FetchCalls {
  graphql: number;
  emails: { to: string; subject: string; text: string; html: string }[];
}

function stubFetch(
  payloads: Record<string, unknown>,
  options: { emailStatus?: number } = {},
): FetchCalls {
  const calls: FetchCalls = { graphql: 0, emails: [] };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/graphql")) {
        calls.graphql += 1;
        const body = JSON.parse(String(init?.body)) as { query: string };
        const marker = Object.keys(payloads).find((key) =>
          body.query.includes(key),
        );
        return Response.json(
          marker
            ? payloads[marker]
            : { errors: [{ message: "unknown dataset" }] },
        );
      }
      if (url.includes("/email/sending/send")) {
        if (options.emailStatus) {
          return new Response("denied", { status: options.emailStatus });
        }
        const body = JSON.parse(String(init?.body)) as {
          to: string;
          subject: string;
          text: string;
          html: string;
        };
        calls.emails.push({
          to: body.to,
          subject: body.subject,
          text: body.text,
          html: body.html,
        });
        return Response.json({ success: true });
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
  return calls;
}

describe("runBudgetAlerts", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("emails admins once when a resource crosses the threshold", async () => {
    const state = fakeBudgetState();
    const calls = stubFetch(analyticsPayloads(ROWS_READ_LIMIT * 0.8));
    const db = fakeBudgetDb(state);

    await runBudgetAlerts(fakeEnv(db), NOW);

    expect(calls.graphql).toBe(5);
    expect(calls.emails).toHaveLength(1);
    expect(calls.emails[0]?.to).toBe("admin@example.com");
    expect(calls.emails[0]?.subject).toContain("D1 rows read");
    expect(state.notified).toEqual([
      { metric: "rowsRead", notifiedAt: new Date(NOW).toISOString() },
    ]);

    // A later observation above the threshold is silent while the state row
    // exists, so an incident sends one email, not one per hour.
    await runBudgetAlerts(fakeEnv(db), NOW + 60 * 60 * 1000);
    expect(calls.emails).toHaveLength(1);
  });

  it("re-arms the alert once usage falls back below the threshold", async () => {
    const state = fakeBudgetState({ active: new Set(["rowsRead"]) });
    stubFetch(analyticsPayloads(100));

    await runBudgetAlerts(fakeEnv(fakeBudgetDb(state)), NOW);

    expect(state.deleted).toEqual(["rowsRead"]);
    expect(state.active.has("rowsRead")).toBe(false);
  });

  it("leaves an active alert alone when that metric could not be measured", async () => {
    const state = fakeBudgetState({ active: new Set(["rowsRead"]) });
    stubFetch({
      ...analyticsPayloads(0),
      d1AnalyticsAdaptiveGroups: { errors: [{ message: "permission denied" }] },
    });

    await runBudgetAlerts(fakeEnv(fakeBudgetDb(state)), NOW);

    expect(state.deleted).toEqual([]);
    expect(state.active.has("rowsRead")).toBe(true);
  });

  it("does nothing without the analytics or email credentials", async () => {
    const state = fakeBudgetState();
    const calls = stubFetch(analyticsPayloads(ROWS_READ_LIMIT));

    await runBudgetAlerts(
      fakeEnv(fakeBudgetDb(state), { CF_ANALYTICS_API_TOKEN: undefined }),
      NOW,
    );

    expect(calls.graphql).toBe(0);
    expect(calls.emails).toHaveLength(0);
    expect(state.notified).toEqual([]);
  });

  it("does not mark the alert when delivery fails", async () => {
    const state = fakeBudgetState();
    stubFetch(analyticsPayloads(ROWS_READ_LIMIT * 0.8), { emailStatus: 403 });
    vi.spyOn(console, "error").mockImplementation(() => {});

    await runBudgetAlerts(fakeEnv(fakeBudgetDb(state)), NOW);

    expect(state.notified).toEqual([]);
    expect(state.active.has("rowsRead")).toBe(false);
  });
});

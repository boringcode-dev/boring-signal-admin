// Optional Cloudflare GraphQL analytics for the free-tier budget card.
//
// The token is read-scoped ("Account Analytics: Read") and entirely optional:
// with no token the page reports `not_configured` and makes no network call.
// Each dataset is queried independently so one unavailable dataset (a missing
// permission, an account without queues, a schema change) cannot blank the
// values the other datasets can still measure. Any API, schema, or transport
// failure degrades to a per-metric reason without failing /system.

import type {
  AnalyticsDto,
  AnalyticsMetric,
  AnalyticsUsageDto,
} from "@shared/system";

import { analyticsWindow } from "./system";

const GRAPHQL_URL = "https://api.cloudflare.com/client/v4/graphql";
const TIMEOUT_MS = 3_000;

const VARIABLES = "$accountTag: String!, $since: String!, $until: String!";
const WINDOW_FILTER = "filter: { datetime_geq: $since, datetime_leq: $until }";
const ACCOUNT_PATH = `
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      %DATASET%
    }
  }
`;

function datasetQuery(name: string, dataset: string): string {
  return `
    query ${name}(${VARIABLES}) {
      ${ACCOUNT_PATH.replace("%DATASET%", dataset)}
    }
  `;
}

const ROWS_QUERY = datasetQuery(
  "SystemRows",
  `d1AnalyticsAdaptiveGroups(limit: 10000, ${WINDOW_FILTER}) {
    sum { rowsRead rowsWritten }
  }`,
);

const STORAGE_QUERY = datasetQuery(
  "SystemStorage",
  `d1StorageAdaptiveGroups(limit: 100, ${WINDOW_FILTER}) {
    max { databaseSizeBytes }
    dimensions { databaseId }
  }`,
);

const QUEUE_QUERY = datasetQuery(
  "SystemQueue",
  `queueMessageOperationsAdaptiveGroups(limit: 1, ${WINDOW_FILTER}) {
    sum { billableOperations }
  }`,
);

const WORKER_QUERY = datasetQuery(
  "SystemWorker",
  `workersInvocationsAdaptive(limit: 1, ${WINDOW_FILTER}) {
    sum { requests }
  }`,
);

const AI_QUERY = datasetQuery(
  "SystemAi",
  `aiInferenceAdaptiveGroups(limit: 10000, ${WINDOW_FILTER}) {
    sum { totalNeurons }
  }`,
);

export type AnalyticsFetcher = (
  input: string,
  init: RequestInit,
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface AnalyticsEnv {
  CLOUDFLARE_ACCOUNT_ID: string;
  CF_ANALYTICS_API_TOKEN?: string;
}

interface RawResult {
  payload: unknown;
  reason: string | null;
}

interface MetricOutcome {
  value: number | null;
  reason: string | null;
}

type UnknownRecord = Record<string, unknown>;

const METRICS: AnalyticsMetric[] = [
  "rowsRead",
  "rowsWritten",
  "storageBytes",
  "queueOperations",
  "workerRequests",
  "aiNeurons",
];

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function readNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function unavailableAll(reason: string) {
  const unavailable: Partial<Record<AnalyticsMetric, string>> = {};
  for (const metric of METRICS) unavailable[metric] = reason;
  return unavailable;
}

async function runQuery(
  request: AnalyticsFetcher,
  token: string,
  query: string,
  variables: Record<string, string>,
): Promise<RawResult> {
  try {
    const response = await request(GRAPHQL_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (!response.ok) {
      return {
        payload: null,
        reason: `analytics API returned HTTP ${response.status}`,
      };
    }
    const payload = await response.json();
    if (!isRecord(payload)) {
      return { payload: null, reason: "unexpected analytics response" };
    }
    const errors = readArray(payload.errors);
    if (errors.length > 0) {
      const first = errors[0];
      const message =
        isRecord(first) && typeof first.message === "string"
          ? first.message
          : "unknown GraphQL error";
      return { payload: null, reason: `analytics query failed: ${message}` };
    }
    return { payload, reason: null };
  } catch (error) {
    return {
      payload: null,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Sums one dataset's groups. `emptyMeansZero` distinguishes counters (no rows
 * in the window means zero operations) from gauges like storage, where an
 * empty result means the value was not reported.
 */
function sumGroups(
  raw: RawResult,
  dataset: string,
  pick: (group: UnknownRecord) => number | null,
  emptyMeansZero: boolean,
): MetricOutcome {
  if (raw.reason) return { value: null, reason: raw.reason };

  const payload = raw.payload;
  const data =
    isRecord(payload) && isRecord(payload.data) ? payload.data : null;
  const viewer = data && isRecord(data.viewer) ? data.viewer : null;
  const accounts = viewer ? readArray(viewer.accounts) : [];
  const account =
    accounts.length > 0 && isRecord(accounts[0]) ? accounts[0] : null;
  if (!account) {
    return { value: null, reason: "analytics response has no account data" };
  }

  let total = 0;
  let seen = false;
  for (const group of readArray(account[dataset])) {
    if (!isRecord(group)) continue;
    const value = pick(group);
    if (value === null) continue;
    total += value;
    seen = true;
  }
  if (seen || emptyMeansZero) return { value: total, reason: null };
  return { value: null, reason: `${dataset} returned no rows` };
}

function sumField(field: string) {
  return (group: UnknownRecord): number | null => {
    const sum = isRecord(group.sum) ? group.sum : null;
    return sum ? readNumber(sum[field]) : null;
  };
}

function maxField(outer: string, field: string) {
  return (group: UnknownRecord): number | null => {
    const inner = isRecord(group[outer]) ? group[outer] : null;
    return inner ? readNumber(inner[field]) : null;
  };
}

export async function loadAnalytics(
  env: AnalyticsEnv,
  nowMs: number,
  fetcher?: AnalyticsFetcher,
): Promise<AnalyticsDto> {
  const window = analyticsWindow(nowMs);
  const token = env.CF_ANALYTICS_API_TOKEN?.trim();

  if (!token) {
    const reason = "No read-scoped Cloudflare analytics token is configured.";
    return {
      status: "not_configured",
      reason,
      window,
      usage: null,
      unavailable: unavailableAll(reason),
    };
  }

  const request: AnalyticsFetcher = fetcher ?? fetch;
  const variables = {
    accountTag: env.CLOUDFLARE_ACCOUNT_ID,
    since: window.since,
    until: window.until,
  };

  const [rowsRaw, storageRaw, queueRaw, workerRaw, aiRaw] = await Promise.all([
    runQuery(request, token, ROWS_QUERY, variables),
    runQuery(request, token, STORAGE_QUERY, variables),
    runQuery(request, token, QUEUE_QUERY, variables),
    runQuery(request, token, WORKER_QUERY, variables),
    runQuery(request, token, AI_QUERY, variables),
  ]);

  const outcomes: Record<AnalyticsMetric, MetricOutcome> = {
    rowsRead: sumGroups(
      rowsRaw,
      "d1AnalyticsAdaptiveGroups",
      sumField("rowsRead"),
      true,
    ),
    rowsWritten: sumGroups(
      rowsRaw,
      "d1AnalyticsAdaptiveGroups",
      sumField("rowsWritten"),
      true,
    ),
    storageBytes: sumGroups(
      storageRaw,
      "d1StorageAdaptiveGroups",
      maxField("max", "databaseSizeBytes"),
      false,
    ),
    queueOperations: sumGroups(
      queueRaw,
      "queueMessageOperationsAdaptiveGroups",
      sumField("billableOperations"),
      true,
    ),
    workerRequests: sumGroups(
      workerRaw,
      "workersInvocationsAdaptive",
      sumField("requests"),
      true,
    ),
    aiNeurons: sumGroups(
      aiRaw,
      "aiInferenceAdaptiveGroups",
      sumField("totalNeurons"),
      true,
    ),
  };

  const unavailable: Partial<Record<AnalyticsMetric, string>> = {};
  const usage: AnalyticsUsageDto = {
    rowsRead: null,
    rowsWritten: null,
    storageBytes: null,
    queueOperations: null,
    workerRequests: null,
    aiNeurons: null,
  };
  let measured = 0;
  for (const metric of METRICS) {
    const outcome = outcomes[metric];
    if (outcome.value === null) {
      unavailable[metric] = outcome.reason ?? "not reported";
      continue;
    }
    usage[metric] = outcome.value;
    measured += 1;
  }

  if (measured === 0) {
    const firstReason = METRICS.map((metric) => unavailable[metric]).find(
      (reason): reason is string => typeof reason === "string",
    );
    return {
      status: "error",
      reason: firstReason ?? "Cloudflare analytics returned no usable data.",
      window,
      usage: null,
      unavailable,
    };
  }

  return {
    status: "ok",
    reason: null,
    window,
    usage,
    unavailable,
  };
}

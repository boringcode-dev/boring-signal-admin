// Optional Cloudflare GraphQL analytics for the free-tier budget card.
//
// The token is read-scoped ("Account Analytics: Read") and entirely optional:
// with no token the page reports `not_configured` and makes no network call.
// Any API, schema, or transport failure degrades to `error` without failing
// /system, so a missing or stale token can never break the page.

import type { AnalyticsDto, AnalyticsUsageDto } from "@shared/system";

import { analyticsWindow } from "./system";

const GRAPHQL_URL = "https://api.cloudflare.com/client/v4/graphql";
const TIMEOUT_MS = 3_000;

const SYSTEM_USAGE_QUERY = `
  query SystemUsage($accountTag: String!, $since: String!, $until: String!) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        d1AnalyticsAdaptiveGroups(
          limit: 10000
          filter: { datetime_geq: $since, datetime_leq: $until }
        ) {
          sum {
            rowsRead
            rowsWritten
          }
        }
        d1StorageAdaptiveGroups(
          limit: 100
          filter: { datetime_geq: $since, datetime_leq: $until }
        ) {
          max {
            databaseSizeBytes
          }
          dimensions {
            databaseId
          }
        }
        queueMessageOperationsAdaptiveGroups(
          limit: 1
          filter: { datetime_geq: $since, datetime_leq: $until }
        ) {
          sum {
            billableOperations
          }
        }
      }
    }
  }
`;

export type AnalyticsFetcher = (
  input: string,
  init: RequestInit,
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface AnalyticsEnv {
  CLOUDFLARE_ACCOUNT_ID: string;
  CF_ANALYTICS_API_TOKEN?: string;
}

interface FetchResult {
  status: "ok" | "error";
  reason: string | null;
  usage: AnalyticsUsageDto | null;
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function readNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function failure(reason: string): FetchResult {
  return { status: "error", reason, usage: null };
}

/** Turns a GraphQL payload into totals, rejecting malformed shapes. */
function parseUsage(payload: unknown): FetchResult {
  if (!isRecord(payload)) return failure("unexpected analytics response");

  const errors = readArray(payload.errors);
  if (errors.length > 0) {
    const first = errors[0];
    const message =
      isRecord(first) && typeof first.message === "string"
        ? first.message
        : "unknown GraphQL error";
    return failure(`analytics query failed: ${message}`);
  }

  const data = isRecord(payload.data) ? payload.data : null;
  const viewer = data && isRecord(data.viewer) ? data.viewer : null;
  const accounts = viewer ? readArray(viewer.accounts) : [];
  const account =
    accounts.length > 0 && isRecord(accounts[0]) ? accounts[0] : null;
  if (!account) return failure("analytics response has no account data");

  let rowsRead = 0;
  let rowsWritten = 0;
  for (const group of readArray(account.d1AnalyticsAdaptiveGroups)) {
    if (!isRecord(group) || !isRecord(group.sum)) continue;
    rowsRead += readNumber(group.sum.rowsRead) ?? 0;
    rowsWritten += readNumber(group.sum.rowsWritten) ?? 0;
  }

  let storageBytes = 0;
  let storageKnown = false;
  for (const group of readArray(account.d1StorageAdaptiveGroups)) {
    if (!isRecord(group) || !isRecord(group.max)) continue;
    const size = readNumber(group.max.databaseSizeBytes);
    if (size === null) continue;
    storageBytes += size;
    storageKnown = true;
  }

  let queueOperations = 0;
  let queueKnown = false;
  for (const group of readArray(account.queueMessageOperationsAdaptiveGroups)) {
    if (!isRecord(group) || !isRecord(group.sum)) continue;
    const operations = readNumber(group.sum.billableOperations);
    if (operations === null) continue;
    queueOperations += operations;
    queueKnown = true;
  }

  return {
    status: "ok",
    reason: null,
    usage: {
      rowsRead,
      rowsWritten,
      storageBytes: storageKnown ? storageBytes : null,
      queueOperations: queueKnown ? queueOperations : null,
    },
  };
}

export async function fetchAnalyticsUsage({
  accountId,
  token,
  nowMs,
  fetcher,
}: {
  accountId: string;
  token: string;
  nowMs: number;
  fetcher?: AnalyticsFetcher;
}): Promise<FetchResult> {
  const { since, until } = analyticsWindow(nowMs);
  const request: AnalyticsFetcher = fetcher ?? fetch;

  try {
    const response = await request(GRAPHQL_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        query: SYSTEM_USAGE_QUERY,
        variables: { accountTag: accountId, since, until },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (!response.ok) {
      return failure(`analytics API returned HTTP ${response.status}`);
    }
    return parseUsage(await response.json());
  } catch (error) {
    return failure(error instanceof Error ? error.message : String(error));
  }
}

export async function loadAnalytics(
  env: AnalyticsEnv,
  nowMs: number,
  fetcher?: AnalyticsFetcher,
): Promise<AnalyticsDto> {
  const window = analyticsWindow(nowMs);
  const token = env.CF_ANALYTICS_API_TOKEN?.trim();

  if (!token) {
    return {
      status: "not_configured",
      reason: "No read-scoped Cloudflare analytics token is configured.",
      window,
      usage: null,
    };
  }

  const result = await fetchAnalyticsUsage({
    accountId: env.CLOUDFLARE_ACCOUNT_ID,
    token,
    nowMs,
    ...(fetcher ? { fetcher } : {}),
  });

  return {
    status: result.status,
    reason: result.reason,
    window,
    usage: result.usage,
  };
}

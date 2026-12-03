import { describe, expect, it } from "vitest";

import {
  buildSourceHealthReport,
  classifySourceError,
  deriveSourceHealth,
  parseMaxStalenessOverrides,
  type SyncState,
} from "../functions/server/health";

const NOW = Date.parse("2026-12-02T12:00:00.000Z");
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

function at(msAgo: number): string {
  return new Date(NOW - msAgo).toISOString();
}

function state(overrides: Partial<SyncState> = {}): SyncState {
  return { source: "hackernews", itemCount: 20, ...overrides };
}

const hackerNews = { key: "hackernews", label: "Hacker News" };

describe("classifySourceError", () => {
  it("classifies the four error buckets", () => {
    expect(
      classifySourceError("unexpected status 429: Too Many Requests"),
    ).toBe("rate_limited");
    expect(
      classifySourceError(
        "unexpected status 503: upstream returned an HTML error page",
      ),
    ).toBe("http_error");
    expect(
      classifySourceError(
        "Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON",
      ),
    ).toBe("parse_error");
    expect(classifySourceError("fetch failed")).toBe("unreachable");
  });

  it("leaves unrecognised internal errors unclassified", () => {
    expect(
      classifySourceError(
        "D1_ERROR: no such column: last_error_kind: SQLITE_ERROR",
      ),
    ).toBeUndefined();
    expect(classifySourceError("")).toBeUndefined();
    expect(classifySourceError(undefined)).toBeUndefined();
  });
});

describe("parseMaxStalenessOverrides", () => {
  it("parses source=hours pairs and ignores malformed entries", () => {
    expect(
      parseMaxStalenessOverrides(
        "hackernews=3, github=2.5,broken,huggingface=0,nope=x,=4",
      ),
    ).toEqual({ hackernews: 3 * HOUR, github: 2.5 * HOUR });
  });

  it("returns an empty map for missing input", () => {
    expect(parseMaxStalenessOverrides(undefined)).toEqual({});
    expect(parseMaxStalenessOverrides("")).toEqual({});
  });
});

describe("deriveSourceHealth", () => {
  it("treats a recent success with no items as quiet but healthy", () => {
    const health = deriveSourceHealth(
      hackerNews,
      state({
        lastAttemptAt: at(5 * MINUTE),
        lastSuccessAt: at(5 * MINUTE),
        itemCount: 0,
      }),
      NOW,
    );
    expect(health.state).toBe("ok");
    expect(health.stale).toBe(false);
    expect(health.ageMs).toBe(5 * MINUTE);
  });

  it("marks a failed attempt after a fresh success as degraded, never ok", () => {
    const health = deriveSourceHealth(
      hackerNews,
      state({
        lastAttemptAt: at(10 * MINUTE),
        lastSuccessAt: at(40 * MINUTE),
        lastError:
          "unexpected status 503: upstream returned an HTML error page",
        lastErrorKind: "http_error",
        consecutiveFailures: 1,
      }),
      NOW,
    );
    expect(health.state).toBe("degraded");
    expect(health.stale).toBe(false);
    expect(health.latestAttemptFailed).toBe(true);
    expect(health.lastErrorKind).toBe("http_error");
  });

  it("classifies a stored message when the kind column is absent", () => {
    const health = deriveSourceHealth(
      hackerNews,
      state({
        lastAttemptAt: at(10 * MINUTE),
        lastError: "fetch failed",
        consecutiveFailures: 2,
      }),
      NOW,
    );
    expect(health.lastErrorKind).toBe("unreachable");
    expect(health.state).toBe("stalled");
  });

  it("marks a source stalled once the freshness SLO is breached", () => {
    const health = deriveSourceHealth(
      hackerNews,
      state({
        lastAttemptAt: at(10 * MINUTE),
        lastSuccessAt: at(3 * HOUR),
        lastError: "source returned zero items",
        lastErrorKind: "parse_error",
        consecutiveFailures: 3,
      }),
      NOW,
    );
    expect(health.state).toBe("stalled");
    expect(health.stale).toBe(true);
    expect(health.staleByMs).toBe(HOUR);
  });

  it("marks a source that never succeeded as stalled", () => {
    const health = deriveSourceHealth(hackerNews, state(), NOW);
    expect(health.state).toBe("stalled");
    expect(health.ageMs).toBeNull();
    expect(health.stale).toBe(true);
  });

  it("ignores a stored error that predates the last success", () => {
    const health = deriveSourceHealth(
      hackerNews,
      state({
        lastAttemptAt: at(20 * MINUTE),
        lastSuccessAt: at(10 * MINUTE),
        lastError: "fetch failed",
      }),
      NOW,
    );
    expect(health.state).toBe("ok");
    expect(health.latestAttemptFailed).toBe(false);
  });

  it("keeps Hugging Face inside its daily SLO while Hacker News is stale", () => {
    const states: Record<string, SyncState> = {
      hackernews: state({
        source: "hackernews",
        lastSuccessAt: at(20 * HOUR),
      }),
      huggingface: state({
        source: "huggingface",
        lastSuccessAt: at(20 * HOUR),
      }),
    };
    const report = buildSourceHealthReport(
      [hackerNews, { key: "huggingface", label: "Hugging Face" }],
      states,
      NOW,
    );
    expect(report.map((entry) => entry.state)).toEqual(["stalled", "ok"]);
  });

  it("honours per-source SLO overrides", () => {
    const health = deriveSourceHealth(
      hackerNews,
      state({ lastSuccessAt: at(3 * HOUR) }),
      NOW,
      { maxStalenessMs: { hackernews: 6 * HOUR } },
    );
    expect(health.state).toBe("ok");
    expect(health.maxStalenessMs).toBe(6 * HOUR);
  });
});

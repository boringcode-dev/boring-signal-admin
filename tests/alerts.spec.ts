import { describe, expect, it } from "vitest";

import {
  buildAlertEmail,
  decideAlert,
  type AlertDecision,
} from "../workers/alerts/src/alerts";
import {
  classifySourceError,
  defaultMaxStalenessMs,
  deriveSourceHealth,
  type SyncState,
} from "../workers/alerts/src/health";

const NOW = Date.parse("2026-12-04T12:00:00.000Z");
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

function at(msAgo: number): string {
  return new Date(NOW - msAgo).toISOString();
}

function state(overrides: Partial<SyncState> = {}): SyncState {
  return { source: "hackernews", itemCount: 20, ...overrides };
}

function derive(source: string, st: SyncState, label = source) {
  return deriveSourceHealth({ key: source, label }, st, NOW);
}

function expectNotify(
  decision: AlertDecision,
  kind: "degraded" | "stalled" | "recovered",
): void {
  expect(decision.notify).toBe(true);
  expect(decision.kind).toBe(kind);
}

describe("decideAlert", () => {
  it("notifies on the first unhealthy observation", () => {
    expectNotify(decideAlert(null, "degraded"), "degraded");
    expectNotify(decideAlert(null, "stalled"), "stalled");
  });

  it("stays silent on the first healthy observation", () => {
    expect(decideAlert(null, "ok").notify).toBe(false);
  });

  it("notifies when a healthy source degrades or stalls", () => {
    expectNotify(decideAlert("ok", "degraded"), "degraded");
    expectNotify(decideAlert("ok", "stalled"), "stalled");
  });

  it("never repeats an alert while the incident persists", () => {
    expect(decideAlert("degraded", "degraded").notify).toBe(false);
    expect(decideAlert("stalled", "stalled").notify).toBe(false);
    expect(decideAlert("ok", "ok").notify).toBe(false);
  });

  it("escalates when an incident deepens from degraded to stalled", () => {
    expectNotify(decideAlert("degraded", "stalled"), "stalled");
  });

  it("stays silent when severity improves but has not recovered", () => {
    expect(decideAlert("stalled", "degraded").notify).toBe(false);
  });

  it("notifies once when an unhealthy source recovers", () => {
    expectNotify(decideAlert("degraded", "ok"), "recovered");
    expectNotify(decideAlert("stalled", "ok"), "recovered");
    // The stored state is the healthy one afterwards, so a second hour is
    // silent and a later incident alerts again.
    expect(decideAlert("ok", "ok").notify).toBe(false);
  });
});

describe("buildAlertEmail", () => {
  it("includes source, error kind, and last success for an incident", () => {
    const health = derive(
      "hackernews",
      state({
        lastAttemptAt: at(10 * MINUTE),
        lastSuccessAt: at(3 * HOUR),
        lastError: "unexpected status 503: upstream returned an error",
        lastErrorKind: "http_error",
        consecutiveFailures: 3,
      }),
    );

    const email = buildAlertEmail(health, "stalled", NOW);
    expect(email.subject).toBe("signal. Admin - Source stalled: hackernews");
    expect(email.text).toContain("Source: hackernews");
    expect(email.text).toContain("State: stalled");
    expect(email.text).toContain("Error kind: http_error");
    expect(email.text).toContain(`Last success: ${at(3 * HOUR)}`);
    expect(email.text).toContain("Consecutive failures: 3");
    expect(email.text).toContain("Staleness SLO: 2h");

    expect(email.html).toContain("<!doctype html>");
    expect(email.html).toContain("Source stalled");
    expect(email.html).toContain("hackernews");
    expect(email.html).toContain("http_error");
    expect(email.html).toContain("Last success");
    expect(email.html).toContain("Consecutive failures");
    expect(email.html).toContain("Staleness SLO");
    expect(email.html).toContain("#dc2626");
    expect(email.html).toContain("https://admin.signal.boringcode.dev/sources");
  });

  it("escapes upstream error text in the HTML body", () => {
    const health = derive(
      "hackernews",
      state({
        lastAttemptAt: at(10 * MINUTE),
        lastSuccessAt: at(30 * MINUTE),
        lastError: `<script>alert("boom")</script> & "quoted"`,
      }),
    );

    const email = buildAlertEmail(health, "degraded", NOW);
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain(
      "&lt;script&gt;alert(&quot;boom&quot;)&lt;/script&gt; &amp; &quot;quoted&quot;",
    );
  });

  it("classifies the error when the stored kind is absent", () => {
    const health = derive(
      "github",
      state({
        source: "github",
        lastAttemptAt: at(30 * MINUTE),
        lastError: "fetch failed",
      }),
    );

    const email = buildAlertEmail(health, "stalled", NOW);
    expect(email.text).toContain("Error kind: unreachable");
    expect(email.text).toContain("Last success: never");
  });

  it("sends a recovery email with the last success", () => {
    const health = derive(
      "hackernews",
      state({ lastAttemptAt: at(5 * MINUTE), lastSuccessAt: at(5 * MINUTE) }),
    );

    const email = buildAlertEmail(health, "recovered", NOW);
    expect(email.subject).toBe("signal. Admin - Source recovered: hackernews");
    expect(email.text).toContain("State: ok");
    expect(email.text).toContain(`Last success: ${at(5 * MINUTE)}`);

    expect(email.html).toContain("Source recovered");
    expect(email.html).toContain("Healthy");
    expect(email.html).toContain("#16a34a");
    expect(email.html).not.toContain("Last error");
  });

  it("shows a feed's title beside its id", () => {
    const health = derive(
      "feed:42",
      state({
        source: "feed:42",
        lastAttemptAt: at(10 * MINUTE),
        lastSuccessAt: at(40 * MINUTE),
        lastError: "fetch failed",
      }),
      "My Blog",
    );

    const email = buildAlertEmail(health, "degraded", NOW);
    expect(email.subject).toBe(
      "signal. Admin - Source degraded: My Blog (feed:42)",
    );
    expect(email.text).toContain("Source: My Blog (feed:42)");
    expect(email.html).toContain("My Blog");
    expect(email.html).toContain("feed:42");
  });

  it("escapes a feed title in the HTML body", () => {
    const health = derive(
      "feed:7",
      state({ source: "feed:7", lastSuccessAt: at(5 * MINUTE) }),
      `<img src=x onerror="alert(1)">`,
    );

    const email = buildAlertEmail(health, "recovered", NOW);
    expect(email.html).not.toContain("<img src=x");
    expect(email.html).toContain(
      "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;",
    );
  });
});

describe("deriveSourceHealth (worker copy)", () => {
  it("uses the same SLOs as the admin", () => {
    expect(defaultMaxStalenessMs("hackernews")).toBe(2 * HOUR);
    expect(defaultMaxStalenessMs("github")).toBe(2 * HOUR);
    expect(defaultMaxStalenessMs("huggingface")).toBe(26 * HOUR);
    expect(defaultMaxStalenessMs("feed:42")).toBe(2 * HOUR);
  });

  it("derives ok, degraded, and stalled like functions/server/health.ts", () => {
    const ok = derive(
      "hackernews",
      state({ lastAttemptAt: at(5 * MINUTE), lastSuccessAt: at(5 * MINUTE) }),
    );
    expect(ok.state).toBe("ok");

    const degraded = derive(
      "hackernews",
      state({
        lastAttemptAt: at(10 * MINUTE),
        lastSuccessAt: at(40 * MINUTE),
        lastError: "fetch failed",
      }),
    );
    expect(degraded.state).toBe("degraded");

    const stalled = derive(
      "hackernews",
      state({ lastAttemptAt: at(10 * MINUTE), lastSuccessAt: at(3 * HOUR) }),
    );
    expect(stalled.state).toBe("stalled");
    expect(stalled.staleByMs).toBe(HOUR);
  });

  it("keeps a never-succeeded source stalled", () => {
    const health = derive("hackernews", state());
    expect(health.state).toBe("stalled");
    expect(health.ageMs).toBeNull();
  });

  it("keeps Hugging Face inside its daily SLO", () => {
    const health = derive(
      "huggingface",
      state({ source: "huggingface", lastSuccessAt: at(20 * HOUR) }),
    );
    expect(health.state).toBe("ok");
  });

  it("classifies the four error buckets", () => {
    expect(classifySourceError("unexpected status 429")).toBe("rate_limited");
    expect(classifySourceError("upstream returned an HTTP error page")).toBe(
      "http_error",
    );
    expect(classifySourceError("is not valid JSON")).toBe("parse_error");
    expect(classifySourceError("fetch failed")).toBe("unreachable");
    expect(classifySourceError("D1_ERROR")).toBeUndefined();
  });
});

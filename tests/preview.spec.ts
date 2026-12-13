import { describe, expect, it } from "vitest";

import { getItemById } from "../functions/server/d1-read";
import {
  fetchSignalPreview,
  normalizePreviewPayload,
  normalizePreviewUrl,
} from "../functions/server/preview";

describe("normalizePreviewUrl", () => {
  it("normalizes http(s) URLs and trims whitespace", () => {
    expect(normalizePreviewUrl("  https://example.com/a?b=1  ")).toBe(
      "https://example.com/a?b=1",
    );
    expect(normalizePreviewUrl("http://example.com:80/a")).toBe(
      "http://example.com/a",
    );
  });

  it("rejects empty, malformed, and non-http URLs", () => {
    expect(normalizePreviewUrl("")).toBeNull();
    expect(normalizePreviewUrl("not a url")).toBeNull();
    expect(normalizePreviewUrl("ftp://example.com/file")).toBeNull();
  });

  it("rejects credentials and unusual ports", () => {
    expect(normalizePreviewUrl("https://user:pass@example.com/")).toBeNull();
    expect(normalizePreviewUrl("https://example.com:8443/")).toBeNull();
  });

  it("rejects localhost and private network hosts", () => {
    const blocked = [
      "http://localhost/",
      "http://app.localhost/",
      "http://foo.local/",
      "http://service.internal/",
      "http://127.0.0.1/",
      "http://10.1.2.3/",
      "http://172.16.0.1/",
      "http://192.168.0.1/",
      "http://169.254.1.1/",
      "http://[::1]/",
      "http://[fc00::1]/",
    ];
    for (const raw of blocked) {
      expect(normalizePreviewUrl(raw), raw).toBeNull();
    }
  });
});

const PREVIEW_PAYLOAD = {
  url: "https://example.com/a",
  title: "Title",
  site_name: "Example",
  byline: null,
  published_at: null,
  reading_minutes: 4,
  blocks: [{ type: "paragraph", text: "Body" }],
};

function fetchRecorder(response: Response | (() => Promise<Response>)): {
  calls: string[];
  fetchImpl: typeof fetch;
} {
  const calls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return typeof response === "function" ? response() : response;
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const ITEM = "https://example.com/a";

describe("fetchSignalPreview", () => {
  it("probes the cache with cached=1 and maps a hit", async () => {
    const { calls, fetchImpl } = fetchRecorder(
      new Response(JSON.stringify(PREVIEW_PAYLOAD), { status: 200 }),
    );

    const outcome = await fetchSignalPreview("https://signal.example", ITEM, {
      cachedOnly: true,
      fetchImpl,
    });

    expect(calls[0]).toContain("cached=1");
    expect(calls[0]).toContain(encodeURIComponent(ITEM));
    expect(outcome.status).toBe("ok");
    expect(outcome.payload?.blocks).toHaveLength(1);
  });

  it("reports not_cached for a 404 probe", async () => {
    const { fetchImpl } = fetchRecorder(
      new Response(
        JSON.stringify({ error: "no cached preview", reason: "not_cached" }),
        { status: 404 },
      ),
    );

    const outcome = await fetchSignalPreview("https://signal.example", ITEM, {
      cachedOnly: true,
      fetchImpl,
    });

    expect(outcome.status).toBe("not_cached");
  });

  it("requests generation without the probe flag", async () => {
    const { calls, fetchImpl } = fetchRecorder(
      new Response(JSON.stringify(PREVIEW_PAYLOAD), { status: 200 }),
    );

    const outcome = await fetchSignalPreview("https://signal.example", ITEM, {
      cachedOnly: false,
      fetchImpl,
    });

    expect(calls[0]).not.toContain("cached=1");
    expect(outcome.status).toBe("ok");
  });

  it("maps rate limits, unavailable articles, and transport failures", async () => {
    const limited = fetchRecorder(
      new Response(JSON.stringify({ reason: "rate_limited" }), { status: 429 }),
    );
    const limitedOutcome = await fetchSignalPreview(
      "https://signal.example",
      ITEM,
      { cachedOnly: false, fetchImpl: limited.fetchImpl },
    );
    expect(limitedOutcome.status).toBe("rate_limited");

    const unavailable = fetchRecorder(
      new Response(JSON.stringify({ reason: "no_content" }), { status: 422 }),
    );
    const unavailableOutcome = await fetchSignalPreview(
      "https://signal.example",
      ITEM,
      { cachedOnly: true, fetchImpl: unavailable.fetchImpl },
    );
    expect(unavailableOutcome.status).toBe("unavailable");
    expect(unavailableOutcome.reason).toBe("no_content");

    const broken = fetchRecorder(async () => {
      throw new Error("network down");
    });
    const brokenOutcome = await fetchSignalPreview(
      "https://signal.example",
      ITEM,
      { cachedOnly: true, fetchImpl: broken.fetchImpl },
    );
    expect(brokenOutcome.status).toBe("error");
  });

  it("rejects unreadable success bodies", async () => {
    const { fetchImpl } = fetchRecorder(
      new Response("not json", { status: 200 }),
    );

    const outcome = await fetchSignalPreview("https://signal.example", ITEM, {
      cachedOnly: true,
      fetchImpl,
    });

    expect(outcome.status).toBe("error");
  });
});

describe("normalizePreviewPayload", () => {
  it("maps signal's payload and every supported block type", () => {
    expect(
      normalizePreviewPayload({
        url: "https://example.com/a",
        title: "Title",
        site_name: "Example",
        byline: "Ada",
        published_at: "2026-12-01T00:00:00.000Z",
        reading_minutes: 4,
        blocks: [
          { type: "heading", text: "Intro" },
          {
            type: "paragraph",
            segments: [
              { text: "Hello ", strong: true },
              { text: "world", href: "https://example.com" },
            ],
          },
          { type: "code", text: "x = 1", language: "python" },
          {
            type: "image",
            src: "https://example.com/i.png",
            alt: "pic",
            caption: "cap",
          },
          {
            type: "table",
            header: true,
            rows: [
              ["a", "b"],
              ["c", "d"],
            ],
          },
        ],
      }),
    ).toEqual({
      url: "https://example.com/a",
      title: "Title",
      siteName: "Example",
      byline: "Ada",
      publishedAt: "2026-12-01T00:00:00.000Z",
      readingMinutes: 4,
      blocks: [
        { type: "heading", text: "Intro" },
        {
          type: "paragraph",
          segments: [
            { text: "Hello ", strong: true },
            { text: "world", href: "https://example.com" },
          ],
        },
        { type: "code", text: "x = 1", language: "python" },
        {
          type: "image",
          src: "https://example.com/i.png",
          alt: "pic",
          caption: "cap",
        },
        {
          type: "table",
          header: true,
          rows: [
            ["a", "b"],
            ["c", "d"],
          ],
        },
      ],
      reason: null,
    });
  });

  it("drops unknown and malformed blocks without throwing", () => {
    const normalized = normalizePreviewPayload({
      blocks: [
        { type: "video", src: "x" },
        null,
        "nope",
        { type: "paragraph" },
        { type: "paragraph", text: 42, segments: "no" },
        { type: "image", src: "" },
        { type: "table", rows: [["ok"], [1, "kept"]] },
        { type: "list", segments: [{ href: 1 }, { text: "kept", em: "yes" }] },
      ],
    });

    expect(normalized?.blocks).toEqual([
      { type: "table", header: false, rows: [["ok"], ["kept"]] },
      { type: "list", segments: [{ text: "kept" }] },
    ]);
  });

  it("returns null for non-object payloads and keeps unknown fields out", () => {
    expect(normalizePreviewPayload(null)).toBeNull();
    expect(normalizePreviewPayload("nope")).toBeNull();
    expect(normalizePreviewPayload({ blocks: [], extra: "ignored" })).toEqual({
      url: "",
      title: null,
      siteName: null,
      byline: null,
      publishedAt: null,
      readingMinutes: null,
      blocks: [],
      reason: null,
    });
  });

  it("caps the block count", () => {
    const blocks = Array.from({ length: 205 }, (_, index) => ({
      type: "paragraph",
      text: `p${index}`,
    }));
    const normalized = normalizePreviewPayload({ blocks });
    expect(normalized?.blocks).toHaveLength(200);
  });
});

describe("getItemById", () => {
  function firstDb(row: unknown) {
    const queries: string[] = [];
    const db = {
      prepare(sql: string) {
        queries.push(sql);
        return {
          bind: () => ({ first: async () => row }),
        };
      },
    } as unknown as D1Database;
    return { db, queries };
  }

  it("looks up the stored item by id", async () => {
    const { db, queries } = firstDb({
      id: 7,
      url: "https://example.com/a",
      title: "An item",
    });

    await expect(getItemById(db, 7)).resolves.toEqual({
      id: 7,
      url: "https://example.com/a",
      title: "An item",
    });
    expect(queries[0]).toContain("WHERE id = ?");
  });

  it("returns null for a missing item", async () => {
    const { db } = firstDb(null);
    await expect(getItemById(db, 999)).resolves.toBeNull();
  });
});

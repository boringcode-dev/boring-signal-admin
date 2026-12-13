import { describe, expect, it } from "vitest";

import { getItemById } from "../functions/server/d1-read";
import {
  normalizePreviewPayload,
  normalizePreviewUrl,
  signalPreviewCacheRequest,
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

describe("signalPreviewCacheRequest", () => {
  it("builds the same synthetic Cache API key signal writes", () => {
    const request = signalPreviewCacheRequest("https://example.com/article");

    expect(request.method).toBe("GET");
    expect(request.url).toBe(
      `https://signal-internal.invalid/preview-cache?k=${encodeURIComponent(
        "preview:v11:https://example.com/article",
      )}`,
    );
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

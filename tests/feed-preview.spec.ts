import { afterEach, describe, expect, it, vi } from "vitest";

import {
  FEED_PREVIEW_TIMEOUT_MS,
  MAX_FEED_PREVIEW_BYTES,
  parseFeedDocument,
  previewFeed,
  type FeedFetcher,
} from "../functions/server/feed-preview";
import { feedsRoutes } from "../functions/server/routes/feeds";

const RSS = `<?xml version="1.0"?>
<rss version="2.0">
  <channel>
    <title>Example Feed</title>
    <item><title>One</title></item>
    <item><title>Two</title></item>
  </channel>
</rss>`;

const ATOM = `<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title type="text">Atom Example</title>
  <entry><title>One</title></entry>
</feed>`;

const RDF = `<?xml version="1.0"?>
<rdf:RDF
  xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
  xmlns="http://purl.org/rss/1.0/">
  <channel><title>RDF Example</title></channel>
  <item><title>One</title></item>
  <item><title>Two</title></item>
</rdf:RDF>`;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("parseFeedDocument", () => {
  it("detects RSS 2.0 and counts channel items", () => {
    expect(parseFeedDocument(RSS)).toEqual({
      format: "rss",
      title: "Example Feed",
      itemCount: 2,
    });
  });

  it("detects Atom and counts entries", () => {
    expect(parseFeedDocument(ATOM)).toEqual({
      format: "atom",
      title: "Atom Example",
      itemCount: 1,
    });
  });

  it("detects RSS 1.0 / RDF with sibling channel and items", () => {
    expect(parseFeedDocument(RDF)).toEqual({
      format: "rss",
      title: "RDF Example",
      itemCount: 2,
    });
  });

  it("returns null for a non-feed document", () => {
    expect(parseFeedDocument("<html><body>nope</body></html>")).toBeNull();
  });
});

describe("previewFeed", () => {
  it("rejects a URL outside the SSRF policy without fetching", async () => {
    const fetchMock = vi.fn<FeedFetcher>();

    await expect(
      previewFeed("http://127.0.0.1/feed", fetchMock),
    ).resolves.toEqual({ kind: "invalid-url" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns the title, item count, and format of an RSS feed", async () => {
    const fetchMock = vi.fn<FeedFetcher>(async () => new Response(RSS));

    const outcome = await previewFeed(
      "https://example.com/feed.xml",
      fetchMock,
    );

    expect(outcome).toMatchObject({
      kind: "ok",
      preview: {
        url: "https://example.com/feed.xml",
        format: "rss",
        title: "Example Feed",
        itemCount: 2,
      },
    });
  });

  it("follows a public redirect and reports the final URL", async () => {
    const fetchMock = vi.fn<FeedFetcher>(async (url) =>
      url === "https://example.com/feed"
        ? new Response(null, {
            status: 301,
            headers: { location: "https://cdn.example.com/feed.xml" },
          })
        : new Response(ATOM),
    );

    const outcome = await previewFeed("https://example.com/feed", fetchMock);

    expect(outcome).toMatchObject({
      kind: "ok",
      preview: { url: "https://cdn.example.com/feed.xml", format: "atom" },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects a redirect to a private address", async () => {
    const fetchMock = vi.fn<FeedFetcher>(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "http://169.254.169.254/latest/meta-data" },
        }),
    );

    await expect(
      previewFeed("https://example.com/feed", fetchMock),
    ).resolves.toEqual({ kind: "invalid-url" });
  });

  it("refuses a response that declares itself too large", async () => {
    const fetchMock = vi.fn<FeedFetcher>(
      async () =>
        new Response("<rss/>", {
          headers: { "content-length": String(MAX_FEED_PREVIEW_BYTES + 1) },
        }),
    );

    await expect(
      previewFeed("https://example.com/feed", fetchMock),
    ).resolves.toEqual({ kind: "too-large" });
  });

  it("reports an upstream error status", async () => {
    const fetchMock = vi.fn<FeedFetcher>(
      async () => new Response("nope", { status: 503 }),
    );

    await expect(
      previewFeed("https://example.com/feed", fetchMock),
    ).resolves.toEqual({
      kind: "unreachable",
      detail: "upstream returned 503",
    });
  });

  it("reports a non-feed body", async () => {
    const fetchMock = vi.fn<FeedFetcher>(
      async () => new Response("<html><body>hi</body></html>"),
    );

    const outcome = await previewFeed("https://example.com/feed", fetchMock);
    expect(outcome.kind).toBe("not-feed");
  });

  it("aborts a hung request at the timeout", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn<FeedFetcher>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );

    const pending = previewFeed("https://example.com/feed", fetchMock);
    await vi.advanceTimersByTimeAsync(FEED_PREVIEW_TIMEOUT_MS);

    await expect(pending).resolves.toEqual({ kind: "timeout" });
  });
});

describe("POST /feeds/test", () => {
  it("returns the parsed preview without writing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(ATOM)),
    );

    const response = await feedsRoutes.request("/feeds/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "https://example.com/atom.xml" }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      url: "https://example.com/atom.xml",
      title: "Atom Example",
      itemCount: 1,
      format: "atom",
    });
  });

  it("rejects a non-public URL", async () => {
    const response = await feedsRoutes.request("/feeds/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: "http://127.0.0.1/feed" }),
    });

    expect(response.status).toBe(400);
  });
});

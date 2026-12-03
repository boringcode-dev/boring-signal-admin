import { describe, expect, it } from "vitest";

import {
  feedSiteUrlFromUrl,
  feedTitleFromUrl,
  MAX_FEED_TITLE_LENGTH,
  normalizeFeedTitle,
  normalizeFeedUrl,
} from "../functions/server/url";

describe("normalizeFeedUrl", () => {
  it("accepts public http(s) URLs and normalizes them", () => {
    expect(normalizeFeedUrl("https://example.com/feed.xml")).toBe(
      "https://example.com/feed.xml",
    );
    expect(normalizeFeedUrl("  http://example.com/rss  ")).toBe(
      "http://example.com/rss",
    );
    // WHATWG parsing adds the root path.
    expect(normalizeFeedUrl("https://example.com")).toBe(
      "https://example.com/",
    );
  });

  it("rejects non-http(s) schemes", () => {
    for (const value of [
      "ftp://example.com/feed",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "data:text/xml,<rss/>",
      "not a url",
      "",
    ]) {
      expect(normalizeFeedUrl(value), value).toBeNull();
    }
  });

  it("rejects embedded credentials", () => {
    expect(normalizeFeedUrl("https://user:pass@example.com/feed")).toBeNull();
    expect(normalizeFeedUrl("https://user@example.com/feed")).toBeNull();
  });

  it("rejects non-standard ports", () => {
    expect(normalizeFeedUrl("https://example.com:8080/feed")).toBeNull();
    expect(normalizeFeedUrl("http://example.com:3000/feed")).toBeNull();
  });

  it("rejects loopback, private, link-local, and unique-local hosts", () => {
    for (const value of [
      "http://localhost/feed",
      "http://app.localhost/feed",
      "http://foo.local/feed",
      "http://service.internal/feed",
      "http://127.0.0.1/feed",
      "http://127.1/feed",
      "http://0.0.0.0/feed",
      "http://10.1.2.3/feed",
      "http://172.16.0.1/feed",
      "http://192.168.1.1/feed",
      "http://169.254.169.254/latest/meta-data",
      "http://100.64.0.1/feed",
      "http://[::1]/feed",
      "http://[fe80::1]/feed",
      "http://[fc00::1]/feed",
    ]) {
      expect(normalizeFeedUrl(value), value).toBeNull();
    }
  });

  it("rejects values longer than the 2048-character cap", () => {
    expect(normalizeFeedUrl(`https://example.com/${"a".repeat(2048)}`)).toBe(
      null,
    );
  });
});

describe("feedTitleFromUrl", () => {
  it("uses the host without the www prefix", () => {
    expect(feedTitleFromUrl("https://www.example.com/feed.xml")).toBe(
      "example.com",
    );
    expect(feedTitleFromUrl("https://blog.example.org/rss")).toBe(
      "blog.example.org",
    );
  });

  it("falls back to the input when unparseable", () => {
    expect(feedTitleFromUrl("not a url")).toBe("not a url");
  });
});

describe("feedSiteUrlFromUrl", () => {
  it("returns the origin", () => {
    expect(feedSiteUrlFromUrl("https://example.com:8443/path/feed")).toBe(
      "https://example.com:8443",
    );
  });

  it("returns an empty string when unparseable", () => {
    expect(feedSiteUrlFromUrl("not a url")).toBe("");
  });
});

describe("normalizeFeedTitle", () => {
  it("trims and caps at 160 characters", () => {
    expect(normalizeFeedTitle("  Example  ")).toBe("Example");
    expect(normalizeFeedTitle("x".repeat(200))).toHaveLength(
      MAX_FEED_TITLE_LENGTH,
    );
  });

  it("returns an empty string for non-strings", () => {
    expect(normalizeFeedTitle(undefined)).toBe("");
    expect(normalizeFeedTitle(42)).toBe("");
    expect(normalizeFeedTitle(null)).toBe("");
  });
});

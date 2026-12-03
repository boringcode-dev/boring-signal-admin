import { describe, expect, it } from "vitest";

import { parseOpmlFeeds } from "../functions/server/opml";

describe("parseOpmlFeeds", () => {
  it("collects nested outlines regardless of folder depth", () => {
    const xml = `<?xml version="1.0"?>
      <opml version="2.0">
        <head><title>Subscriptions</title></head>
        <body>
          <outline text="Tech">
            <outline text="Alpha" xmlUrl="https://alpha.example/feed.xml" />
            <outline text="Nested">
              <outline text="Beta" xmlUrl="https://beta.example/rss" />
            </outline>
          </outline>
        </body>
      </opml>`;

    expect(parseOpmlFeeds(xml)).toEqual([
      { url: "https://alpha.example/feed.xml", title: "Alpha" },
      { url: "https://beta.example/rss", title: "Beta" },
    ]);
  });

  it("dedupes repeated URLs in document order", () => {
    const xml = `<opml><body>
      <outline xmlUrl="https://a.example/feed" />
      <outline xmlUrl="https://b.example/feed" />
      <outline xmlUrl="https://a.example/feed" />
    </body></opml>`;

    expect(parseOpmlFeeds(xml).map((feed) => feed.url)).toEqual([
      "https://a.example/feed",
      "https://b.example/feed",
    ]);
  });

  it("skips invalid and non-http(s) URLs instead of failing", () => {
    const xml = `<opml><body>
      <outline xmlUrl="ftp://files.example/feed" />
      <outline xmlUrl="not a url" />
      <outline xmlUrl="http://localhost/feed" />
      <outline xmlUrl="https://valid.example/feed" />
    </body></opml>`;

    expect(parseOpmlFeeds(xml)).toEqual([
      { url: "https://valid.example/feed", title: "valid.example" },
    ]);
  });

  it("throws when the document is not OPML", () => {
    expect(() => parseOpmlFeeds("<rss><channel /></rss>")).toThrow(
      /missing <opml><body>/,
    );
    expect(() => parseOpmlFeeds("<opml><head /></opml>")).toThrow(
      /missing <opml><body>/,
    );
  });

  it("throws on malformed XML", () => {
    expect(() => parseOpmlFeeds("<opml><body>")).toThrow(/invalid OPML/);
  });

  it("falls back to the host when no title or text attribute exists", () => {
    const xml = `<opml><body>
      <outline xmlUrl="https://www.example.com/feed.xml" />
    </body></opml>`;

    expect(parseOpmlFeeds(xml)).toEqual([
      { url: "https://www.example.com/feed.xml", title: "example.com" },
    ]);
  });

  it("prefers the title attribute over text", () => {
    const xml = `<opml><body>
      <outline text="Folder name" title="Real title" xmlUrl="https://a.example/feed" />
    </body></opml>`;

    expect(parseOpmlFeeds(xml)[0]?.title).toBe("Real title");
  });

  it("accepts both xmlUrl and xmlurl casing", () => {
    const xml = `<opml><body>
      <outline xmlUrl="https://upper.example/feed" />
      <outline xmlurl="https://lower.example/feed" />
    </body></opml>`;

    expect(parseOpmlFeeds(xml).map((feed) => feed.url)).toEqual([
      "https://upper.example/feed",
      "https://lower.example/feed",
    ]);
  });
});

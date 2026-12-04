import { describe, expect, it } from "vitest";

import {
  buildOpml,
  escapeCsvField,
  toCsv,
} from "../functions/server/export-format";
import { parseOpmlFeeds } from "../functions/server/opml";

describe("escapeCsvField", () => {
  it("leaves plain text untouched", () => {
    expect(escapeCsvField("hello")).toBe("hello");
    expect(escapeCsvField("")).toBe("");
  });

  it("renders null and undefined as empty cells", () => {
    expect(escapeCsvField(null)).toBe("");
    expect(escapeCsvField(undefined)).toBe("");
  });

  it("quotes fields containing commas, quotes, or line breaks", () => {
    expect(escapeCsvField("a,b")).toBe('"a,b"');
    expect(escapeCsvField('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvField("line one\nline two")).toBe('"line one\nline two"');
    expect(escapeCsvField("carriage\rreturn")).toBe('"carriage\rreturn"');
  });

  it("doubles every embedded quote", () => {
    const doubled = '""'.repeat(3);
    expect(escapeCsvField('"""')).toBe(`"${doubled}"`);
  });

  it("defuses spreadsheet formula injection in text cells", () => {
    expect(escapeCsvField("=1+1")).toBe("'=1+1");
    expect(escapeCsvField("+SUM(A1)")).toBe("'+SUM(A1)");
    expect(escapeCsvField("-2+3")).toBe("'-2+3");
    expect(escapeCsvField("@cmd")).toBe("'@cmd");
    expect(escapeCsvField("\tpayload")).toBe("'\tpayload");
    expect(escapeCsvField("\rpayload")).toBe('"\'\rpayload"');
  });

  it("guards and quotes a formula that also contains a comma", () => {
    expect(escapeCsvField("=HYPERLINK(a,b)")).toBe('"\'=HYPERLINK(a,b)"');
  });

  it("emits numbers as numeric cells, including negatives", () => {
    expect(escapeCsvField(42)).toBe("42");
    expect(escapeCsvField(-7)).toBe("-7");
    expect(escapeCsvField(Number.NaN)).toBe("");
  });
});

describe("toCsv", () => {
  it("writes a header and rows with CRLF line endings", () => {
    expect(
      toCsv(
        ["id", "title"],
        [
          [1, "Alpha"],
          [2, "Beta, Gamma"],
        ],
      ),
    ).toBe('id,title\r\n1,Alpha\r\n2,"Beta, Gamma"\r\n');
  });

  it("writes just the header line for an empty result", () => {
    expect(toCsv(["id"], [])).toBe("id\r\n");
  });
});

describe("buildOpml", () => {
  const now = new Date("2026-12-04T12:00:00.000Z");

  it("round-trips feeds through parseOpmlFeeds", () => {
    const feeds = [
      {
        title: "Alpha",
        url: "https://alpha.example/feed.xml",
        siteUrl: "https://alpha.example",
      },
      {
        title: "Beta",
        url: "https://beta.example/rss",
        siteUrl: "https://beta.example",
      },
    ];

    expect(parseOpmlFeeds(buildOpml(feeds, now))).toEqual([
      { url: "https://alpha.example/feed.xml", title: "Alpha" },
      { url: "https://beta.example/rss", title: "Beta" },
    ]);
  });

  it("escapes XML-significant characters in titles and URLs", () => {
    const feeds = [
      {
        title: `Tom & "Jerry" <feed> 'quoted'`,
        url: "https://example.example/feed?a=1&b=2",
        siteUrl: "https://example.example",
      },
    ];

    expect(parseOpmlFeeds(buildOpml(feeds, now))).toEqual([
      {
        url: "https://example.example/feed?a=1&b=2",
        title: `Tom & "Jerry" <feed> 'quoted'`,
      },
    ]);
  });

  it("declares OPML 2.0 with the feed attributes", () => {
    const opml = buildOpml(
      [
        {
          title: "Alpha",
          url: "https://alpha.example/feed.xml",
          siteUrl: "https://alpha.example",
        },
      ],
      now,
    );

    expect(opml).toContain('<opml version="2.0">');
    expect(opml).toContain('xmlUrl="https://alpha.example/feed.xml"');
    expect(opml).toContain('htmlUrl="https://alpha.example"');
    expect(opml).toContain(
      "<dateCreated>Fri, 04 Dec 2026 12:00:00 GMT</dateCreated>",
    );
  });

  it("falls back to the feed URL when a title is blank", () => {
    const opml = buildOpml(
      [
        {
          title: "   ",
          url: "https://alpha.example/feed.xml",
          siteUrl: "",
        },
      ],
      now,
    );

    expect(parseOpmlFeeds(opml)).toEqual([
      {
        url: "https://alpha.example/feed.xml",
        title: "https://alpha.example/feed.xml",
      },
    ]);
  });

  it("still writes an OPML document when there are no feeds", () => {
    const opml = buildOpml([], now);
    expect(opml).toContain('<opml version="2.0">');
    expect(opml).toContain("  <body>");
    expect(opml).toContain("  </body>");
  });
});

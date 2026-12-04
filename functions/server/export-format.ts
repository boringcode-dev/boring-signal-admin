// Pure serialization helpers for the admin export endpoints. Kept free of
// Hono/D1 so the CSV escaping and the OPML writer are unit tested directly.
//
// CSV output follows RFC 4180 (CRLF records, doubled quotes) and additionally
// defuses spreadsheet formula injection: a text cell that starts with a
// formula trigger gains a leading apostrophe, so Excel/Sheets render it as
// text instead of evaluating it. Numeric cells are emitted as-is — a negative
// number is data, not a formula.

/** A cell value the CSV writer accepts. */
export type CsvValue = string | number | null | undefined;

/** Characters that make a spreadsheet treat a cell as a formula. */
const FORMULA_TRIGGER = /^[=+\-@\t\r]/;

/**
 * Escapes one CSV field. Empty cells stay empty; text is guarded against
 * formula injection and quoted only when it contains a delimiter, quote, or
 * line break.
 */
export function escapeCsvField(value: CsvValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  const guarded = FORMULA_TRIGGER.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(guarded)
    ? `"${guarded.replace(/"/g, '""')}"`
    : guarded;
}

/**
 * Renders a header plus rows as an RFC 4180 CSV document. Every record,
 * including the last, ends with CRLF.
 */
export function toCsv(
  header: readonly string[],
  rows: ReadonlyArray<readonly CsvValue[]>,
): string {
  const lines = [header.map(escapeCsvField).join(",")];
  for (const row of rows) {
    lines.push(row.map(escapeCsvField).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

/**
 * Escapes text for XML character data and attribute values. XML 1.0 forbids
 * most C0 control characters, so those are dropped before escaping.
 */
export function escapeXml(value: string): string {
  return stripInvalidXmlChars(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Drops the C0 code points XML 1.0 forbids, keeping tab/LF/CR. */
function stripInvalidXmlChars(value: string): string {
  let out = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    const allowedControl = code === 0x09 || code === 0x0a || code === 0x0d;
    if (code < 0x20 && !allowedControl) continue;
    out += char;
  }
  return out;
}

export interface OpmlExportFeed {
  title: string;
  url: string;
  siteUrl: string;
}

/**
 * Serializes feeds as an OPML 2.0 subscription list. The shape round-trips
 * through parseOpmlFeeds: one flat <outline> per feed carrying title, xmlUrl,
 * and (when known) htmlUrl.
 */
export function buildOpml(
  feeds: readonly OpmlExportFeed[],
  now: Date = new Date(),
): string {
  const outlines = feeds.map((feed) => {
    const title = feed.title.trim() || feed.url;
    const attributes = [
      `type="rss"`,
      `text="${escapeXml(title)}"`,
      `title="${escapeXml(title)}"`,
      `xmlUrl="${escapeXml(feed.url)}"`,
    ];
    if (feed.siteUrl !== "") {
      attributes.push(`htmlUrl="${escapeXml(feed.siteUrl)}"`);
    }
    return `    <outline ${attributes.join(" ")} />`;
  });

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<opml version="2.0">`,
    `  <head>`,
    `    <title>Boring Signal feeds</title>`,
    `    <dateCreated>${now.toUTCString()}</dateCreated>`,
    `  </head>`,
    `  <body>`,
    ...outlines,
    `  </body>`,
    `</opml>`,
    ``,
  ].join("\n");
}

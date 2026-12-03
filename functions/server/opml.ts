// OPML import, ported from boring-signal's core/feeds.ts. Every nested
// <outline xmlUrl="..."> counts regardless of folder depth; invalid or
// non-http(s) URLs are skipped rather than failing the import; a document
// that is not OPML at all throws.

import { XMLParser } from "fast-xml-parser";

import { feedTitleFromUrl, normalizeFeedTitle, normalizeFeedUrl } from "./url";

export interface OpmlFeed {
  url: string;
  title: string;
}

const opmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  trimValues: true,
  parseTagValue: false,
  parseAttributeValue: false,
  removeNSPrefix: true,
});

/**
 * Extracts the RSS/Atom feed URLs from an OPML document — every nested
 * <outline xmlUrl="..."> regardless of folder depth, deduplicated in
 * document order.
 */
export function parseOpmlFeeds(xml: string): OpmlFeed[] {
  let document: Record<string, unknown>;
  try {
    document = asRecord(opmlParser.parse(xml)) ?? {};
  } catch (error) {
    throw new Error(`invalid OPML: ${errorMessage(error)}`, { cause: error });
  }
  const body = asRecord(asRecord(document.opml)?.body);
  if (!body) throw new Error("invalid OPML: missing <opml><body>");

  const feeds: OpmlFeed[] = [];
  const seen = new Set<string>();
  const walk = (raw: unknown): void => {
    for (const node of asArray(raw)) {
      const outline = asRecord(node);
      if (!outline) continue;
      const xmlUrl = attributeString(outline, "xmlUrl");
      const url = xmlUrl === "" ? null : normalizeFeedUrl(xmlUrl);
      if (url !== null && !seen.has(url)) {
        seen.add(url);
        const title =
          normalizeFeedTitle(
            attributeString(outline, "title") ||
              attributeString(outline, "text"),
          ) || feedTitleFromUrl(url);
        feeds.push({ url, title });
      }
      if (outline.outline !== undefined) walk(outline.outline);
    }
  };
  walk(body.outline);
  return feeds;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function attributeString(
  record: Record<string, unknown>,
  name: string,
): string {
  // OPML writers disagree on xmlUrl vs xmlurl casing; accept both.
  const value = record[`@_${name}`] ?? record[`@_${name.toLowerCase()}`];
  return typeof value === "string" ? value.trim() : "";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

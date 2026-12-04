// Test-before-add: fetch a candidate feed URL server-side under the same
// SSRF policy as the add path, then parse just enough of the document to
// report a title, an item count, and RSS-vs-Atom. This module never writes.

import { XMLParser } from "fast-xml-parser";

import type { FeedPreviewResponse } from "@shared/feeds";

import { feedTitleFromUrl, normalizeFeedTitle, normalizeFeedUrl } from "./url";

/** Wall-clock cap for a single probe, per redirect hop. */
export const FEED_PREVIEW_TIMEOUT_MS = 8000;
/** Refuse documents larger than this; feeds are text and should be small. */
export const MAX_FEED_PREVIEW_BYTES = 2 * 1024 * 1024;
/** A feed that redirects more than this many times is not worth following. */
const MAX_REDIRECTS = 5;

/** The subset of `fetch` the preview needs, so tests can inject a fake. */
export type FeedFetcher = (url: string, init: RequestInit) => Promise<Response>;

export type FeedPreviewOutcome =
  | { kind: "ok"; preview: FeedPreviewResponse }
  | { kind: "invalid-url" }
  | { kind: "unreachable"; detail: string }
  | { kind: "timeout" }
  | { kind: "too-large" }
  | { kind: "not-feed"; detail: string };

const ACCEPT_HEADER =
  "application/rss+xml, application/atom+xml, application/xml, " +
  "text/xml;q=0.9, */*;q=0.1";

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  trimValues: true,
  parseTagValue: false,
  parseAttributeValue: false,
  removeNSPrefix: true,
});

/**
 * Fetches and inspects a candidate feed. Redirects are followed manually so
 * every hop is re-validated by the SSRF policy — a public URL that 302s to a
 * private address is rejected just like a direct private URL. The response is
 * streamed with a byte cap and bounded by an AbortController timeout.
 */
export async function previewFeed(
  rawUrl: string,
  fetchImpl: FeedFetcher = defaultFetch,
): Promise<FeedPreviewOutcome> {
  let current = normalizeFeedUrl(rawUrl);
  if (!current) return { kind: "invalid-url" };

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FEED_PREVIEW_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetchImpl(current, {
        redirect: "manual",
        signal: controller.signal,
        headers: { accept: ACCEPT_HEADER },
      });
    } catch (error) {
      if (controller.signal.aborted) return { kind: "timeout" };
      return {
        kind: "unreachable",
        detail: error instanceof Error ? error.message : "fetch failed",
      };
    } finally {
      clearTimeout(timer);
    }

    if (isRedirect(response.status)) {
      const location = response.headers.get("location");
      await discardBody(response);
      if (!location) {
        return { kind: "not-feed", detail: "redirect without a location" };
      }
      let absolute: string;
      try {
        absolute = new URL(location, current).toString();
      } catch {
        return { kind: "invalid-url" };
      }
      const next = normalizeFeedUrl(absolute);
      if (!next) return { kind: "invalid-url" };
      current = next;
      continue;
    }

    if (!response.ok) {
      await discardBody(response);
      return {
        kind: "unreachable",
        detail: `upstream returned ${response.status}`,
      };
    }

    const body = await readBodyCapped(response, MAX_FEED_PREVIEW_BYTES);
    if (body.kind === "too-large") return { kind: "too-large" };
    if (body.kind === "error") {
      return { kind: "unreachable", detail: body.detail };
    }

    const parsed = parseFeedDocument(body.text);
    if (!parsed) {
      return {
        kind: "not-feed",
        detail: "document is not an RSS or Atom feed",
      };
    }
    return {
      kind: "ok",
      preview: {
        url: current,
        title: parsed.title || feedTitleFromUrl(current),
        itemCount: parsed.itemCount,
        format: parsed.format,
      },
    };
  }

  return {
    kind: "unreachable",
    detail: `more than ${MAX_REDIRECTS} redirects`,
  };
}

export interface ParsedFeed {
  title: string;
  itemCount: number;
  format: "rss" | "atom";
}

/**
 * Detects RSS (including RSS 1.0 / RDF) and Atom and extracts the display
 * title and item count. Returns null for anything else, including malformed
 * XML.
 */
export function parseFeedDocument(xml: string): ParsedFeed | null {
  let document: Record<string, unknown>;
  try {
    document = asRecord(xmlParser.parse(xml)) ?? {};
  } catch {
    return null;
  }

  const atom = asRecord(document.feed);
  if (atom) {
    return {
      format: "atom",
      title: normalizeFeedTitle(extractText(atom.title)),
      itemCount: asArray(atom.entry).length,
    };
  }

  const rssChannel = asRecord(asRecord(document.rss)?.channel);
  if (rssChannel) {
    return {
      format: "rss",
      title: normalizeFeedTitle(extractText(rssChannel.title)),
      itemCount: asArray(rssChannel.item).length,
    };
  }

  // RSS 1.0 / RDF keeps channel and item as siblings under <rdf:RDF>.
  const channel = asRecord(asRecord(document.RDF)?.channel);
  if (channel) {
    return {
      format: "rss",
      title: normalizeFeedTitle(extractText(channel.title)),
      itemCount: asArray(asRecord(document.RDF)?.item).length,
    };
  }

  return null;
}

function defaultFetch(url: string, init: RequestInit): Promise<Response> {
  return fetch(url, init);
}

function isRedirect(status: number): boolean {
  return status >= 300 && status < 400;
}

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // The body is already gone or was never streamed; nothing to release.
  }
}

type BodyResult =
  | { kind: "ok"; text: string }
  | { kind: "too-large" }
  | { kind: "error"; detail: string };

/** Reads a response body byte-by-byte, aborting once it exceeds `max`. */
async function readBodyCapped(
  response: Response,
  max: number,
): Promise<BodyResult> {
  const declared = response.headers.get("content-length");
  if (declared !== null && Number.parseInt(declared, 10) > max) {
    await discardBody(response);
    return { kind: "too-large" };
  }

  if (!response.body) {
    try {
      const text = await response.text();
      if (new TextEncoder().encode(text).byteLength > max) {
        return { kind: "too-large" };
      }
      return { kind: "ok", text };
    } catch (error) {
      return {
        kind: "error",
        detail: error instanceof Error ? error.message : "read failed",
      };
    }
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel();
        return { kind: "too-large" };
      }
      chunks.push(value);
    }
  } catch (error) {
    return {
      kind: "error",
      detail: error instanceof Error ? error.message : "read failed",
    };
  }

  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { kind: "ok", text: new TextDecoder().decode(buffer) };
}

function extractText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  const text = asRecord(value)?.["#text"];
  if (typeof text === "string") return text.trim();
  if (typeof text === "number") return String(text);
  return "";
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

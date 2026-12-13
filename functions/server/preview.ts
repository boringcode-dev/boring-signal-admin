// Admin-side access to boring-signal's article previews.
//
// Preview blocks live only in signal's Cache API - never D1 - under a
// synthetic key built by signal's platforms/cloudflare/src/edgeCache.ts. Both
// apps are served on the same zone, so this module can read that entry
// directly; a miss falls back to an explicit, user-triggered proxy fetch in
// the route. The mirror below is kept in sync with signal manually; a version
// bump there means a cache miss here (the fetch path still works).

import type {
  ArticlePreviewDto,
  PreviewBlockDto,
  PreviewImageBlockDto,
  PreviewSegmentDto,
} from "@shared/reads";

/** Mirrors boring-signal's PREVIEW cache key version. */
const PREVIEW_CACHE_VERSION = "preview:v11:";

const MAX_BLOCKS = 200;
const MAX_SEGMENTS = 200;
const MAX_TABLE_ROWS = 200;
const MAX_TABLE_CELLS = 50;

/**
 * Mirrors boring-signal's normalizePreviewUrl: only absolute http(s) URLs
 * without credentials, non-standard ports, or private-network hosts are
 * previewable. The URL still comes from the stored item, so this is defense
 * in depth, not the only guard.
 */
export function normalizePreviewUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed.length > 2048) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  if (url.port !== "" && url.port !== "80" && url.port !== "443") return null;
  if (isPrivateHostname(url.hostname)) return null;

  return url.toString();
}

/** The synthetic Cache API key boring-signal writes previews under. */
export function signalPreviewCacheRequest(target: string): Request {
  const raw = `${PREVIEW_CACHE_VERSION}${target}`;
  return new Request(
    `https://signal-internal.invalid/preview-cache?k=${encodeURIComponent(raw)}`,
    { method: "GET" },
  );
}

function isPrivateHostname(rawHostname: string): boolean {
  const hostname = rawHostname
    .toLowerCase()
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .replace(/\.$/, "");

  if (
    hostname === "" ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    return true;
  }

  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (ipv4) {
    const octets = ipv4.slice(1).map((part) => Number.parseInt(part, 10));
    return octets.some((octet) => octet > 255) || isPrivateIpv4(octets);
  }

  if (hostname.includes(":")) return isPrivateIpv6(hostname);
  return false;
}

function isPrivateIpv4(octets: number[]): boolean {
  const [a = 0, b = 0] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0) return true;
  if (a === 192 && b === 88 && octets[2] === 99) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && octets[2] === 100) return true;
  if (a === 203 && b === 0 && octets[2] === 113) return true;
  return a >= 224;
}

function isPrivateIpv6(hostname: string): boolean {
  if (hostname === "::" || hostname === "::1") return true;
  if (hostname.startsWith("::ffff:")) {
    const embedded = hostname.slice("::ffff:".length);
    const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(embedded);
    if (!ipv4) return true;
    return isPrivateIpv4(
      ipv4.slice(1).map((part) => Number.parseInt(part, 10)),
    );
  }
  if (hostname.startsWith("fc") || hostname.startsWith("fd")) return true;
  const firstGroup = hostname.split(":", 1)[0] ?? "";
  if (
    firstGroup.startsWith("fe8") ||
    firstGroup.startsWith("fe9") ||
    firstGroup.startsWith("fea") ||
    firstGroup.startsWith("feb")
  ) {
    return true;
  }
  return firstGroup.startsWith("ff");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readSegment(raw: unknown): PreviewSegmentDto | null {
  if (!isRecord(raw) || typeof raw.text !== "string") return null;
  const segment: PreviewSegmentDto = { text: raw.text };
  if (typeof raw.href === "string" && raw.href !== "") segment.href = raw.href;
  if (raw.strong === true) segment.strong = true;
  if (raw.em === true) segment.em = true;
  if (raw.code === true) segment.code = true;
  return segment;
}

function readTextBlockType(
  type: unknown,
): type is "heading" | "paragraph" | "list" | "quote" {
  return (
    type === "heading" ||
    type === "paragraph" ||
    type === "list" ||
    type === "quote"
  );
}

function readBlock(raw: unknown): PreviewBlockDto | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.text === "string" && readTextBlockType(raw.type)) {
    return { type: raw.type, text: raw.text };
  }

  switch (raw.type) {
    case "heading":
    case "paragraph":
    case "list":
    case "quote": {
      if (!Array.isArray(raw.segments)) return null;
      const segments = raw.segments
        .map(readSegment)
        .filter((segment): segment is PreviewSegmentDto => segment !== null)
        .slice(0, MAX_SEGMENTS);
      return segments.length > 0 ? { type: raw.type, segments } : null;
    }
    case "code":
      if (typeof raw.text !== "string") return null;
      return typeof raw.language === "string" && raw.language !== ""
        ? { type: "code", text: raw.text, language: raw.language }
        : { type: "code", text: raw.text };
    case "image": {
      if (typeof raw.src !== "string" || raw.src === "") return null;
      const image: PreviewImageBlockDto = {
        type: "image",
        src: raw.src,
        alt: typeof raw.alt === "string" ? raw.alt : "",
      };
      if (typeof raw.caption === "string" && raw.caption !== "") {
        image.caption = raw.caption;
      }
      return image;
    }
    case "table": {
      if (!Array.isArray(raw.rows)) return null;
      const rows: string[][] = [];
      for (const row of raw.rows.slice(0, MAX_TABLE_ROWS)) {
        if (!Array.isArray(row)) continue;
        const cells = row
          .filter((cell): cell is string => typeof cell === "string")
          .slice(0, MAX_TABLE_CELLS);
        if (cells.length > 0) rows.push(cells);
      }
      return rows.length > 0
        ? { type: "table", header: raw.header === true, rows }
        : null;
    }
    default:
      return null;
  }
}

/**
 * Defensively narrows signal's preview JSON into the admin DTO. Unknown
 * block types and malformed entries are dropped; the result never throws and
 * is capped so a hostile payload cannot bloat the sheet.
 */
export function normalizePreviewPayload(
  raw: unknown,
): Omit<ArticlePreviewDto, "cached"> | null {
  if (!isRecord(raw)) return null;

  const blocks = Array.isArray(raw.blocks)
    ? raw.blocks
        .map(readBlock)
        .filter((block): block is PreviewBlockDto => block !== null)
        .slice(0, MAX_BLOCKS)
    : [];

  return {
    url: typeof raw.url === "string" ? raw.url : "",
    title: typeof raw.title === "string" ? raw.title : null,
    siteName: typeof raw.site_name === "string" ? raw.site_name : null,
    byline: typeof raw.byline === "string" ? raw.byline : null,
    publishedAt: typeof raw.published_at === "string" ? raw.published_at : null,
    readingMinutes:
      typeof raw.reading_minutes === "number" &&
      Number.isFinite(raw.reading_minutes)
        ? raw.reading_minutes
        : null,
    blocks,
    reason: typeof raw.reason === "string" ? raw.reason : null,
  };
}

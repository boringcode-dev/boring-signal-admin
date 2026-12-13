// Admin-side access to boring-signal's article previews.
//
// Preview blocks live only in signal's Cache API - never D1 - and Cache API
// storage is scoped per entrypoint: the admin's Pages Function cannot read the
// signal Worker's entries even on the same zone. The admin therefore asks
// signal for the cached payload through the `cached=1` probe, which never
// fetches, generates, or consumes the rate limiter. A probe miss falls back to
// an explicit, user-triggered generation request.

import type {
  ArticlePreviewDto,
  PreviewBlockDto,
  PreviewImageBlockDto,
  PreviewSegmentDto,
} from "@shared/reads";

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

export type SignalPreviewStatus =
  "ok" | "not_cached" | "unavailable" | "rate_limited" | "error";

export interface SignalPreviewOutcome {
  status: SignalPreviewStatus;
  payload: Omit<ArticlePreviewDto, "cached"> | null;
  reason: string | null;
}

export interface FetchSignalPreviewOptions {
  /** `cachedOnly` sends the `cached=1` probe; signal then never generates. */
  cachedOnly: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function failureReason(status: number, body: unknown): string {
  if (
    body !== null &&
    typeof body === "object" &&
    "reason" in body &&
    typeof body.reason === "string"
  ) {
    return body.reason;
  }
  return `signal returned HTTP ${status}`;
}

/**
 * Calls boring-signal's `/api/preview` for one stored item URL. With
 * `cachedOnly` the request is a pure cache probe; otherwise signal runs its
 * extraction pipeline and populates its own edge cache.
 */
export async function fetchSignalPreview(
  origin: string,
  itemUrl: string,
  options: FetchSignalPreviewOptions,
): Promise<SignalPreviewOutcome> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const target = new URL("/api/preview", origin);
  target.searchParams.set("url", itemUrl);
  if (options.cachedOnly) target.searchParams.set("cached", "1");

  let response: Response;
  try {
    response = await fetchImpl(target.toString(), {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(options.timeoutMs ?? 25_000),
    });
  } catch {
    return {
      status: "error",
      payload: null,
      reason: "preview service is unreachable",
    };
  }

  if (response.ok) {
    const payload = normalizePreviewPayload(
      await response.json().catch(() => null),
    );
    return payload
      ? { status: "ok", payload, reason: null }
      : {
          status: "error",
          payload: null,
          reason: "preview response was not readable",
        };
  }

  const body: unknown = await response.json().catch(() => null);
  const reason = failureReason(response.status, body);
  if (options.cachedOnly && response.status === 404) {
    return { status: "not_cached", payload: null, reason };
  }
  if (response.status === 404 || response.status === 422) {
    return { status: "unavailable", payload: null, reason };
  }
  if (response.status === 429) {
    return { status: "rate_limited", payload: null, reason };
  }
  return { status: "error", payload: null, reason };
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

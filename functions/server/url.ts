// Feed URL policy, ported from boring-signal's core/preview.ts SSRF checks.
// Feed URLs are fetched server-side, so they get the same treatment as the
// preview path: http(s) only, no credentials, standard ports, and no
// loopback/private/link-local/unique-local hosts. Dependency-free so the
// policy is unit tested without a network.

export const MAX_FEED_TITLE_LENGTH = 160;

/**
 * Returns a normalized absolute URL, or null when the URL is not a public
 * http(s) resource this Worker is willing to fetch. WHATWG URL parsing
 * already collapses shorthand IPv4 forms (127.1, 2130706433) into dotted
 * quads before the private-range check sees them.
 */
export function normalizeFeedUrl(raw: string): string | null {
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

/** Default display name for a feed: its host without the www prefix. */
export function feedTitleFromUrl(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return host === "" ? url : host;
  } catch {
    return url;
  }
}

/** Default homepage for a feed: the origin of its URL. */
export function feedSiteUrlFromUrl(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

export function normalizeFeedTitle(raw: unknown): string {
  return typeof raw === "string"
    ? raw.trim().slice(0, MAX_FEED_TITLE_LENGTH)
    : "";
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
  if (firstGroup.startsWith("fe8") || firstGroup.startsWith("fe9")) return true;
  if (firstGroup.startsWith("fea") || firstGroup.startsWith("feb")) return true;
  return firstGroup.startsWith("ff");
}

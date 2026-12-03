import { describe, expect, it } from "vitest";

import {
  ftsPhrase,
  maskKey,
  parseDigestBody,
} from "../functions/server/d1-read";

describe("ftsPhrase", () => {
  it("wraps user input as one quoted phrase", () => {
    expect(ftsPhrase("hello world")).toBe('"hello world"');
  });

  it("doubles embedded quotes so FTS syntax cannot escape the phrase", () => {
    expect(ftsPhrase('say "hi"')).toBe('"say ""hi"""');
    expect(ftsPhrase('"')).toBe('""""');
  });

  it("keeps an empty query as a harmless empty phrase", () => {
    expect(ftsPhrase("")).toBe('""');
  });
});

describe("parseDigestBody", () => {
  it("parses a valid digest body", () => {
    const body = { headline: "Today", bullets: [{ text: "One" }] };
    expect(parseDigestBody(JSON.stringify(body))).toEqual(body);
  });

  it("returns parsed JSON for any valid document", () => {
    expect(parseDigestBody('"quoted"')).toBe("quoted");
    expect(parseDigestBody("42")).toBe(42);
  });

  it("returns null for invalid JSON instead of throwing", () => {
    expect(parseDigestBody("{not json")).toBeNull();
    expect(parseDigestBody('{"half":')).toBeNull();
  });

  it("returns null for a missing or empty body", () => {
    expect(parseDigestBody(null)).toBeNull();
    expect(parseDigestBody(undefined)).toBeNull();
    expect(parseDigestBody("   ")).toBeNull();
  });
});

describe("maskKey", () => {
  it("keeps only the first eight characters", () => {
    expect(maskKey("0123456789abcdef")).toBe("01234567…");
  });

  it("never lengthens a short key", () => {
    expect(maskKey("short")).toBe("short…");
  });
});

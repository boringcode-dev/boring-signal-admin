import { describe, expect, it } from "vitest";

import {
  MAX_RETENTION_DAYS,
  MIN_RETENTION_DAYS,
  savedPurgeSchema,
  savedRetentionSchema,
} from "../shared/saved";
import {
  isExpired,
  parseRetentionDays,
  retentionCutoff,
  savedPurgeStatement,
  savedRetentionStatement,
} from "../functions/server/saved-retention";

/** Collapses the builder's readable multi-line SQL to one line. */
function normalize(sql: string): string {
  return sql.replace(/\s+/g, " ").trim();
}

/** A well-formed SHA-256 hex digest. */
const KEY_HASH =
  "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";

describe("savedPurgeSchema key validation", () => {
  it("accepts a 64-character lowercase hex SHA-256 digest", () => {
    expect(savedPurgeSchema.safeParse({ keyHash: KEY_HASH }).success).toBe(
      true,
    );
  });

  it("rejects the display mask, wrong lengths, and non-hex characters", () => {
    const invalid = [
      `${KEY_HASH.slice(0, 8)}…`,
      KEY_HASH.toUpperCase(),
      KEY_HASH.slice(0, 63),
      `${KEY_HASH}a`,
      KEY_HASH.replace("a", "g"),
      KEY_HASH.replace("f", "F"),
      "",
      "'; DROP TABLE saved_articles; --",
      "0123456789abcde", // 15 chars
    ];
    for (const keyHash of invalid) {
      expect(savedPurgeSchema.safeParse({ keyHash }).success).toBe(false);
    }
  });

  it("requires a keyHash field of the right type", () => {
    expect(savedPurgeSchema.safeParse({}).success).toBe(false);
    expect(savedPurgeSchema.safeParse({ keyHash: 42 }).success).toBe(false);
  });
});

describe("retentionCutoff", () => {
  const now = Date.parse("2026-03-01T00:00:00.000Z");

  it("subtracts whole days in UTC", () => {
    expect(retentionCutoff(30, now)).toBe("2026-01-30T00:00:00.000Z");
    expect(retentionCutoff(1, now)).toBe("2026-02-28T00:00:00.000Z");
  });

  it("uses fixed 24-hour days across a daylight-saving transition", () => {
    // US DST starts 2026-03-08; 30 days before 2026-03-20T12:00Z is
    // 2026-02-18T12:00Z regardless of local offset.
    const march = Date.parse("2026-03-20T12:00:00.000Z");
    expect(retentionCutoff(30, march)).toBe("2026-02-18T12:00:00.000Z");
  });
});

describe("isExpired boundary", () => {
  const now = Date.parse("2026-12-04T12:00:00.000Z");
  const cutoff = retentionCutoff(30, now);

  it("keeps a row archived exactly at the cutoff (strictly older deletes)", () => {
    expect(isExpired(cutoff, cutoff)).toBe(false);
  });

  it("deletes one millisecond before the cutoff", () => {
    const before = new Date(Date.parse(cutoff) - 1).toISOString();
    expect(isExpired(before, cutoff)).toBe(true);
  });

  it("keeps rows archived after the cutoff", () => {
    const after = new Date(Date.parse(cutoff) + 1).toISOString();
    expect(isExpired(after, cutoff)).toBe(false);
  });

  it("keeps rows with an unparseable archived_at instead of deleting them", () => {
    expect(isExpired("not-a-date", cutoff)).toBe(false);
  });
});

describe("purge statements", () => {
  it("binds the exact key hash and never interpolates it", () => {
    const statement = savedPurgeStatement(KEY_HASH);

    expect(normalize(statement.sql)).toBe(
      "DELETE FROM saved_articles WHERE key_hash = ?",
    );
    expect(statement.params).toEqual([KEY_HASH]);
    expect(statement.sql).not.toContain(KEY_HASH);
  });

  it("binds the cutoff for the retention delete", () => {
    const cutoff = "2026-01-30T00:00:00.000Z";
    const statement = savedRetentionStatement(cutoff);

    expect(normalize(statement.sql)).toBe(
      "DELETE FROM saved_articles WHERE archived_at < ?",
    );
    expect(statement.params).toEqual([cutoff]);
    expect(statement.sql).not.toContain(cutoff);
  });
});

describe("parseRetentionDays", () => {
  it("accepts integers inside the allowed range", () => {
    expect(parseRetentionDays("1")).toBe(MIN_RETENTION_DAYS);
    expect(parseRetentionDays("90")).toBe(90);
    expect(parseRetentionDays(` ${MAX_RETENTION_DAYS} `)).toBe(
      MAX_RETENTION_DAYS,
    );
  });

  it("treats missing, malformed, zero, and out-of-range values as unset", () => {
    for (const raw of [
      null,
      undefined,
      "",
      "   ",
      "0",
      "-5",
      "1.5",
      "ninety",
      String(MAX_RETENTION_DAYS + 1),
    ]) {
      expect(parseRetentionDays(raw)).toBeNull();
    }
  });
});

describe("savedRetentionSchema", () => {
  it("accepts the inclusive bounds", () => {
    expect(
      savedRetentionSchema.safeParse({ days: MIN_RETENTION_DAYS }).success,
    ).toBe(true);
    expect(
      savedRetentionSchema.safeParse({ days: MAX_RETENTION_DAYS }).success,
    ).toBe(true);
  });

  it("rejects zero, fractional, out-of-range, and non-numeric values", () => {
    for (const days of [0, 1.5, MAX_RETENTION_DAYS + 1, "30", null]) {
      expect(savedRetentionSchema.safeParse({ days }).success).toBe(false);
    }
  });
});

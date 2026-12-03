import { describe, expect, it } from "vitest";

import {
  addFeedSchema,
  feedUrlSchema,
  paginationSchema,
  problem,
} from "../shared/contracts";

describe("problem", () => {
  it("always produces an RFC 7807 body", () => {
    expect(problem(404, "Not Found")).toEqual({
      type: "about:blank",
      title: "Not Found",
      status: 404,
    });
  });

  it("includes detail only when provided", () => {
    expect(problem(400, "Bad Request", "url: required").detail).toBe(
      "url: required",
    );
    expect(problem(400, "Bad Request")).not.toHaveProperty("detail");
  });
});

describe("feedUrlSchema", () => {
  it("accepts http(s) URLs", () => {
    expect(
      feedUrlSchema.safeParse("https://example.com/feed.xml").success,
    ).toBe(true);
    expect(feedUrlSchema.safeParse("http://example.com/rss").success).toBe(
      true,
    );
  });

  it("rejects other schemes and malformed input", () => {
    for (const value of [
      "ftp://example.com/feed",
      "javascript:alert(1)",
      "not a url",
      "",
    ]) {
      expect(feedUrlSchema.safeParse(value).success, value).toBe(false);
    }
  });
});

describe("addFeedSchema", () => {
  it("defaults the title to absent and accepts a trimmed one", () => {
    expect(addFeedSchema.parse({ url: "https://example.com/f" })).toEqual({
      url: "https://example.com/f",
    });
    expect(
      addFeedSchema.parse({
        url: "https://example.com/f",
        title: "  Example  ",
      }).title,
    ).toBe("Example");
  });

  it("rejects a title past the 160-character cap", () => {
    expect(
      addFeedSchema.safeParse({
        url: "https://example.com/f",
        title: "x".repeat(161),
      }).success,
    ).toBe(false);
  });
});

describe("paginationSchema", () => {
  it("coerces query strings and clamps the defaults", () => {
    expect(paginationSchema.parse({})).toEqual({ limit: 25, offset: 0 });
    expect(paginationSchema.parse({ limit: "10", offset: "20" })).toEqual({
      limit: 10,
      offset: 20,
    });
    expect(paginationSchema.safeParse({ limit: "0" }).success).toBe(false);
    expect(paginationSchema.safeParse({ limit: "101" }).success).toBe(false);
  });
});

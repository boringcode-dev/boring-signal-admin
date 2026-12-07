import { describe, expect, it } from "vitest";

import {
  addFeedSchema,
  bulkFeedSchema,
  categoryNameSchema,
  createCategorySchema,
  feedUrlSchema,
  paginationSchema,
  problem,
  setSourceCategoriesSchema,
  testFeedSchema,
  updateFeedSchema,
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

describe("testFeedSchema", () => {
  it("accepts an http(s) URL and trims it", () => {
    expect(
      testFeedSchema.parse({ url: "  https://example.com/feed  " }),
    ).toEqual({ url: "https://example.com/feed" });
  });

  it("rejects non-http schemes and missing input", () => {
    expect(
      testFeedSchema.safeParse({ url: "ftp://example.com/f" }).success,
    ).toBe(false);
    expect(testFeedSchema.safeParse({}).success).toBe(false);
  });
});

describe("updateFeedSchema", () => {
  it("accepts any single field and trims the title", () => {
    expect(updateFeedSchema.parse({ enabled: false })).toEqual({
      enabled: false,
    });
    expect(updateFeedSchema.parse({ title: "  New  " })).toEqual({
      title: "New",
    });
    expect(updateFeedSchema.parse({ url: "https://example.com/f" })).toEqual({
      url: "https://example.com/f",
    });
  });

  it("requires at least one field", () => {
    expect(updateFeedSchema.safeParse({}).success).toBe(false);
  });

  it("rejects an invalid URL and an over-long title", () => {
    expect(
      updateFeedSchema.safeParse({ url: "ftp://example.com/f" }).success,
    ).toBe(false);
    expect(updateFeedSchema.safeParse({ title: "x".repeat(161) }).success).toBe(
      false,
    );
  });
});

describe("bulkFeedSchema", () => {
  it("accepts each action with a non-empty id list", () => {
    for (const action of ["enable", "pause", "delete"] as const) {
      expect(bulkFeedSchema.parse({ action, ids: [1, 2, 3] })).toEqual({
        action,
        ids: [1, 2, 3],
      });
    }
  });

  it("rejects an unknown action, empty ids, and non-positive ids", () => {
    expect(
      bulkFeedSchema.safeParse({ action: "archive", ids: [1] }).success,
    ).toBe(false);
    expect(bulkFeedSchema.safeParse({ action: "pause", ids: [] }).success).toBe(
      false,
    );
    expect(
      bulkFeedSchema.safeParse({ action: "delete", ids: [0] }).success,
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

describe("categoryNameSchema", () => {
  it("trims and accepts a free-text name", () => {
    expect(categoryNameSchema.parse("  AI & Machine Learning  ")).toBe(
      "AI & Machine Learning",
    );
  });

  it("rejects empty and over-long names", () => {
    expect(categoryNameSchema.safeParse("   ").success).toBe(false);
    expect(categoryNameSchema.safeParse("x".repeat(41)).success).toBe(false);
  });
});

describe("createCategorySchema", () => {
  it("requires a name", () => {
    expect(createCategorySchema.parse({ name: "Security" })).toEqual({
      name: "Security",
    });
    expect(createCategorySchema.safeParse({}).success).toBe(false);
  });
});

describe("setSourceCategoriesSchema", () => {
  it("accepts a source with an arbitrary id set", () => {
    expect(
      setSourceCategoriesSchema.parse({ source: "feed:4", categoryIds: [] }),
    ).toEqual({ source: "feed:4", categoryIds: [] });
    expect(
      setSourceCategoriesSchema.parse({
        source: "hackernews",
        categoryIds: [1, 2],
      }),
    ).toEqual({ source: "hackernews", categoryIds: [1, 2] });
  });

  it("rejects empty sources and non-positive ids", () => {
    expect(
      setSourceCategoriesSchema.safeParse({ source: "", categoryIds: [] })
        .success,
    ).toBe(false);
    expect(
      setSourceCategoriesSchema.safeParse({
        source: "feed:1",
        categoryIds: [0],
      }).success,
    ).toBe(false);
  });
});

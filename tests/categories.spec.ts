import { describe, expect, it } from "vitest";

import {
  categoryInsertStatement,
  categoryOrderStatements,
  isUniqueNameConflict,
  normalizeCategorySource,
  planCategoryMove,
  sourceCategoryStatements,
} from "../functions/server/d1-categories";

describe("normalizeCategorySource", () => {
  it("accepts the three built-in source keys", () => {
    for (const key of ["hackernews", "github", "huggingface"]) {
      expect(normalizeCategorySource(key), key).toBe(key);
    }
  });

  it("canonicalizes feed source keys", () => {
    expect(normalizeCategorySource("feed:12")).toBe("feed:12");
    expect(normalizeCategorySource("  feed:007  ")).toBe("feed:7");
  });

  it("rejects unknown or malformed source keys", () => {
    for (const value of [
      "",
      "unknown",
      "feed:0",
      "feed:-1",
      "feed:x",
      "feed:12x",
      "FEED:12",
    ]) {
      expect(normalizeCategorySource(value), value).toBeNull();
    }
  });
});

describe("planCategoryMove", () => {
  const categories = [{ id: 1 }, { id: 2 }, { id: 3 }];

  it("swaps with the neighbour in each direction", () => {
    expect(planCategoryMove(categories, 2, "up")).toEqual({
      ids: [2, 1, 3],
      moved: true,
    });
    expect(planCategoryMove(categories, 2, "down")).toEqual({
      ids: [1, 3, 2],
      moved: true,
    });
  });

  it("reports a boundary move without changing the order", () => {
    expect(planCategoryMove(categories, 1, "up")).toEqual({
      ids: [1, 2, 3],
      moved: false,
    });
    expect(planCategoryMove(categories, 3, "down")).toEqual({
      ids: [1, 2, 3],
      moved: false,
    });
  });

  it("returns null for an unknown id", () => {
    expect(planCategoryMove(categories, 9, "up")).toBeNull();
  });
});

describe("categoryOrderStatements", () => {
  it("rewrites the whole order to 0..n-1", () => {
    expect(categoryOrderStatements([3, 1, 2])).toEqual([
      {
        sql: "UPDATE categories SET sort_order = ? WHERE id = ?",
        params: [0, 3],
      },
      {
        sql: "UPDATE categories SET sort_order = ? WHERE id = ?",
        params: [1, 1],
      },
      {
        sql: "UPDATE categories SET sort_order = ? WHERE id = ?",
        params: [2, 2],
      },
    ]);
  });
});

describe("sourceCategoryStatements", () => {
  it("replaces a source's links, deduping ids", () => {
    expect(sourceCategoryStatements("feed:4", [2, 1, 2])).toEqual([
      {
        sql: "DELETE FROM category_sources WHERE source = ?",
        params: ["feed:4"],
      },
      {
        sql: "INSERT OR IGNORE INTO category_sources (category_id, source) VALUES (?, ?)",
        params: [2, "feed:4"],
      },
      {
        sql: "INSERT OR IGNORE INTO category_sources (category_id, source) VALUES (?, ?)",
        params: [1, "feed:4"],
      },
    ]);
  });

  it("only deletes when the new set is empty", () => {
    expect(sourceCategoryStatements("hackernews", [])).toEqual([
      {
        sql: "DELETE FROM category_sources WHERE source = ?",
        params: ["hackernews"],
      },
    ]);
  });
});

describe("categoryInsertStatement", () => {
  it("appends the category after the current maximum order", () => {
    const statement = categoryInsertStatement("Security");

    expect(statement.sql).toBe(
      "INSERT INTO categories (name, sort_order) VALUES (?, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM categories))",
    );
    expect(statement.params).toEqual(["Security"]);
  });
});

describe("isUniqueNameConflict", () => {
  it("recognizes the categories.name unique violation", () => {
    expect(
      isUniqueNameConflict(
        new Error("D1_ERROR: UNIQUE constraint failed: categories.name"),
      ),
    ).toBe(true);
  });

  it("ignores unrelated errors", () => {
    expect(isUniqueNameConflict(new Error("D1_ERROR: timeout"))).toBe(false);
    expect(isUniqueNameConflict("UNIQUE constraint failed: feeds.url")).toBe(
      false,
    );
  });
});

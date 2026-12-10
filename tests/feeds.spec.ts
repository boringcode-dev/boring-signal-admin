import { describe, expect, it } from "vitest";

import {
  addFeedEntry,
  bulkRemoveFeeds,
  bulkSetEnabled,
  feedOrderStatements,
  feedRemovalStatements,
  feedUpdateStatement,
  importOpmlEntries,
  planFeedMove,
  removeFeedGuarded,
  rowToFeedDto,
  type FeedEntry,
  type FeedLockStore,
} from "../functions/server/d1-feeds";
import type { FeedDto } from "../shared/feeds";

/**
 * A fake store that mirrors boring-signal's write-path semantics: the cap is
 * applied against the rows already present, URLs already known are filtered
 * out, and only actually-inserted rows are returned.
 */
class FakeStore implements FeedLockStore {
  feeds: FeedDto[] = [];
  private locks = new Map<string, string>();
  private nextId = 1;

  seed(url: string, title = url): FeedDto {
    const feed: FeedDto = {
      id: this.nextId++,
      url,
      title,
      titleOverride: null,
      siteUrl: "",
      enabled: true,
      lastFetchedAt: null,
      lastError: null,
      sortOrder: this.feeds.length,
    };
    this.feeds.push(feed);
    return feed;
  }

  holdLock(source: string): void {
    this.locks.set(source, "held-by-refresh");
  }

  async listFeeds(): Promise<FeedDto[]> {
    return this.feeds.map((feed) => ({ ...feed }));
  }

  async addFeeds(
    entries: ReadonlyArray<FeedEntry>,
    cap: number,
  ): Promise<FeedDto[]> {
    const known = new Set(this.feeds.map((feed) => feed.url));
    const available = Math.max(0, cap - this.feeds.length);
    const toInsert = entries
      .filter((entry) => !known.has(entry.url))
      .slice(0, available);

    const created: FeedDto[] = [];
    for (const entry of toInsert) {
      // INSERT OR IGNORE: a concurrent insert of the same URL is absorbed.
      if (this.feeds.some((feed) => feed.url === entry.url)) continue;
      created.push(this.seed(entry.url, entry.title));
    }
    return created;
  }

  async removeFeed(id: number): Promise<boolean> {
    const before = this.feeds.length;
    this.feeds = this.feeds.filter((feed) => feed.id !== id);
    return this.feeds.length < before;
  }

  async setEnabled(id: number, enabled: boolean): Promise<FeedDto | null> {
    const feed = this.feeds.find((candidate) => candidate.id === id);
    if (!feed) return null;
    feed.enabled = enabled;
    return { ...feed };
  }

  async acquireRefreshLock(
    source: string,
    ttlSeconds: number,
  ): Promise<string | null> {
    if (this.locks.has(source)) return null;
    const token = `token:${source}:${ttlSeconds}:${this.nextId++}`;
    this.locks.set(source, token);
    return token;
  }

  async releaseRefreshLock(source: string, token: string): Promise<void> {
    if (this.locks.get(source) === token) this.locks.delete(source);
  }
}

describe("addFeedEntry", () => {
  it("reports created when the row was actually inserted", async () => {
    const store = new FakeStore();
    const outcome = await addFeedEntry(store, {
      url: "https://new.example/feed",
      title: "New",
      siteUrl: "https://new.example",
    });

    expect(outcome.kind).toBe("created");
    expect(store.feeds).toHaveLength(1);
    expect(store.feeds[0]?.url).toBe("https://new.example/feed");
  });

  it("reports existing when the URL is already present", async () => {
    const store = new FakeStore();
    const seeded = store.seed("https://a.example/feed", "A");

    const outcome = await addFeedEntry(store, {
      url: "https://a.example/feed",
      title: "A again",
      siteUrl: "https://a.example",
    });

    expect(outcome).toEqual({ kind: "existing", feed: seeded });
    expect(store.feeds).toHaveLength(1);
  });

  it("reports limit when a new URL cannot fit under the cap", async () => {
    const store = new FakeStore();
    store.seed("https://a.example/feed", "A");

    const outcome = await addFeedEntry(
      store,
      {
        url: "https://b.example/feed",
        title: "B",
        siteUrl: "https://b.example",
      },
      1,
    );

    expect(outcome).toEqual({ kind: "limit" });
    expect(store.feeds).toHaveLength(1);
  });
});

describe("importOpmlEntries", () => {
  it("enforces the cap at the write path and counts cap skips", async () => {
    const store = new FakeStore();
    store.seed("https://existing.example/feed", "Existing");

    const summary = await importOpmlEntries(
      store,
      [
        { url: "https://one.example/feed", title: "One" },
        { url: "https://two.example/feed", title: "Two" },
        { url: "https://three.example/feed", title: "Three" },
        { url: "https://four.example/feed", title: "Four" },
        { url: "https://five.example/feed", title: "Five" },
      ],
      3,
    );

    // One existing + two inserted = cap of three.
    expect(summary.added).toBe(2);
    expect(summary.duplicates).toBe(0);
    expect(summary.skipped).toBe(3);
    expect(summary.feeds).toHaveLength(3);
    expect(store.feeds).toHaveLength(3);
  });

  it("counts duplicates separately from cap skips", async () => {
    const store = new FakeStore();
    store.seed("https://a.example/feed", "A");

    const summary = await importOpmlEntries(
      store,
      [
        { url: "https://a.example/feed", title: "A duplicate" },
        { url: "https://b.example/feed", title: "B" },
        { url: "https://c.example/feed", title: "C" },
      ],
      2,
    );

    // B is inserted; A was already known; C is skipped by the cap.
    expect(summary.added).toBe(1);
    expect(summary.duplicates).toBe(1);
    expect(summary.skipped).toBe(1);
    expect(summary.feeds.map((feed) => feed.url)).toEqual([
      "https://a.example/feed",
      "https://b.example/feed",
    ]);
  });

  it("returns the freshly re-read feed list, not a pre-import snapshot", async () => {
    const store = new FakeStore();
    store.seed("https://a.example/feed", "A");

    const summary = await importOpmlEntries(
      store,
      [
        { url: "https://a.example/feed", title: "A duplicate" },
        { url: "https://b.example/feed", title: "B" },
      ],
      20,
    );

    expect(summary.added).toBe(1);
    expect(summary.duplicates).toBe(1);
    expect(summary.skipped).toBe(0);
    expect(summary.feeds.map((feed) => feed.url)).toEqual([
      "https://a.example/feed",
      "https://b.example/feed",
    ]);
  });
});

describe("removeFeedGuarded", () => {
  it("removes the feed when the lock is free", async () => {
    const store = new FakeStore();
    store.seed("https://a.example/feed", "A");

    await expect(removeFeedGuarded(store, 1, 120)).resolves.toBe("removed");
    expect(store.feeds).toHaveLength(0);
  });

  it("reports busy and does not delete when a refresh holds the lock", async () => {
    const store = new FakeStore();
    store.seed("https://a.example/feed", "A");
    store.holdLock("feed:1");

    await expect(removeFeedGuarded(store, 1, 120)).resolves.toBe("busy");
    expect(store.feeds).toHaveLength(1);
  });

  it("reports missing when the row no longer exists", async () => {
    const store = new FakeStore();

    await expect(removeFeedGuarded(store, 42, 120)).resolves.toBe("missing");
  });
});

describe("bulkSetEnabled", () => {
  it("reports enabled/paused per feed and missing for unknown ids", async () => {
    const store = new FakeStore();
    store.seed("https://a.example/feed", "A");
    store.seed("https://b.example/feed", "B");

    const results = await bulkSetEnabled(store, [1, 2, 99], false);

    expect(results).toEqual([
      { id: 1, outcome: "paused" },
      { id: 2, outcome: "paused" },
      { id: 99, outcome: "missing" },
    ]);
    expect(store.feeds.map((feed) => feed.enabled)).toEqual([false, false]);
  });

  it("continues past a missing feed and enables the rest", async () => {
    const store = new FakeStore();
    store.seed("https://a.example/feed", "A");
    store.feeds[0]!.enabled = false;

    const results = await bulkSetEnabled(store, [42, 1], true);

    expect(results).toEqual([
      { id: 42, outcome: "missing" },
      { id: 1, outcome: "enabled" },
    ]);
    expect(store.feeds[0]?.enabled).toBe(true);
  });
});

describe("bulkRemoveFeeds", () => {
  it("removes free feeds, skips a locked one, and reports missing ids", async () => {
    const store = new FakeStore();
    store.seed("https://a.example/feed", "A");
    store.seed("https://b.example/feed", "B");
    store.holdLock("feed:2");

    const results = await bulkRemoveFeeds(store, [1, 2, 99], 120);

    expect(results).toEqual([
      { id: 1, outcome: "removed" },
      { id: 2, outcome: "busy" },
      { id: 99, outcome: "missing" },
    ]);
    expect(store.feeds.map((feed) => feed.id)).toEqual([2]);
  });
});

describe("feedUpdateStatement", () => {
  it("writes a manual title to the override column", () => {
    const statement = feedUpdateStatement(5, { titleOverride: "New title" });

    expect(statement.sql).toBe(
      "UPDATE feeds SET title_override = ? WHERE id = ?",
    );
    expect(statement.params).toEqual(["New title", 5]);
  });

  it("clears the override when the title is blank", () => {
    const statement = feedUpdateStatement(5, { titleOverride: "" });

    expect(statement.sql).toBe(
      "UPDATE feeds SET title_override = ? WHERE id = ?",
    );
    expect(statement.params).toEqual(["", 5]);
  });

  it("adds the dedupe guard when the URL changes", () => {
    const statement = feedUpdateStatement(5, {
      url: "https://b.example/feed",
      titleOverride: "B",
      siteUrl: "https://b.example",
    });

    expect(statement.sql).toBe(
      "UPDATE feeds SET url = ?, title_override = ?, site_url = ? WHERE id = ? " +
        "AND NOT EXISTS (SELECT 1 FROM feeds WHERE url = ? AND id <> ?)",
    );
    expect(statement.params).toEqual([
      "https://b.example/feed",
      "B",
      "https://b.example",
      5,
      "https://b.example/feed",
      5,
    ]);
  });

  it("maps enabled to a 0/1 column value", () => {
    const statement = feedUpdateStatement(3, {
      enabled: false,
      titleOverride: "T",
    });

    expect(statement.sql).toBe(
      "UPDATE feeds SET title_override = ?, enabled = ? WHERE id = ?",
    );
    expect(statement.params).toEqual(["T", 0, 3]);
  });

  it("rejects an empty update", () => {
    expect(() => feedUpdateStatement(1, {})).toThrow(/at least one field/);
  });
});

describe("rowToFeedDto", () => {
  const row = {
    id: 1,
    url: "https://example.com/feed.xml",
    title: "Feed's own title",
    title_override: "",
    site_url: "https://example.com",
    enabled: 1,
    last_fetched_at: null,
    last_error: null,
    sort_order: 0,
  };

  it("prefers a non-empty manual override", () => {
    expect(rowToFeedDto({ ...row, title_override: "My name" })).toMatchObject({
      title: "My name",
      titleOverride: "My name",
    });
  });

  it("falls back to the feed's own title when the override is blank", () => {
    expect(rowToFeedDto(row)).toMatchObject({
      title: "Feed's own title",
      titleOverride: null,
    });
    expect(rowToFeedDto({ ...row, title_override: "   " })).toMatchObject({
      title: "Feed's own title",
      titleOverride: null,
    });
  });
});

describe("planFeedMove", () => {
  const feeds = [{ id: 1 }, { id: 2 }, { id: 3 }];

  it("swaps with the previous row when moving up", () => {
    expect(planFeedMove(feeds, 2, "up")).toEqual({
      ids: [2, 1, 3],
      moved: true,
    });
  });

  it("swaps with the next row when moving down", () => {
    expect(planFeedMove(feeds, 2, "down")).toEqual({
      ids: [1, 3, 2],
      moved: true,
    });
  });

  it("reports a boundary move as unchanged", () => {
    expect(planFeedMove(feeds, 1, "up")).toEqual({
      ids: [1, 2, 3],
      moved: false,
    });
    expect(planFeedMove(feeds, 3, "down")).toEqual({
      ids: [1, 2, 3],
      moved: false,
    });
  });

  it("returns null for an unknown id", () => {
    expect(planFeedMove(feeds, 9, "up")).toBeNull();
  });
});

describe("feedOrderStatements", () => {
  it("rewrites each id to its index, one statement per row", () => {
    expect(feedOrderStatements([7, 3, 5])).toEqual([
      { sql: "UPDATE feeds SET sort_order = ? WHERE id = ?", params: [0, 7] },
      { sql: "UPDATE feeds SET sort_order = ? WHERE id = ?", params: [1, 3] },
      { sql: "UPDATE feeds SET sort_order = ? WHERE id = ?", params: [2, 5] },
    ]);
  });
});

describe("feedRemovalStatements", () => {
  it("builds the six deletes in boring-signal's exact order", () => {
    const statements = feedRemovalStatements(7);

    expect(statements.map((statement) => statement.sql)).toEqual([
      "DELETE FROM items WHERE source = ?",
      "DELETE FROM sync_state WHERE source = ?",
      "DELETE FROM refresh_locks WHERE source = ?",
      "DELETE FROM category_sources WHERE source = ?",
      "DELETE FROM feeds WHERE id = ?",
      "DELETE FROM feed_icons WHERE feed_id = ?",
    ]);
    expect(statements).toHaveLength(6);
    expect(statements.slice(0, 4).map((statement) => statement.params)).toEqual(
      [["feed:7"], ["feed:7"], ["feed:7"], ["feed:7"]],
    );
    expect(statements[4]?.params).toEqual([7]);
    expect(statements[5]?.params).toEqual([7]);
  });
});

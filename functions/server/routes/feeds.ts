// User-feed management endpoints. Feed URLs are fetched server-side, so
// every URL passes the same SSRF policy as boring-signal's preview path.
// The cap and dedupe are enforced by the D1 write path, never a pre-read.

import { Hono } from "hono";

import {
  addFeedSchema,
  bulkFeedSchema,
  MAX_FEEDS_PER_INSTANCE,
  moveFeedSchema,
  opmlImportSchema,
  testFeedSchema,
  updateFeedSchema,
} from "@shared/contracts";
import type {
  AddFeedResponse,
  BulkFeedResponse,
  FeedListResponse,
  OpmlImportResponse,
} from "@shared/feeds";

import { auditActor, recordAudit } from "../audit";
import {
  addFeedEntry,
  bulkRemoveFeeds,
  bulkSetEnabled,
  d1FeedStore,
  getFeed,
  importOpmlEntries,
  listFeeds,
  moveFeed,
  removeFeedGuarded,
  updateFeed,
  type FeedUpdate,
} from "../d1-feeds";
import type { AppEnv } from "../env";
import { previewFeed } from "../feed-preview";
import { parseBody, problemResponse } from "../http";
import { parseOpmlFeeds, type OpmlFeed } from "../opml";
import { publishRefreshes } from "../queue";
import {
  feedSiteUrlFromUrl,
  feedTitleFromUrl,
  normalizeFeedTitle,
  normalizeFeedUrl,
} from "../url";

export const feedsRoutes = new Hono<AppEnv>();

const REFRESH_LOCK_TTL_SECONDS = 120;

feedsRoutes.get("/feeds", async (c) => {
  const feeds = await listFeeds(c.env.DB_SIGNAL);
  const body: FeedListResponse = {
    feeds,
    cap: MAX_FEEDS_PER_INSTANCE,
    remaining: Math.max(0, MAX_FEEDS_PER_INSTANCE - feeds.length),
  };
  return c.json(body);
});

feedsRoutes.post("/feeds", async (c) => {
  const { url: rawUrl, title } = await parseBody(c, addFeedSchema);
  const url = normalizeFeedUrl(rawUrl);
  if (!url) {
    return problemResponse(c, 400, "Bad Request", "invalid feed URL");
  }

  // A name the operator typed must survive refreshes, so it becomes the
  // override; a derived title is only a placeholder until the first fetch.
  const enteredTitle = normalizeFeedTitle(title);
  const outcome = await addFeedEntry(
    d1FeedStore(c.env.DB_SIGNAL),
    {
      url,
      title: enteredTitle || feedTitleFromUrl(url),
      ...(enteredTitle ? { titleOverride: enteredTitle } : {}),
      siteUrl: feedSiteUrlFromUrl(url),
    },
    MAX_FEEDS_PER_INSTANCE,
  );

  if (outcome.kind === "limit") {
    return problemResponse(
      c,
      409,
      "Feed limit reached",
      `This instance supports at most ${MAX_FEEDS_PER_INSTANCE} feeds.`,
    );
  }
  if (outcome.kind === "existing") {
    const body: AddFeedResponse = {
      feed: outcome.feed,
      refreshScheduled: false,
    };
    return c.json(body, 200);
  }

  const { published } = await publishRefreshes(c.env.REFRESH_QUEUE, [
    `feed:${outcome.feed.id}`,
  ]);
  await recordAudit(c.env.DB_ADMIN, {
    ...auditActor(c),
    action: "feed.add",
    target: `feed:${outcome.feed.id}`,
    after: outcome.feed,
  });
  const body: AddFeedResponse = {
    feed: outcome.feed,
    refreshScheduled: published > 0,
  };
  return c.json(body, 201);
});

feedsRoutes.delete("/feeds/:id", async (c) => {
  const id = parseFeedId(c.req.param("id"));
  if (id === null) {
    return problemResponse(
      c,
      400,
      "Bad Request",
      "feed id must be a positive integer",
    );
  }

  const before = await getFeed(c.env.DB_SIGNAL, id);
  const outcome = await removeFeedGuarded(
    d1FeedStore(c.env.DB_SIGNAL),
    id,
    REFRESH_LOCK_TTL_SECONDS,
  );
  if (outcome === "busy") {
    return problemResponse(
      c,
      409,
      "Refresh in progress",
      "A refresh is running for this feed; try again in a moment.",
    );
  }
  if (outcome === "missing") {
    return problemResponse(c, 404, "Not Found", "feed not found");
  }
  await recordAudit(c.env.DB_ADMIN, {
    ...auditActor(c),
    action: "feed.remove",
    target: `feed:${id}`,
    before,
  });
  return c.body(null, 204);
});

feedsRoutes.patch("/feeds/:id", async (c) => {
  const id = parseFeedId(c.req.param("id"));
  if (id === null) {
    return problemResponse(
      c,
      400,
      "Bad Request",
      "feed id must be a positive integer",
    );
  }

  const input = await parseBody(c, updateFeedSchema);
  const current = await getFeed(c.env.DB_SIGNAL, id);
  if (!current) {
    return problemResponse(c, 404, "Not Found", "feed not found");
  }

  const update: FeedUpdate = {};
  if (input.enabled !== undefined) update.enabled = input.enabled;
  if (input.url !== undefined) {
    const url = normalizeFeedUrl(input.url);
    if (!url) {
      return problemResponse(c, 400, "Bad Request", "invalid feed URL");
    }
    update.url = url;
    update.siteUrl = feedSiteUrlFromUrl(url);
  }
  if (input.title !== undefined) {
    // An empty title clears the override, so the feed's own title (kept
    // current by the refresh path) shows again.
    update.titleOverride = normalizeFeedTitle(input.title);
  }

  const outcome = await updateFeed(c.env.DB_SIGNAL, id, update);
  if (outcome.kind === "missing") {
    return problemResponse(c, 404, "Not Found", "feed not found");
  }
  if (outcome.kind === "conflict") {
    return problemResponse(
      c,
      409,
      "Feed already exists",
      "Another feed already uses that URL.",
    );
  }

  await recordAudit(c.env.DB_ADMIN, {
    ...auditActor(c),
    action:
      input.title !== undefined || input.url !== undefined
        ? "feed.update"
        : "feed.toggle",
    target: `feed:${id}`,
    before: {
      enabled: current.enabled,
      title: current.title,
      url: current.url,
    },
    after: outcome.feed,
  });
  return c.json(outcome.feed);
});

feedsRoutes.post("/feeds/:id/move", async (c) => {
  const id = parseFeedId(c.req.param("id"));
  if (id === null) {
    return problemResponse(
      c,
      400,
      "Bad Request",
      "feed id must be a positive integer",
    );
  }

  const { direction } = await parseBody(c, moveFeedSchema);
  const outcome = await moveFeed(c.env.DB_SIGNAL, id, direction);
  if (outcome.kind === "missing") {
    return problemResponse(c, 404, "Not Found", "feed not found");
  }

  const feeds = outcome.feeds;
  if (outcome.kind === "moved") {
    await recordAudit(c.env.DB_ADMIN, {
      ...auditActor(c),
      action: "feed.reorder",
      target: `feed:${id}`,
      after: { order: feeds.map((feed) => feed.id) },
    });
  }

  const body: FeedListResponse = {
    feeds,
    cap: MAX_FEEDS_PER_INSTANCE,
    remaining: Math.max(0, MAX_FEEDS_PER_INSTANCE - feeds.length),
  };
  return c.json(body);
});

feedsRoutes.post("/feeds/test", async (c) => {
  const { url } = await parseBody(c, testFeedSchema);

  const outcome = await previewFeed(url);
  switch (outcome.kind) {
    case "ok":
      return c.json(outcome.preview);
    case "invalid-url":
      return problemResponse(c, 400, "Bad Request", "invalid feed URL");
    case "too-large":
      return problemResponse(
        c,
        422,
        "Not a feed",
        "feed document is too large",
      );
    case "timeout":
      return problemResponse(
        c,
        504,
        "Gateway Timeout",
        "the feed did not respond in time",
      );
    case "unreachable":
      return problemResponse(c, 502, "Bad Gateway", outcome.detail);
    case "not-feed":
      return problemResponse(c, 422, "Not a feed", outcome.detail);
  }
});

feedsRoutes.post("/feeds/bulk", async (c) => {
  const { action, ids } = await parseBody(c, bulkFeedSchema);
  const uniqueIds = [...new Set(ids)];
  const store = d1FeedStore(c.env.DB_SIGNAL);

  const results =
    action === "delete"
      ? await bulkRemoveFeeds(store, uniqueIds, REFRESH_LOCK_TTL_SECONDS)
      : await bulkSetEnabled(store, uniqueIds, action === "enable");

  const body: BulkFeedResponse = { results };
  return c.json(body);
});

feedsRoutes.post("/feeds/opml", async (c) => {
  const { xml } = await parseBody(c, opmlImportSchema);

  let entries: OpmlFeed[];
  try {
    entries = parseOpmlFeeds(xml);
  } catch (error) {
    return problemResponse(
      c,
      400,
      "Bad Request",
      error instanceof Error ? error.message : "invalid OPML",
    );
  }

  const summary = await importOpmlEntries(
    d1FeedStore(c.env.DB_SIGNAL),
    entries,
    MAX_FEEDS_PER_INSTANCE,
  );
  // One refresh per feed that was actually created; the queue reports what
  // it accepted, so a send failure does not fail the import.
  const { published } = await publishRefreshes(
    c.env.REFRESH_QUEUE,
    summary.created.map((feed) => `feed:${feed.id}`),
  );

  await recordAudit(c.env.DB_ADMIN, {
    ...auditActor(c),
    action: "feed.opml_import",
    target: "opml",
    after: {
      added: summary.added,
      duplicates: summary.duplicates,
      skipped: summary.skipped,
    },
  });

  const body: OpmlImportResponse = {
    added: summary.added,
    duplicates: summary.duplicates,
    skipped: summary.skipped,
    feeds: summary.feeds,
    refreshScheduled: published,
  };
  return c.json(body);
});

/** Parses a positive-integer feed id from a path segment. */
function parseFeedId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

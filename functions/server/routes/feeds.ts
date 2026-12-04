// User-feed management endpoints. Feed URLs are fetched server-side, so
// every URL passes the same SSRF policy as boring-signal's preview path.
// The cap and dedupe are enforced by the D1 write path, never a pre-read.

import { Hono } from "hono";

import {
  addFeedSchema,
  MAX_FEEDS_PER_INSTANCE,
  opmlImportSchema,
  toggleFeedSchema,
} from "@shared/contracts";
import type {
  AddFeedResponse,
  FeedListResponse,
  OpmlImportResponse,
} from "@shared/feeds";

import { auditActor, recordAudit } from "../audit";
import {
  addFeedEntry,
  d1FeedStore,
  getFeed,
  importOpmlEntries,
  listFeeds,
  removeFeedGuarded,
  setFeedEnabled,
} from "../d1-feeds";
import type { AppEnv } from "../env";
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

  const outcome = await addFeedEntry(
    d1FeedStore(c.env.DB_SIGNAL),
    {
      url,
      title: normalizeFeedTitle(title) || feedTitleFromUrl(url),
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

  const { enabled } = await parseBody(c, toggleFeedSchema);
  const feed = await setFeedEnabled(c.env.DB_SIGNAL, id, enabled);
  if (!feed) {
    return problemResponse(c, 404, "Not Found", "feed not found");
  }
  await recordAudit(c.env.DB_ADMIN, {
    ...auditActor(c),
    action: "feed.toggle",
    target: `feed:${id}`,
    before: { enabled: !enabled },
    after: feed,
  });
  return c.json(feed);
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

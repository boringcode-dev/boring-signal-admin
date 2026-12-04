// Item export query. The read screens page through items in the UI; an export
// needs the same filters without a page offset, plus a hard row bound so a
// single request can never stream the whole table.

interface ItemExportRow {
  id: number;
  source: string;
  external_id: string;
  title: string;
  url: string;
  summary: string | null;
  author: string | null;
  score: number | null;
  comments_url: string | null;
  published_at: string | null;
  first_seen_at: string | null;
  source_rank: number | null;
}

const ITEM_EXPORT_COLUMNS = `
  items.id,
  items.source,
  items.external_id,
  items.title,
  items.url,
  items.summary,
  items.author,
  items.score,
  items.comments_url,
  items.published_at,
  items.first_seen_at,
  items.source_rank
`;

const ITEM_EXPORT_ORDER = `
  coalesce(items.published_at, items.first_seen_at) DESC,
  items.first_seen_at DESC,
  items.source_rank ASC,
  items.source ASC,
  items.external_id ASC
`;

export interface ExportItemsParams {
  /** Inclusive lower bound, normalized ISO-8601 UTC. */
  from?: string;
  /** Inclusive upper bound, normalized ISO-8601 UTC. */
  to?: string;
  source?: string;
  /** Fetch at most this many rows; callers pass their cap plus one. */
  limit: number;
}

/**
 * Rows for an export, filtered by the same source and recency window the
 * browse endpoint understands. Bounds compare against the item's effective
 * timestamp (published, else first seen) as stored ISO-8601 text.
 */
export async function exportItems(
  db: D1Database,
  { from, to, source, limit }: ExportItemsParams,
): Promise<ItemExportRow[]> {
  const conditions: string[] = [];
  const args: unknown[] = [];

  if (source) {
    conditions.push("items.source = ?");
    args.push(source);
  }
  if (from) {
    conditions.push("coalesce(items.published_at, items.first_seen_at) >= ?");
    args.push(from);
  }
  if (to) {
    conditions.push("coalesce(items.published_at, items.first_seen_at) <= ?");
    args.push(to);
  }

  const where =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const { results } = await db
    .prepare(
      `SELECT ${ITEM_EXPORT_COLUMNS}
       FROM items
       ${where}
       ORDER BY ${ITEM_EXPORT_ORDER}
       LIMIT ?`,
    )
    .bind(...args, limit)
    .all<ItemExportRow>();

  return results;
}

export type { ItemExportRow };

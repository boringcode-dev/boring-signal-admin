// Category management against boring-signal's D1. The `categories` and
// `category_sources` tables are owned by boring-signal (that repository's
// migration creates and seeds them), like the `feeds` table this admin
// already writes. Links are keyed by source string — the same key space as
// `items.source`: a built-in key or `feed:<id>`. `source` is a composite key,
// so feed ids have no FK; feed deletion removes a feed's links explicitly
// (see feedRemovalStatements).

import type { FeedMoveDirection } from "@shared/contracts";
import type { CategoryDto } from "@shared/categories";

import type { StatementDescription } from "./d1-feeds";

const CATEGORY_COLUMNS = "id, name, sort_order";

interface CategoryRow {
  id: number;
  name: string;
  sort_order: number;
}

interface CategoryLinkRow {
  category_id: number;
  source: string;
}

export const BUILTIN_SOURCE_KEYS = [
  "hackernews",
  "github",
  "huggingface",
] as const;

const builtinKeys = new Set<string>(BUILTIN_SOURCE_KEYS);

/**
 * Validates and canonicalizes a source key for category assignment. Accepts
 * the three built-in keys or `feed:<positive id>`; anything else is null.
 */
export function normalizeCategorySource(raw: string): string | null {
  const value = raw.trim();
  if (builtinKeys.has(value)) return value;
  const match = /^feed:(\d+)$/.exec(value);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id > 0 ? `feed:${id}` : null;
}

export function rowToCategoryDto(
  row: CategoryRow,
  sources: string[],
): CategoryDto {
  return {
    id: row.id,
    name: row.name,
    sortOrder: row.sort_order,
    sources,
  };
}

export async function listCategories(db: D1Database): Promise<CategoryDto[]> {
  const [{ results: rows }, { results: links }] = await Promise.all([
    db
      .prepare(
        `SELECT ${CATEGORY_COLUMNS} FROM categories ORDER BY sort_order ASC, id ASC`,
      )
      .all<CategoryRow>(),
    db
      .prepare(
        `SELECT category_id, source FROM category_sources ORDER BY category_id ASC, source ASC`,
      )
      .all<CategoryLinkRow>(),
  ]);

  const sourcesByCategory = new Map<number, string[]>();
  for (const link of links) {
    const sources = sourcesByCategory.get(link.category_id) ?? [];
    sources.push(link.source);
    sourcesByCategory.set(link.category_id, sources);
  }
  return rows.map((row) =>
    rowToCategoryDto(row, sourcesByCategory.get(row.id) ?? []),
  );
}

export async function getCategory(
  db: D1Database,
  id: number,
): Promise<CategoryDto | null> {
  const categories = await listCategories(db);
  return categories.find((category) => category.id === id) ?? null;
}

/** Appends a new category after the current maximum order. */
export function categoryInsertStatement(name: string): StatementDescription {
  return {
    sql: "INSERT INTO categories (name, sort_order) VALUES (?, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM categories))",
    params: [name],
  };
}

/** One UPDATE per category, rewriting the whole order to 0..n-1. */
export function categoryOrderStatements(
  ids: readonly number[],
): StatementDescription[] {
  return ids.map((id, index) => ({
    sql: "UPDATE categories SET sort_order = ? WHERE id = ?",
    params: [index, id],
  }));
}

/**
 * Replaces one source's category links: the delete plus one INSERT OR IGNORE
 * per unique category id. An empty set leaves only the delete.
 */
export function sourceCategoryStatements(
  source: string,
  categoryIds: readonly number[],
): StatementDescription[] {
  const statements: StatementDescription[] = [
    { sql: "DELETE FROM category_sources WHERE source = ?", params: [source] },
  ];
  for (const id of new Set(categoryIds)) {
    statements.push({
      sql: "INSERT OR IGNORE INTO category_sources (category_id, source) VALUES (?, ?)",
      params: [id, source],
    });
  }
  return statements;
}

export function categoryIdLookupStatement(
  ids: readonly number[],
): StatementDescription {
  return {
    sql: `SELECT id FROM categories WHERE id IN (${ids.map(() => "?").join(",")})`,
    params: [...ids],
  };
}

/** True when `error` is the case-insensitive name unique violation. */
export function isUniqueNameConflict(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message.includes("UNIQUE constraint failed: categories.name")
  );
}

/**
 * Computes the id order after a one-step move. An unknown id yields null; a
 * boundary move reports `moved: false` and leaves the order untouched.
 */
export function planCategoryMove(
  categories: ReadonlyArray<{ id: number }>,
  id: number,
  direction: FeedMoveDirection,
): { ids: number[]; moved: boolean } | null {
  const index = categories.findIndex((category) => category.id === id);
  if (index === -1) return null;

  const ids = categories.map((category) => category.id);
  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= ids.length) return { ids, moved: false };

  [ids[index], ids[target]] = [ids[target]!, ids[index]!];
  return { ids, moved: true };
}

export type CreateCategoryOutcome =
  { kind: "created"; category: CategoryDto } | { kind: "conflict" };

export async function createCategory(
  db: D1Database,
  name: string,
): Promise<CreateCategoryOutcome> {
  const statement = categoryInsertStatement(name);
  let id: number;
  try {
    const { meta } = await db
      .prepare(statement.sql)
      .bind(...statement.params)
      .run();
    id = Number(meta.last_row_id);
  } catch (error) {
    if (isUniqueNameConflict(error)) return { kind: "conflict" };
    throw error;
  }
  const category = await getCategory(db, id);
  if (!category) throw new Error("category disappeared after insert");
  return { kind: "created", category };
}

export type RenameCategoryOutcome =
  | { kind: "renamed"; category: CategoryDto }
  | { kind: "missing" }
  | { kind: "conflict" };

export async function renameCategory(
  db: D1Database,
  id: number,
  name: string,
): Promise<RenameCategoryOutcome> {
  try {
    const { meta } = await db
      .prepare("UPDATE categories SET name = ? WHERE id = ?")
      .bind(name, id)
      .run();
    if ((meta.changes ?? 0) === 0) return { kind: "missing" };
  } catch (error) {
    if (isUniqueNameConflict(error)) return { kind: "conflict" };
    throw error;
  }
  const category = await getCategory(db, id);
  return category ? { kind: "renamed", category } : { kind: "missing" };
}

export type MoveCategoryOutcome =
  | { kind: "moved"; categories: CategoryDto[] }
  | { kind: "unchanged"; categories: CategoryDto[] }
  | { kind: "missing" };

export async function moveCategory(
  db: D1Database,
  id: number,
  direction: FeedMoveDirection,
): Promise<MoveCategoryOutcome> {
  const categories = await listCategories(db);
  const plan = planCategoryMove(categories, id, direction);
  if (!plan) return { kind: "missing" };
  if (!plan.moved) return { kind: "unchanged", categories };

  await db.batch(
    categoryOrderStatements(plan.ids).map((statement) =>
      db.prepare(statement.sql).bind(...statement.params),
    ),
  );

  const byId = new Map(categories.map((category) => [category.id, category]));
  return {
    kind: "moved",
    categories: plan.ids.map((categoryId, index) => ({
      ...byId.get(categoryId)!,
      sortOrder: index,
    })),
  };
}

/** Deletes the category and its links. Returns whether a row existed.
 * The explicit link delete keeps the behavior independent of whether D1
 * enforces the ON DELETE CASCADE. */
export async function deleteCategory(
  db: D1Database,
  id: number,
): Promise<boolean> {
  const results = await db.batch([
    db.prepare("DELETE FROM category_sources WHERE category_id = ?").bind(id),
    db.prepare("DELETE FROM categories WHERE id = ?").bind(id),
  ]);
  return ((results[1]?.meta.changes as number | undefined) ?? 0) > 0;
}

export type SetSourceCategoriesOutcome =
  { kind: "updated" } | { kind: "missing-categories" };

/** Replaces one source's links after verifying every id exists. */
export async function setSourceCategories(
  db: D1Database,
  source: string,
  categoryIds: readonly number[],
): Promise<SetSourceCategoriesOutcome> {
  const uniqueIds = [...new Set(categoryIds)];
  if (uniqueIds.length > 0) {
    const lookup = categoryIdLookupStatement(uniqueIds);
    const { results } = await db
      .prepare(lookup.sql)
      .bind(...lookup.params)
      .all<{ id: number }>();
    if (results.length !== uniqueIds.length) {
      return { kind: "missing-categories" };
    }
  }

  const statements = sourceCategoryStatements(source, uniqueIds);
  await db.batch(
    statements.map((statement) =>
      db.prepare(statement.sql).bind(...statement.params),
    ),
  );
  return { kind: "updated" };
}

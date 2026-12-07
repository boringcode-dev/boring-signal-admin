// Category-management endpoints. Categories live in boring-signal's D1 and
// organize its feeds in Settings → Sources; this admin is the only writer.
// Names are free text, unique case-insensitively; links are keyed by source
// string (a built-in key or `feed:<id>`) and replaced as a whole.

import { Hono } from "hono";

import {
  createCategorySchema,
  moveCategorySchema,
  renameCategorySchema,
  setSourceCategoriesSchema,
} from "@shared/contracts";
import type { CategoryListResponse } from "@shared/categories";

import { auditActor, recordAudit } from "../audit";
import {
  createCategory,
  deleteCategory,
  getCategory,
  listCategories,
  moveCategory,
  normalizeCategorySource,
  renameCategory,
  setSourceCategories,
} from "../d1-categories";
import { getFeed } from "../d1-feeds";
import type { AppEnv } from "../env";
import { parseBody, problemResponse } from "../http";

export const categoriesRoutes = new Hono<AppEnv>();

categoriesRoutes.get("/categories", async (c) => {
  const categories = await listCategories(c.env.DB_SIGNAL);
  const body: CategoryListResponse = { categories };
  return c.json(body);
});

categoriesRoutes.post("/categories", async (c) => {
  const { name } = await parseBody(c, createCategorySchema);
  const outcome = await createCategory(c.env.DB_SIGNAL, name);
  if (outcome.kind === "conflict") {
    return problemResponse(
      c,
      409,
      "Category already exists",
      "Another category already uses that name.",
    );
  }

  await recordAudit(c.env.DB_ADMIN, {
    ...auditActor(c),
    action: "category.create",
    target: `category:${outcome.category.id}`,
    after: outcome.category,
  });
  return c.json(outcome.category, 201);
});

categoriesRoutes.patch("/categories/:id", async (c) => {
  const id = parseCategoryId(c.req.param("id"));
  if (id === null) {
    return problemResponse(
      c,
      400,
      "Bad Request",
      "category id must be a positive integer",
    );
  }

  const { name } = await parseBody(c, renameCategorySchema);
  const before = await getCategory(c.env.DB_SIGNAL, id);
  const outcome = await renameCategory(c.env.DB_SIGNAL, id, name);
  if (outcome.kind === "missing") {
    return problemResponse(c, 404, "Not Found", "category not found");
  }
  if (outcome.kind === "conflict") {
    return problemResponse(
      c,
      409,
      "Category already exists",
      "Another category already uses that name.",
    );
  }

  await recordAudit(c.env.DB_ADMIN, {
    ...auditActor(c),
    action: "category.rename",
    target: `category:${id}`,
    before,
    after: outcome.category,
  });
  return c.json(outcome.category);
});

categoriesRoutes.post("/categories/:id/move", async (c) => {
  const id = parseCategoryId(c.req.param("id"));
  if (id === null) {
    return problemResponse(
      c,
      400,
      "Bad Request",
      "category id must be a positive integer",
    );
  }

  const { direction } = await parseBody(c, moveCategorySchema);
  const outcome = await moveCategory(c.env.DB_SIGNAL, id, direction);
  if (outcome.kind === "missing") {
    return problemResponse(c, 404, "Not Found", "category not found");
  }

  if (outcome.kind === "moved") {
    await recordAudit(c.env.DB_ADMIN, {
      ...auditActor(c),
      action: "category.reorder",
      target: `category:${id}`,
      after: { order: outcome.categories.map((category) => category.id) },
    });
  }

  const body: CategoryListResponse = { categories: outcome.categories };
  return c.json(body);
});

categoriesRoutes.delete("/categories/:id", async (c) => {
  const id = parseCategoryId(c.req.param("id"));
  if (id === null) {
    return problemResponse(
      c,
      400,
      "Bad Request",
      "category id must be a positive integer",
    );
  }

  const before = await getCategory(c.env.DB_SIGNAL, id);
  const removed = await deleteCategory(c.env.DB_SIGNAL, id);
  if (!removed) {
    return problemResponse(c, 404, "Not Found", "category not found");
  }

  await recordAudit(c.env.DB_ADMIN, {
    ...auditActor(c),
    action: "category.remove",
    target: `category:${id}`,
    before,
  });
  return c.body(null, 204);
});

categoriesRoutes.put("/source-categories", async (c) => {
  const input = await parseBody(c, setSourceCategoriesSchema);
  const source = normalizeCategorySource(input.source);
  if (!source) {
    return problemResponse(
      c,
      400,
      "Bad Request",
      "source must be a built-in key or feed:<id>",
    );
  }

  if (source.startsWith("feed:")) {
    const feedId = Number(source.slice("feed:".length));
    const feed = await getFeed(c.env.DB_SIGNAL, feedId);
    if (!feed) {
      return problemResponse(c, 404, "Not Found", "feed not found");
    }
  }

  const categories = await listCategories(c.env.DB_SIGNAL);
  const before = categories
    .filter((category) => category.sources.includes(source))
    .map((category) => category.id);

  const outcome = await setSourceCategories(
    c.env.DB_SIGNAL,
    source,
    input.categoryIds,
  );
  if (outcome.kind === "missing-categories") {
    return problemResponse(c, 400, "Bad Request", "unknown category id");
  }

  await recordAudit(c.env.DB_ADMIN, {
    ...auditActor(c),
    action: "category.assign",
    target: source,
    before: { categories: before },
    after: { categories: [...new Set(input.categoryIds)] },
  });
  return c.body(null, 204);
});

/** Parses a positive-integer category id from a path segment. */
function parseCategoryId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ZodType } from "zod";

import { problem, type ProblemDetails } from "@shared/contracts";

export function problemResponse(
  c: Context,
  status: number,
  title: string,
  detail?: string,
): Response {
  const body: ProblemDetails = problem(status, title, detail);
  return c.json(body, status as 400);
}

/** Parses and validates a JSON body, raising a 400 problem on failure. */
export async function parseBody<T>(c: Context, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HTTPException(400, { message: "request body is not valid JSON" });
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new HTTPException(400, {
      message: result.error.issues
        .map((issue) =>
          issue.path.length > 0
            ? `${issue.path.join(".")}: ${issue.message}`
            : issue.message,
        )
        .join("; "),
    });
  }
  return result.data;
}

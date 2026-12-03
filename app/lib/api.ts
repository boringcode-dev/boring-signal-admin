import type { ProblemDetails } from "@shared/contracts";

export class ApiError extends Error {
  readonly status: number;
  readonly detail: string | undefined;

  constructor(status: number, title: string, detail?: string) {
    super(title);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

/** Calls the Pages Function API and turns problem responses into ApiError. */
export async function apiFetch<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  const response = await fetch(`/api${path}`, {
    credentials: "same-origin",
    ...init,
    headers,
  });

  if (!response.ok) {
    let body: Partial<ProblemDetails> = {};
    try {
      body = (await response.json()) as Partial<ProblemDetails>;
    } catch {
      // Non-JSON error bodies (a proxy page, for example) fall through.
    }
    throw new ApiError(
      response.status,
      body.title ?? response.statusText,
      body.detail,
    );
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

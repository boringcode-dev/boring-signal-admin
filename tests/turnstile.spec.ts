import { afterEach, describe, expect, it, vi } from "vitest";

import { verifyTurnstile } from "../functions/server/turnstile";

describe("verifyTurnstile", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("fails closed when the secret is missing", async () => {
    expect(await verifyTurnstile(undefined, "token", null)).toBe(false);
  });

  it("fails closed when the token is empty", async () => {
    expect(await verifyTurnstile("secret", "   ", null)).toBe(false);
  });

  it("accepts a successful verification", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ success: true })),
    );
    expect(await verifyTurnstile("secret", "token", "203.0.113.1")).toBe(true);
  });

  it("rejects an unsuccessful verification", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ success: false, "error-codes": ["invalid-input"] }),
      ),
    );
    expect(await verifyTurnstile("secret", "token", null)).toBe(false);
  });

  it("fails closed when the verification request throws", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    expect(await verifyTurnstile("secret", "token", null)).toBe(false);
  });
});

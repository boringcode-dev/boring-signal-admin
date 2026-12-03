import { afterEach, describe, expect, it, vi } from "vitest";

import type { Bindings } from "../functions/server/env";
import { sendMagicLinkEmail } from "../functions/server/email";

function bindings(overrides: Partial<Bindings> = {}): Bindings {
  return {
    CLOUDFLARE_ACCOUNT_ID: "account-123",
    EMAIL_API_TOKEN: "email-token",
    ENVIRONMENT: "production",
    ...overrides,
  } as Bindings;
}

describe("sendMagicLinkEmail", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("posts the link to the Email Sending REST API", async () => {
    const fetchMock = vi.fn(async () => Response.json({ success: true }));
    vi.stubGlobal("fetch", fetchMock);

    await sendMagicLinkEmail(
      bindings(),
      "admin@example.com",
      "https://admin.example/api/auth/magic-link/verify?token=abc",
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      "https://api.cloudflare.com/client/v4/accounts/account-123/email/sending/send",
    );
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).authorization).toBe(
      "Bearer email-token",
    );

    const body = JSON.parse(init.body as string) as {
      to: string;
      from: string;
      reply_to: string;
      subject: string;
      text: string;
      headers?: Record<string, string>;
    };
    expect(body.to).toBe("admin@example.com");
    expect(body.from).toBe("signal@signal.boringcode.dev");
    expect(body.reply_to).toBe("hi@boringcode.dev");
    expect(body.subject).toContain("sign-in link");
    expect(body.text).toContain("token=abc");
    // The REST API rejects Reply-To in `headers` with email.invalid;
    // reply_to must stay a top-level field.
    expect(body.headers).toBeUndefined();
  });

  it("throws when the API rejects the message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("denied", { status: 403 })),
    );
    await expect(
      sendMagicLinkEmail(bindings(), "admin@example.com", "https://x/y"),
    ).rejects.toThrow(/403/);
  });

  it("logs the link locally instead of calling the API", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await sendMagicLinkEmail(
      bindings({ EMAIL_API_TOKEN: undefined, ENVIRONMENT: "development" }),
      "admin@example.com",
      "https://x/y",
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledTimes(1);
    expect(JSON.parse(info.mock.calls[0]?.[0] as string)).toMatchObject({
      event: "magic_link_dev_link",
      email: "admin@example.com",
    });
  });

  it("refuses to silently drop the mail in production", async () => {
    await expect(
      sendMagicLinkEmail(
        bindings({ EMAIL_API_TOKEN: undefined }),
        "admin@example.com",
        "https://x/y",
      ),
    ).rejects.toThrow(/EMAIL_API_TOKEN is not configured/);
  });
});

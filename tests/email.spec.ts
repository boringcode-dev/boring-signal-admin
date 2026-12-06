import { afterEach, describe, expect, it, vi } from "vitest";

import type { Bindings } from "../functions/server/env";
import { sendOtpEmail } from "../functions/server/email";

function bindings(overrides: Partial<Bindings> = {}): Bindings {
  return {
    CLOUDFLARE_ACCOUNT_ID: "account-123",
    EMAIL_API_TOKEN: "email-token",
    ENVIRONMENT: "production",
    ...overrides,
  } as Bindings;
}

describe("sendOtpEmail", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("posts the code to the Email Sending REST API", async () => {
    const fetchMock = vi.fn(async () => Response.json({ success: true }));
    vi.stubGlobal("fetch", fetchMock);

    await sendOtpEmail(bindings(), "admin@example.com", "483920");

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
      from: { address: string; name?: string };
      reply_to: string;
      subject: string;
      text: string;
      html?: string;
      headers?: Record<string, string>;
    };
    expect(body.to).toBe("admin@example.com");
    expect(body.from).toEqual({
      address: "signal@signal.boringcode.dev",
      name: "signal. Admin",
    });
    expect(body.reply_to).toBe("hi@boringcode.dev");
    expect(body.subject).toBe("signal. Admin - Your sign-in code");
    expect(body.text).toContain("483920");
    expect(body.html).toContain("483920");
    expect(body.html).toContain("Your sign-in code");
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
      sendOtpEmail(bindings(), "admin@example.com", "483920"),
    ).rejects.toThrow(/403/);
  });

  it("logs the code locally instead of calling the API", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await sendOtpEmail(
      bindings({ EMAIL_API_TOKEN: undefined, ENVIRONMENT: "development" }),
      "admin@example.com",
      "483920",
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledTimes(1);
    expect(JSON.parse(info.mock.calls[0]?.[0] as string)).toMatchObject({
      event: "otp_dev_code",
      email: "admin@example.com",
      otp: "483920",
    });
  });

  it("logs the code on a PR preview instead of calling the API", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await sendOtpEmail(
      bindings({
        EMAIL_API_TOKEN: undefined,
        ENVIRONMENT: undefined,
        CF_PAGES_BRANCH: "pr-33",
      }),
      "admin@example.com",
      "483920",
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.parse(info.mock.calls[0]?.[0] as string)).toMatchObject({
      event: "otp_dev_code",
      email: "admin@example.com",
      otp: "483920",
    });
  });

  it("refuses to silently drop the mail in production", async () => {
    await expect(
      sendOtpEmail(
        bindings({ EMAIL_API_TOKEN: undefined }),
        "admin@example.com",
        "483920",
      ),
    ).rejects.toThrow(/EMAIL_API_TOKEN is not configured/);
  });
});

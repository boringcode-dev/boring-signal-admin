import { Radio } from "lucide-react";
import { useState, type FormEvent } from "react";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TurnstileWidget } from "@/components/turnstile";
import { apiFetch } from "@/lib/api";
import { authClient } from "@/lib/auth-client";

const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as
  string | undefined;

export function meta() {
  return [{ title: "Sign in · signal. Admin" }];
}

export default function Login() {
  const [email, setEmail] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onRequestCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSending(true);
    try {
      await apiFetch<{ ok: true }>("/login", {
        method: "POST",
        body: JSON.stringify({
          email,
          ...(token ? { turnstileToken: token } : {}),
        }),
      });
      setSent(true);
    } catch {
      setError("Could not send the code. Try again in a moment.");
    } finally {
      setSending(false);
    }
  }

  async function onVerifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setVerifying(true);
    try {
      const { error: signInError } = await authClient.signIn.emailOtp({
        email,
        otp: code,
      });
      if (signInError) {
        setError("That code is invalid or has expired. Request a new one.");
        return;
      }
      // A full navigation makes the new session cookie the app's first read.
      window.location.assign("/");
    } catch {
      setError("Could not verify the code. Try again in a moment.");
    } finally {
      setVerifying(false);
    }
  }

  function reset() {
    setSent(false);
    setCode("");
    setToken(null);
    setError(null);
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-3">
          <span className="grid size-10 place-items-center rounded-lg bg-primary text-primary-foreground">
            <Radio className="size-5" aria-hidden />
          </span>
          <span className="text-base font-semibold tracking-tight">
            signal<span className="text-muted-foreground">. Admin</span>
          </span>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>{sent ? "Enter code" : "Sign in"}</CardTitle>
            <CardDescription>
              {sent ? (
                <>
                  We sent a 6-digit code to{" "}
                  <span className="font-medium text-foreground">{email}</span>.
                  It expires in 10 minutes.
                </>
              ) : (
                "Enter your admin email and we'll send a single-use sign-in code."
              )}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {sent ? (
              <form onSubmit={onVerifyCode} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="code">Sign-in code</Label>
                  <Input
                    id="code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]*"
                    maxLength={6}
                    required
                    autoFocus
                    value={code}
                    onChange={(event) =>
                      setCode(event.target.value.replace(/\D/g, ""))
                    }
                    placeholder="123456"
                    className="text-center text-lg tracking-[0.3em]"
                  />
                </div>

                {error ? (
                  <p className="text-sm text-destructive" role="alert">
                    {error}
                  </p>
                ) : null}

                <Button
                  type="submit"
                  className="w-full"
                  disabled={verifying || code.length !== 6}
                >
                  {verifying ? "Signing in…" : "Sign in"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full"
                  onClick={reset}
                >
                  Use a different email
                </Button>
              </form>
            ) : (
              <form onSubmit={onRequestCode} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@example.com"
                  />
                </div>

                {TURNSTILE_SITE_KEY ? (
                  <TurnstileWidget
                    siteKey={TURNSTILE_SITE_KEY}
                    onToken={setToken}
                  />
                ) : null}

                {error ? (
                  <p className="text-sm text-destructive" role="alert">
                    {error}
                  </p>
                ) : null}

                <Button type="submit" className="w-full" disabled={sending}>
                  {sending ? "Sending…" : "Send sign-in code"}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}

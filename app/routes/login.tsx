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

const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as
  string | undefined;

export function meta() {
  return [{ title: "Sign in · Boring Signal Admin" }];
}

export default function Login() {
  const [email, setEmail] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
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
      setError("Could not send the link. Try again in a moment.");
    } finally {
      setSending(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-3">
          <span className="grid size-10 place-items-center rounded-lg bg-primary text-primary-foreground">
            <Radio className="size-5" aria-hidden />
          </span>
          <span className="text-base font-semibold tracking-tight">
            signal<span className="text-muted-foreground">.admin</span>
          </span>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Sign in</CardTitle>
            <CardDescription>
              Enter your admin email and we&apos;ll send a single-use sign-in
              link.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {sent ? (
              <p className="text-sm text-muted-foreground" role="status">
                If that address belongs to an admin, a sign-in link is on its
                way. The link expires in 10 minutes and works once.
              </p>
            ) : (
              <form onSubmit={onSubmit} className="space-y-4">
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
                  {sending ? "Sending…" : "Send sign-in link"}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}

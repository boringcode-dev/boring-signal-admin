// Connection and deployment-status hooks for the shell.
//
// The update check compares the entry bundle this page loaded with the one
// the live index.html references. Every deploy rewrites Vite's content hashes
// (index.html is always fetched fresh), so a different entry hash means a new
// build is live — no server-side version variable or build metadata needed.

import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

const UPDATE_CHECK_INTERVAL_MS = 15 * 60 * 1000;
const ENTRY_PRELOAD =
  'link[rel="modulepreload"][href*="/assets/entry.client-"]';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const displayMode = window.matchMedia?.("(display-mode: standalone)").matches;
  const iosStandalone = (navigator as unknown as { standalone?: boolean })
    .standalone;
  return Boolean(displayMode) || iosStandalone === true;
}

function loadedEntryHref(): string | null {
  if (typeof document === "undefined") return null;
  return (
    document
      .querySelector<HTMLLinkElement>(ENTRY_PRELOAD)
      ?.getAttribute("href") ?? null
  );
}

async function checkForUpdate(): Promise<boolean> {
  const loaded = loadedEntryHref();
  if (!loaded) return false;

  try {
    const response = await fetch("/index.html", { cache: "no-store" });
    if (!response.ok) return false;
    const html = await response.text();
    const live = new DOMParser()
      .parseFromString(html, "text/html")
      .querySelector<HTMLLinkElement>(ENTRY_PRELOAD)
      ?.getAttribute("href");
    if (!live) return false;
    return (
      new URL(live, window.location.origin).href !==
      new URL(loaded, window.location.origin).href
    );
  } catch {
    // Offline or transient failure: the next interval/focus retries.
    return false;
  }
}

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      toast.success("Back online");
    };
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  return online;
}

export interface UpdateControl {
  available: boolean;
  apply: () => void;
}

export function useAppUpdate(): UpdateControl {
  const update = useQuery({
    queryKey: ["app-update"],
    queryFn: checkForUpdate,
    staleTime: UPDATE_CHECK_INTERVAL_MS,
    refetchInterval: UPDATE_CHECK_INTERVAL_MS,
    refetchOnWindowFocus: "always",
  });

  const apply = useCallback(() => {
    void (async () => {
      try {
        const registration = await navigator.serviceWorker?.getRegistration();
        await registration?.update();
      } catch {
        // The network-first navigation below still picks up the new shell.
      }
      window.location.reload();
    })();
  }, []);

  return { available: update.data === true, apply };
}

export interface InstallControl {
  canInstall: boolean;
  install: () => Promise<void>;
}

export function useInstallPrompt(): InstallControl {
  const [promptEvent, setPromptEvent] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(isStandalone);

  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setPromptEvent(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setPromptEvent(null);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const install = useCallback(async () => {
    const prompt = promptEvent;
    if (!prompt) return;
    await prompt.prompt();
    const choice = await prompt.userChoice;
    if (choice.outcome === "accepted") setInstalled(true);
    setPromptEvent(null);
  }, [promptEvent]);

  return { canInstall: promptEvent !== null && !installed, install };
}

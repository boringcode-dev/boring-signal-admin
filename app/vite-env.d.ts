/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Public Turnstile site key; omitted in local development. */
  readonly VITE_TURNSTILE_SITE_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** Build identifier injected by vite.config.ts (GitHub SHA in CI). */
declare const __APP_VERSION__: string;

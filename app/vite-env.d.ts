/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Public Turnstile site key; omitted in local development. */
  readonly VITE_TURNSTILE_SITE_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

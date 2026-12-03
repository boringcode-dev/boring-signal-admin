import type { Config } from "@react-router/dev/config";

export default {
  // SPA mode: the build emits a static index.html shell plus hashed assets.
  // Cloudflare Pages serves them from the CDN; no per-request Worker cost.
  ssr: false,
} satisfies Config;

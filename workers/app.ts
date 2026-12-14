import { app } from "../functions/server/app";
import type { Bindings } from "../functions/server/env";

/**
 * Admin API Worker entrypoint. Static assets (the React Router SPA) are served
 * by Workers Static Assets before the Worker runs; only /api/* reaches this
 * module (see worker.assets in cloudflare.config.ts).
 */
export default {
  fetch(
    request: Request,
    env: Bindings,
    ctx: ExecutionContext,
  ): Response | Promise<Response> {
    return app.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Bindings>;

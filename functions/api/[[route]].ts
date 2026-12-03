import { app } from "../server/app";

/**
 * Pages Function entry point. Only /api/* reaches this file; static assets
 * and the SPA fallback are served by Pages itself.
 */
export const onRequest: PagesFunction = (context) =>
  app.fetch(context.request, context.env, {
    waitUntil: (promise) => context.waitUntil(promise),
    passThroughOnException: () => context.passThroughOnException(),
    props: {},
  });

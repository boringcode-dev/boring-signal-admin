// Pure assembly for the read-only /system response. Keeping the derivation
// free of D1 and Hono lets the tests pin config, build, and window shapes.

import { MAX_FEEDS_PER_INSTANCE } from "@shared/contracts";
import type {
  BuildInfoDto,
  StalenessSloDto,
  SystemConfigDto,
} from "@shared/system";

import type { Bindings } from "./env";
import {
  DEFAULT_MAX_STALENESS_MS,
  DEFAULT_MAX_STALENESS_MS_FALLBACK,
} from "./health";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ConfigEnv {
  BETTER_AUTH_URL: string;
  ENVIRONMENT?: string;
}

export type BuildEnv = Pick<
  Bindings,
  | "CF_PAGES_COMMIT_SHA"
  | "CF_PAGES_BRANCH"
  | "CF_PAGES_URL"
  | "CF_PAGES_COMMIT_TIME"
>;

/** Empty or whitespace-only values are absent, not an empty version string. */
function present(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function buildSystemConfig(env: ConfigEnv): SystemConfigDto {
  const stalenessSlo: StalenessSloDto[] = Object.entries(
    DEFAULT_MAX_STALENESS_MS,
  ).map(([source, maxStalenessMs]) => ({ source, maxStalenessMs }));

  return {
    maxFeedsPerInstance: MAX_FEEDS_PER_INSTANCE,
    stalenessSlo,
    stalenessFallbackMs: DEFAULT_MAX_STALENESS_MS_FALLBACK,
    betterAuthUrl: env.BETTER_AUTH_URL,
    environment: present(env.ENVIRONMENT),
  };
}

/** Pages exposes CF_PAGES_COMMIT_SHA, CF_PAGES_BRANCH, and CF_PAGES_URL on
 * deployments; every field is null when the value is absent so a local or
 * non-Pages run renders "not reported" rather than a fake version. */
export function buildBuildInfo(env: BuildEnv): BuildInfoDto {
  return {
    commitSha: present(env.CF_PAGES_COMMIT_SHA),
    branch: present(env.CF_PAGES_BRANCH),
    url: present(env.CF_PAGES_URL),
    builtAt: present(env.CF_PAGES_COMMIT_TIME),
  };
}

export interface AnalyticsWindow {
  since: string;
  until: string;
}

/** Fixed 24-hour analytics window ending at `nowMs`. */
export function analyticsWindow(nowMs: number): AnalyticsWindow {
  return {
    since: new Date(nowMs - DAY_MS).toISOString(),
    until: new Date(nowMs).toISOString(),
  };
}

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

export interface ConfigEnv {
  BETTER_AUTH_URL: string;
  ENVIRONMENT?: string;
}

export type BuildEnv = Pick<
  Bindings,
  "APP_COMMIT_SHA" | "APP_BRANCH" | "APP_URL" | "APP_BUILD_TIME"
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

/** The build workflows expose APP_COMMIT_SHA, APP_BRANCH, APP_URL, and
 * APP_BUILD_TIME as Worker vars; every field is null when the value is absent
 * so a local run renders "not reported" rather than a fake version. */
export function buildBuildInfo(env: BuildEnv): BuildInfoDto {
  return {
    commitSha: present(env.APP_COMMIT_SHA),
    branch: present(env.APP_BRANCH),
    url: present(env.APP_URL),
    builtAt: present(env.APP_BUILD_TIME),
  };
}

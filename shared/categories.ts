// Cross-boundary category contracts shared by the SPA and the Pages Function.
// Categories are instance-wide metadata in boring-signal's D1: a free-text
// name plus 0-N assigned sources (the three built-ins or `feed:<id>`).

/** A category as the admin API returns it, including its assigned sources. */
export interface CategoryDto {
  id: number;
  name: string;
  /** Display position; lower comes first. */
  sortOrder: number;
  /** Source keys: built-in keys or `feed:<id>`. */
  sources: string[];
}

export interface CategoryListResponse {
  categories: CategoryDto[];
}

/**
 * The built-in sources boring-signal always fetches. Keys, labels, and site
 * URLs mirror core/sources in boring-signal; keep them in sync (the admin
 * cannot read that registry).
 */
export const BUILTIN_SOURCES = [
  {
    key: "hackernews",
    label: "Hacker News",
    siteUrl: "https://news.ycombinator.com/",
  },
  { key: "github", label: "GitHub", siteUrl: "https://github.com/trending" },
  {
    key: "huggingface",
    label: "Hugging Face",
    siteUrl: "https://huggingface.co/papers/trending",
  },
] as const;

/** The source key boring-signal uses for a custom feed. */
export function feedSourceKey(feedId: number): string {
  return `feed:${feedId}`;
}

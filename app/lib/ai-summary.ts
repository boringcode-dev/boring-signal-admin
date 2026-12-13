// Line-based rendering for boring-signal's stored AI summaries. The server
// constrains output to a TL;DR paragraph plus "- " bullets, but this parser
// stays defensive: any line is readable, and all text is returned as plain
// strings for React to render as text nodes (never HTML).

export type AiSummaryBlock =
  { type: "paragraph"; text: string } | { type: "bullets"; items: string[] };

const BULLET = /^[-*+]\s+/;

/** Removes common inline emphasis markers without touching snake_case. */
export function stripInlineEmphasis(text: string): string {
  return text
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/(?<![A-Za-z0-9])_([^_\n]+)_(?![A-Za-z0-9])/g, "$1");
}

export function parseAiSummaryMarkdown(markdown: string): AiSummaryBlock[] {
  const blocks: AiSummaryBlock[] = [];
  let bullets: string[] = [];

  const flushBullets = () => {
    if (bullets.length > 0) {
      blocks.push({ type: "bullets", items: bullets });
      bullets = [];
    }
  };

  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "") continue;
    if (BULLET.test(line)) {
      bullets.push(stripInlineEmphasis(line.replace(BULLET, "")));
      continue;
    }
    flushBullets();
    blocks.push({ type: "paragraph", text: stripInlineEmphasis(line) });
  }

  flushBullets();
  return blocks;
}
